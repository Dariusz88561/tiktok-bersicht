// TikTok-Übersicht: Node.js ab Version 20, keine Zusatzpakete
const http = require('node:http');
const crypto = require('node:crypto');

const { CLIENT_KEY, CLIENT_SECRET, REDIRECT_URI, PORT = 3000 } = process.env;
const API = 'https://open.tiktokapis.com/v2';
const SCOPES = 'user.info.basic,user.info.profile,user.info.stats,video.list';
const sessions = new Map(); // nur im Arbeitsspeicher: Neustart = alle abgemeldet

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (n) => (n == null ? '–' : new Intl.NumberFormat('de-DE').format(n));
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split('; ').filter(Boolean).map((c) => c.split('=')));
const cookie = (name, value, age) => `${name}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${age}`;

function page(body) {
  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Kontoübersicht für TikTok</title>
<style>
:root{color-scheme:light dark;--bg:#f5f6fb;--fg:#17153a;--card:#fff;--ac:#4b35d6}
@media(prefers-color-scheme:dark){:root{--bg:#131126;--fg:#eeecff;--card:#1e1b3a;--ac:#a99bff}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{max-width:900px;margin:auto;padding:24px}
h1{font-size:2rem;line-height:1.2}a{color:var(--ac)}
.btn{display:inline-block;background:var(--ac);color:var(--bg);padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600}
.head{display:flex;gap:16px;align-items:center}.head img{width:80px;height:80px;border-radius:50%}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin:24px 0}
.card{background:var(--card);border-radius:12px;padding:16px;overflow-wrap:anywhere}
.card b{display:block;font-size:1.8rem}.card img{width:100%;aspect-ratio:9/16;object-fit:cover;border-radius:8px}
footer{margin-top:40px;font-size:.85rem}
</style></head><body><main>${body}
<footer><a href="/datenschutz">Datenschutz</a> | <a href="/bedingungen">Nutzungsbedingungen</a></footer>
</main></body></html>`;
}

function dashboard(user, videos, demo) {
  const stats = [['Follower', user.follower_count], ['Folge ich', user.following_count], ['Likes', user.likes_count], ['Videos', user.video_count]];
  return page(`${demo ? '<p><strong>Demo mit erfundenen Daten.</strong></p>' : ''}
<div class="head">${user.avatar_url ? `<img src="${esc(user.avatar_url)}" alt="">` : ''}
<div><h1>${esc(user.display_name)}</h1>${user.username ? '@' + esc(user.username) : ''}<div>${esc(user.bio_description)}</div></div></div>
<div class="grid">${stats.map(([l, v]) => `<div class="card"><b>${num(v)}</b>${l}</div>`).join('')}</div>
<h2>Neueste Videos</h2>
<div class="grid">${videos.map((v) => `<div class="card">
${v.cover_image_url ? `<img src="${esc(v.cover_image_url)}" alt="">` : ''}
<p>${v.share_url ? `<a href="${esc(v.share_url)}">${esc(v.title || 'Ohne Titel')}</a>` : esc(v.title)}</p>
${num(v.view_count)} Aufrufe<br>${num(v.like_count)} Likes<br>${num(v.comment_count)} Kommentare<br>${num(v.share_count)} geteilt</div>`).join('') || '<p>Keine Videos verfügbar.</p>'}</div>
<p><a href="${demo ? '/' : '/logout'}">${demo ? 'Zur Startseite' : 'Abmelden'}</a></p>`);
}

async function call(url, options) {
  const res = await fetch(url, options);
  const json = await res.json();
  const code = typeof json.error === 'string' ? json.error : json.error?.code;
  if (!res.ok || (code && code !== 'ok')) throw new Error(`TikTok: ${code || res.status}`);
  return json;
}

const form = (data) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({ client_key: CLIENT_KEY, client_secret: CLIENT_SECRET, ...data }),
});

async function loadData({ token, scope }) {
  const granted = scope.split(',');
  const fields = ['open_id', 'display_name', 'avatar_url'];
  if (granted.includes('user.info.profile')) fields.push('username', 'bio_description');
  if (granted.includes('user.info.stats')) fields.push('follower_count', 'following_count', 'likes_count', 'video_count');
  const auth = { Authorization: `Bearer ${token}` };
  const user = (await call(`${API}/user/info/?fields=${fields}`, { headers: auth })).data.user;
  let videos = [];
  if (granted.includes('video.list')) {
    const list = await call(`${API}/video/list/?fields=id,title,cover_image_url,share_url,view_count,like_count,comment_count,share_count`, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ max_count: 20 }),
    });
    videos = list.data.videos || [];
  }
  return { user, videos };
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const jar = cookies(req);
  const session = sessions.get(jar.sid);
  const send = (html, status = 200) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); };
  const redirect = (to, set = []) => { res.writeHead(302, { Location: to, 'Set-Cookie': set }); res.end(); };

  try {
    if (url.pathname === '/') {
      if (session && session.expires > Date.now()) {
        const { user, videos } = await loadData(session);
        return send(dashboard(user, videos));
      }
      return send(page(`<h1>Dein TikTok-Konto auf einen Blick</h1>
<p>Sieh Follower, Likes und deine neuesten Videos. Du meldest dich direkt bei TikTok an, wir sehen dein Passwort nie.</p>
<p><a class="btn" href="/login">Mit TikTok anmelden</a></p><p><a href="/demo">Demo ansehen</a></p>`));
    }
    if (url.pathname === '/tiktokB3znKnedCHUsRaZEgXREKqZEMXpi1fXH.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('tiktok-developers-site-verification=B3znKnedCHUsRaZEgXREKqZEMXpi1fXH');
    }
    if (url.pathname === '/demo') {
      return send(dashboard(
        { display_name: 'Beispielkonto', username: 'beispiel', follower_count: 12840, following_count: 312, likes_count: 98500, video_count: 2 },
        [{ title: 'Mein erstes Video', view_count: 5400, like_count: 620, comment_count: 41, share_count: 18 },
         { title: 'Hinter den Kulissen', view_count: 18200, like_count: 2100, comment_count: 133, share_count: 90 }], true));
    }
    if (url.pathname === '/login') {
      if (!CLIENT_KEY || !CLIENT_SECRET || !REDIRECT_URI) return send(page('<h1>Noch nicht eingerichtet</h1><p>Trage die Werte in die Datei .env ein (siehe Anleitung).</p>'), 500);
      const state = crypto.randomBytes(16).toString('hex');
      const params = new URLSearchParams({ client_key: CLIENT_KEY, scope: SCOPES, response_type: 'code', redirect_uri: REDIRECT_URI, state });
      return redirect(`https://www.tiktok.com/v2/auth/authorize/?${params}`, [cookie('state', state, 600)]);
    }
    if (url.pathname === '/callback') {
      const code = url.searchParams.get('code');
      if (!code || !jar.state || url.searchParams.get('state') !== jar.state) return send(page('<h1>Anmeldung abgebrochen</h1><p><a href="/">Noch einmal versuchen</a></p>'), 400);
      const t = await call(`${API}/oauth/token/`, form({ code, grant_type: 'authorization_code', redirect_uri: REDIRECT_URI }));
      const sid = crypto.randomBytes(32).toString('hex');
      sessions.set(sid, { token: t.access_token, scope: t.scope, expires: Date.now() + t.expires_in * 1000 });
      return redirect('/', [cookie('sid', sid, t.expires_in), cookie('state', '', 0)]);
    }
    if (url.pathname === '/logout') {
      sessions.delete(jar.sid);
      if (session) await fetch(`${API}/oauth/revoke/`, form({ token: session.token }));
      return redirect('/', [cookie('sid', '', 0)]);
    }
    if (url.pathname === '/datenschutz') return send(page('<h1>Datenschutz</h1><p>Entwurf, bitte ergänzen: Verantwortliche Person, Anschrift, E-Mail, Hosting-Anbieter. Verarbeitet werden Profildaten, Statistiken und Videoliste von TikTok, nur zur Anzeige. Zugriffstoken liegen im Arbeitsspeicher des Servers. Zwei technisch notwendige Cookies steuern die Anmeldung. Beim Abmelden wird der Zugriff widerrufen.</p>'));
    if (url.pathname === '/bedingungen') return send(page('<h1>Nutzungsbedingungen</h1><p>Entwurf, bitte ergänzen: Anbieter, Kontakt, Haftung. Der Dienst zeigt dir Daten deines eigenen TikTok-Kontos an.</p>'));
    send(page('<h1>Seite nicht gefunden</h1><p><a href="/">Zur Startseite</a></p>'), 404);
  } catch (err) {
    console.error(err.message);
    send(page('<h1>TikTok-Daten konnten nicht geladen werden</h1><p><a href="/logout">Abmelden und neu versuchen</a></p>'), 502);
  }
}).listen(PORT, () => console.log(`Läuft auf http://localhost:${PORT}`));
