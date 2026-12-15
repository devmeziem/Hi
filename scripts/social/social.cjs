'use strict';
/**
 * Xenvest x LaneCash socials: Bluesky + Telegram (Xenvest finance channel and the LaneCash + Xenvest blogs only; nothing from other projects).
 *   node scripts/social/social.cjs post     -> posts new YouTube videos and new blog posts (daily cap, no repeats)
 *   node scripts/social/social.cjs engage   -> Bluesky: follows 4-5 relevant accounts and likes a few posts (daily caps)
 *   node scripts/social/social.cjs check    -> logs in to Bluesky and Telegram, posts nothing
 * Secrets: BSKY_HANDLE, BSKY_APP_PASSWORD, TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (each part is skipped quietly when missing).
 * Optional env: SOCIAL_DAILY_MAX (default 6 items a day; one item = one link, sent to every network), SOCIAL_PER_RUN (default 2),
 *   BLOG_FEEDS (comma list of RSS urls, default: lanecash.name.ng and xenvest.name.ng rss.xml), SOCIAL_DRY=1 (log only), BSKY_FOLLOW_DAILY (20), BSKY_LIKE_DAILY (30).
 * State: data/social_state.json (committed by the workflow): what was posted, follows, likes.
 */
const fs = require('fs');
const path = require('path');
const STATE = path.join(__dirname, '..', '..', 'data', 'social_state.json');
const E = Object.assign({}, process.env);
// tidy the secrets: stray spaces, @ signs and missing @ signs must never break a login
['BSKY_HANDLE', 'BSKY_APP_PASSWORD', 'TELEGRAM_BOT_TOKEN', 'TELEGRAM_CHAT_ID'].forEach((k) => { if (E[k]) E[k] = String(E[k]).trim(); });
if (E.BSKY_HANDLE) { let h = E.BSKY_HANDLE.replace(/^@+/, '').replace(/^https?:\/\/bsky\.app\/profile\//, '').toLowerCase(); if (!h.includes('.')) h += '.bsky.social'; E.BSKY_HANDLE = h; } // Bluesky wants no @
if (E.TELEGRAM_CHAT_ID) { let c = E.TELEGRAM_CHAT_ID.replace(/^https?:\/\/t\.me\//, '').replace(/^@+/, ''); E.TELEGRAM_CHAT_ID = /^-?\d+$/.test(c) ? c : '@' + c; } // Telegram wants @ on a channel name, none on a numeric id
const noAt = (t) => String(t || '').replace(/(^|\s)@[\w.]+/g, '$1').replace(/\s+/g, ' ').trim(); // never @mention strangers from a title
const DRY = E.SOCIAL_DRY === '1';
const log = (m) => console.log(`[social] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (n) => Math.floor(Math.random() * n);
const pickOne = (a) => a[rnd(a.length)];
const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((x, y) => x[0] - y[0]).map((x) => x[1]);

function load() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch (_) { return { posted: [], follows: [], likes: [], days: {} }; } }
function save(s) { s.posted = s.posted.slice(-400); s.follows = s.follows.slice(-1500); s.likes = s.likes.slice(-800); fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(s, null, 1)); }
const dayKey = () => new Date(Date.now() + 3600e3).toISOString().slice(0, 10); // Lagos day (UTC+1)
function dayOf(s) { const k = dayKey(); s.days[k] = s.days[k] || { items: 0, follows: 0, likes: 0 }; Object.keys(s.days).sort().slice(0, -10).forEach((d) => delete s.days[d]); return s.days[k]; }

async function jf(url, o = {}) {
  const r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(30000) }, o));
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${t.slice(0, 160)}`);
  try { return JSON.parse(t); } catch (_) { return t; }
}

// ------------------------------------------------------------------ Bluesky
const PDS = 'https://bsky.social/xrpc/';
let BS = null;
async function bsLogin() {
  if (BS) return BS;
  if (!E.BSKY_HANDLE || !E.BSKY_APP_PASSWORD) return null;
  const j = await jf(PDS + 'com.atproto.server.createSession', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: E.BSKY_HANDLE.replace(/^@/, ''), password: E.BSKY_APP_PASSWORD }) });
  BS = { jwt: j.accessJwt, did: j.did, handle: j.handle };
  return BS;
}
const bs = async (method, nsid, body, query) => {
  const s = await bsLogin();
  const url = PDS + nsid + (query ? '?' + new URLSearchParams(query) : '');
  return jf(url, { method, headers: { Authorization: 'Bearer ' + s.jwt, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
};
async function bsThumb(imgUrl) {
  if (!imgUrl) return null;
  try {
    const r = await fetch(imgUrl, { signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length > 950000 || buf.length < 500) return null;
    const s = await bsLogin();
    const up = await jf(PDS + 'com.atproto.repo.uploadBlob', { method: 'POST', headers: { Authorization: 'Bearer ' + s.jwt, 'Content-Type': r.headers.get('content-type') || 'image/jpeg' }, body: buf });
    return up.blob;
  } catch (_) { return null; }
}
async function bsPost(item) {
  const s = await bsLogin();
  if (!s) return 'skipped (no Bluesky secrets)';
  let text = item.text;
  const tags = ' #Xenvest #LaneCash';
  if ([...text + tags].length <= 290) text += tags;
  const facets = [];
  const enc = new TextEncoder();
  const re = /#(Xenvest|LaneCash)/g; let m;
  while ((m = re.exec(text))) { const start = enc.encode(text.slice(0, m.index)).length; facets.push({ index: { byteStart: start, byteEnd: start + enc.encode(m[0]).length }, features: [{ $type: 'app.bsky.richtext.facet#tag', tag: m[1] }] }); }
  const ui = text.indexOf(item.url);
  if (ui >= 0) { const start = enc.encode(text.slice(0, ui)).length; facets.push({ index: { byteStart: start, byteEnd: start + enc.encode(item.url).length }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: item.url }] }); }
  const thumb = await bsThumb(item.image);
  const embed = { $type: 'app.bsky.embed.external', external: Object.assign({ uri: item.url, title: item.title.slice(0, 200), description: (item.desc || '').slice(0, 280) }, thumb ? { thumb } : {}) };
  if (DRY) return 'dry run';
  await bs('POST', 'com.atproto.repo.createRecord', { repo: s.did, collection: 'app.bsky.feed.post', record: { $type: 'app.bsky.feed.post', text, facets, embed, langs: ['en'], createdAt: new Date().toISOString() } });
  return 'posted';
}

// ------------------------------------------------------------------ Telegram
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
async function tgPost(item) {
  if (!E.TELEGRAM_BOT_TOKEN || !E.TELEGRAM_CHAT_ID) return 'skipped (no Telegram secrets)';
  const body = `${esc(item.text)}\n\n<i>Xenvest x LaneCash</i>`;
  if (DRY) return 'dry run';
  await jf(`https://api.telegram.org/bot${E.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: E.TELEGRAM_CHAT_ID, text: body, parse_mode: 'HTML', disable_web_page_preview: false }) });
  return 'posted';
}

// ------------------------------------------------------------------ sources
const BAIT_VIDEO = ['Most beginners get this wrong. Watch before you try it:', 'Quick watch, could save you money:', 'Stop scrolling for 60 seconds:', 'Nobody explains this properly. We did:', 'Save this one for later:'];
const BAIT_BLOG = ['New guide on LaneCash:', 'Read this before you pay anyone:', 'Step by step, no jargon:', 'Short read, real help:', 'If you are a student, this is for you:'];

async function ytToken(tag) {
  const c = { id: E.YOUTUBE_CLIENT_ID_CH1, secret: E.YOUTUBE_CLIENT_SECRET_CH1, refresh: E.YOUTUBE_REFRESH_TOKEN_CH1 }; // the Xenvest channel only
  if (!c.id || !c.secret || !c.refresh) return null;
  const r = await jf('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: c.id, client_secret: c.secret, refresh_token: c.refresh, grant_type: 'refresh_token' }).toString() });
  return r.access_token;
}
/** newest public videos of a channel (uploads playlist) */
async function recentVideos(tag) {
  const out = [];
  try {
    const t = await ytToken(tag);
    if (!t) return out;
    const H = { headers: { Authorization: 'Bearer ' + t } };
    const ch = await jf('https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true', H);
    const up = ch.items && ch.items[0] && ch.items[0].contentDetails.relatedPlaylists.uploads;
    if (!up) return out;
    const pl = await jf(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&maxResults=8&playlistId=${up}`, H);
    for (const it of pl.items || []) {
      const id = it.contentDetails.videoId, sn = it.snippet || {};
      const when = Date.parse(it.contentDetails.videoPublishedAt || sn.publishedAt || '') || 0;
      if (!id || !when || Date.now() - when > 4 * 86400e3) continue; // only fresh videos
      out.push({ key: 'yt:' + id, kind: 'video', tag, title: noAt(String(sn.title || '').replace(/\s+#\S+/g, '')), url: 'https://youtu.be/' + id, image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, desc: String(sn.description || '').split('\n')[0], when });
    }
  } catch (e) { log(`videos (${tag}) skipped: ${e.message}`); }
  return out;
}
const unent = (s) => String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
async function blogPosts() {
  const feeds = String(E.BLOG_FEEDS || 'https://lanecash.name.ng/rss.xml,https://xenvest.name.ng/rss.xml').split(',').map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (const f of feeds) {
    try {
      const x = String(await jf(f));
      for (const m of x.matchAll(/<item[\s>][\s\S]*?<\/item>/g)) {
        const b = m[0], g = (t) => { const r = b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`, 'i')); return r ? unent(r[1]) : ''; };
        const url = g('link'), title = g('title');
        if (!url || !title) continue;
        const img = (b.match(/<enclosure[^>]+url="([^"]+)"/i) || b.match(/<media:content[^>]+url="([^"]+)"/i) || [])[1] || '';
        out.push({ key: 'blog:' + url, kind: 'blog', title: noAt(title), url, image: img, desc: g('description').slice(0, 280), when: Date.parse(g('pubDate')) || 0 });
      }
    } catch (e) { log(`blog feed ${f} skipped: ${e.message}`); }
  }
  const seen = new Set();
  return out.filter((x) => !seen.has(x.key) && seen.add(x.key)).sort((a, b) => b.when - a.when);
}
async function ogImage(url) {
  try { const h = String(await jf(url)); const m = h.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i) || h.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image/i); return m ? m[1] : ''; } catch (_) { return ''; }
}

async function cmdPost() {
  const s = load(), d = dayOf(s);
  const max = Number(E.SOCIAL_DAILY_MAX || 6), perRun = Number(E.SOCIAL_PER_RUN || 2);
  const have = new Set(s.posted.map((p) => p.key));
  const [fin, blog] = [await recentVideos('fin'), await blogPosts()];
  // first run: do not flood, mark everything but the newest 2 blog posts as already seen
  if (!s.started) { s.started = new Date().toISOString(); blog.slice(2).forEach((b) => { have.add(b.key); s.posted.push({ key: b.key, at: 'seed', chan: 'seed' }); }); }
  const videos = fin.filter((v) => !have.has(v.key)).sort((a, b) => b.when - a.when);
  const blogs = blog.filter((b) => !have.has(b.key));
  const queue = [];
  while (queue.length < perRun && (videos.length || blogs.length)) {
    // fresh video first, then blog; alternate when both are waiting
    const useV = videos.length && (!blogs.length || queue.filter((q) => q.kind === 'video').length <= queue.filter((q) => q.kind === 'blog').length);
    queue.push(useV ? videos.shift() : blogs.shift());
  }
  log(`today ${d.items}/${max} items; waiting: ${videos.length + queue.filter((q) => q.kind === 'video').length} videos, ${blogs.length + queue.filter((q) => q.kind === 'blog').length} blog posts`);
  for (const it of queue) {
    if (d.items >= max) { log('daily cap reached, the rest waits for tomorrow'); break; }
    if (it.kind === 'blog' && !it.image) it.image = await ogImage(it.url);
    const bait = it.kind === 'blog' ? pickOne(BAIT_BLOG) : pickOne(BAIT_VIDEO);
    it.text = `${bait} ${it.title}\n${it.url}`;
    if ([...it.text].length > 250) it.text = `${bait} ${it.title.slice(0, 120)}...\n${it.url}`;
    const res = {};
    for (const [n, fn] of [['bluesky', bsPost], ['telegram', tgPost]]) { try { res[n] = await fn(it); } catch (e) { res[n] = 'FAILED: ' + e.message.slice(0, 140); } }
    log(`${it.kind} "${it.title.slice(0, 60)}" -> bluesky: ${res.bluesky} | telegram: ${res.telegram}`);
    const ok = Object.values(res).some((v) => v === 'posted' || v === 'dry run');
    if (ok && !DRY) { s.posted.push({ key: it.key, at: new Date().toISOString(), chan: Object.keys(res).filter((k) => res[k] === 'posted').join('+') }); d.items++; }
    await sleep(2500);
  }
  if (!DRY) save(s);
}

// ------------------------------------------------------------------ Bluesky engagement
const FOLLOW_Q = ['personal finance', 'side hustle', 'budgeting tips', 'nigeria students', 'scam awareness', 'make money online', 'financial literacy', 'small business', 'freelancing'];
const LIKE_Q = ['side hustle', 'budgeting', 'scam alert', 'personal finance', 'financial literacy', 'freelance'];
async function cmdEngage() {
  const me = await bsLogin();
  if (!me) { log('engage skipped: no Bluesky secrets'); return; }
  const s = load(), d = dayOf(s);
  const maxF = Number(E.BSKY_FOLLOW_DAILY || 20), maxL = Number(E.BSKY_LIKE_DAILY || 30);
  const wantF = Math.min(4 + rnd(2), maxF - d.follows), wantL = Math.min(5 + rnd(3), maxL - d.likes);
  let f = 0, l = 0;
  const seenF = new Set(s.follows.map((x) => x.did));
  for (const q of shuffle(FOLLOW_Q)) {
    if (f >= wantF) break;
    let r; try { r = await bs('GET', 'app.bsky.actor.searchActors', null, { q, limit: '25' }); } catch (e) { log('actor search failed: ' + e.message.slice(0, 100)); continue; }
    for (const a of shuffle(r.actors || [])) {
      if (f >= wantF) break;
      if (a.did === me.did || seenF.has(a.did) || (a.viewer && (a.viewer.following || a.viewer.blockedBy || a.viewer.blocking || a.viewer.muted))) continue;
      if (!a.description || a.description.length < 15 || (a.labels && a.labels.length)) continue; // real looking, unlabelled accounts only
      if (DRY) { log('would follow @' + a.handle); f++; continue; }
      try {
        await bs('POST', 'com.atproto.repo.createRecord', { repo: me.did, collection: 'app.bsky.graph.follow', record: { $type: 'app.bsky.graph.follow', subject: a.did, createdAt: new Date().toISOString() } });
        s.follows.push({ did: a.did, handle: a.handle, at: new Date().toISOString() }); seenF.add(a.did); f++; d.follows++;
        log('followed @' + a.handle);
        await sleep(1500 + rnd(2500));
      } catch (e) { log('follow failed: ' + e.message.slice(0, 100)); }
    }
  }
  const seenL = new Set(s.likes.map((x) => x.uri)); const authors = new Set();
  for (const q of shuffle(LIKE_Q)) {
    if (l >= wantL) break;
    let r; try { r = await bs('GET', 'app.bsky.feed.searchPosts', null, { q, limit: '25', sort: 'latest', lang: 'en' }); } catch (e) { log('post search failed: ' + e.message.slice(0, 100)); continue; }
    for (const p of shuffle(r.posts || [])) {
      if (l >= wantL) break;
      if (!p.uri || !p.cid || seenL.has(p.uri) || (p.viewer && p.viewer.like) || p.author.did === me.did || authors.has(p.author.did) || (p.record && p.record.reply)) continue;
      if (p.author.labels && p.author.labels.length) continue;
      if (DRY) { log('would like ' + p.uri); l++; continue; }
      try {
        await bs('POST', 'com.atproto.repo.createRecord', { repo: me.did, collection: 'app.bsky.feed.like', record: { $type: 'app.bsky.feed.like', subject: { uri: p.uri, cid: p.cid }, createdAt: new Date().toISOString() } });
        s.likes.push({ uri: p.uri, at: new Date().toISOString() }); seenL.add(p.uri); authors.add(p.author.did); l++; d.likes++;
        await sleep(1200 + rnd(2000));
      } catch (e) { log('like failed: ' + e.message.slice(0, 100)); }
    }
  }
  log(`engage done: followed ${f}, liked ${l} (today ${d.follows}/${maxF} follows, ${d.likes}/${maxL} likes)`);
  if (!DRY) save(s);
}

async function cmdCheck() {
  try { const s = await bsLogin(); log(s ? `Bluesky login ok: @${s.handle}` : 'Bluesky: secrets missing (BSKY_HANDLE / BSKY_APP_PASSWORD)'); } catch (e) { log('Bluesky login FAILED: ' + e.message.slice(0, 160)); process.exitCode = 1; }
  if (E.TELEGRAM_BOT_TOKEN) {
    try {
      const me = await jf(`https://api.telegram.org/bot${E.TELEGRAM_BOT_TOKEN}/getMe`);
      log(`Telegram bot ok: @${me.result.username}`);
      if (E.TELEGRAM_CHAT_ID) { const c = await jf(`https://api.telegram.org/bot${E.TELEGRAM_BOT_TOKEN}/getChat?chat_id=${encodeURIComponent(E.TELEGRAM_CHAT_ID)}`); log(`Telegram channel ok: ${c.result.title || c.result.username}`); }
    } catch (e) { log('Telegram FAILED: ' + e.message.slice(0, 160) + ' (is the bot an admin of the channel?)'); process.exitCode = 1; }
  } else log('Telegram: secrets missing');
  const b = await blogPosts(); log(`blog feed: ${b.length} posts, newest: ${b[0] ? b[0].title : 'none'}`);
}

(async () => {
  const cmd = process.argv[2] || 'check';
  try { await ({ post: cmdPost, engage: cmdEngage, check: cmdCheck }[cmd] || cmdCheck)(); } catch (e) { console.error('[social] ' + e.message); process.exitCode = 1; }
})();
