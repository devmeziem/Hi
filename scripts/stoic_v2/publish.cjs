'use strict';
/**
 * Publishing: reuses the repo's existing YouTube dispatcher (OAuth + resumable upload) but
 *  - never appends the old fixed CTA / hashtag block (we send our own AI-written description),
 *  - refuses to upload if the token belongs to a different channel than EXPECTED_YT_HANDLE,
 *  - sets a custom thumbnail for long-form videos.
 */
const fs = require('fs');
const U = require('./util.cjs');

function dispatcher() {
  return require('../youtube_channel_dispatcher.cjs');
}

function creds() {
  const e = process.env;
  return {
    id: e.YOUTUBE_CLIENT_ID_CH2 || e.YOUTUBE_CLIENT_ID_STOIC || e.YOUTUBE_CLIENT_ID,
    secret: e.YOUTUBE_CLIENT_SECRET_CH2 || e.YOUTUBE_CLIENT_SECRET_STOIC || e.YOUTUBE_CLIENT_SECRET,
    refresh: e.YOUTUBE_REFRESH_TOKEN_CH2 || e.YOUTUBE_REFRESH_TOKEN_STOIC || e.YOUTUBE_REFRESH_TOKEN_2 || e.YOUTUBE_REFRESH_TOKEN
  };
}

function haveCreds() {
  const c = creds();
  return !!(c.id && c.secret && c.refresh);
}

async function getToken() {
  const c = creds();
  const token = await dispatcher().getAccessToken(c.refresh, c.id, c.secret);
  if (!token) throw new Error('Could not get a YouTube access token (check the CH2/STOIC OAuth secrets).');
  return token;
}

/** Soft check: aborts only when YouTube clearly says this is another channel. */
async function assertChannel(token) {
  const want = String(process.env.EXPECTED_YT_HANDLE || '@mindwakers').toLowerCase().replace(/^@?/, '@');
  try {
    const r = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) {
      U.log(`channel check skipped (HTTP ${r.status}; token probably has upload scope only)`);
      return { checked: false };
    }
    const j = await r.json();
    const sn = j.items && j.items[0] && j.items[0].snippet;
    const handle = String((sn && sn.customUrl) || '').toLowerCase().replace(/^@?/, '@');
    if (!handle || handle === '@') return { checked: false };
    if (handle !== want) throw new Error(`Channel mismatch: token belongs to ${handle} but EXPECTED_YT_HANDLE is ${want}. Upload cancelled.`);
    U.log(`channel check ok: ${handle}`);
    return { checked: true, handle };
  } catch (e) {
    if (/Channel mismatch/.test(e.message)) throw e;
    U.log('channel check skipped: ' + e.message);
    return { checked: false };
  }
}

const API = 'https://www.googleapis.com/youtube/v3';
async function ytc(token, method, url, body) {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : {};
}
// Themed playlists: a video goes into its type playlist (Shorts / full videos) and into ONE theme playlist picked from its words.
const THEMES = [
  ['Discipline and Habits', /disciplin|habit|routine|consisten|laz|procrastin|self[- ]control|effort|work ethic/i],
  ['Fear, Anxiety and Courage', /fear|anxi|worr|courage|brave|panic|stress|doubt/i],
  ['Anger and Control', /anger|angry|rage|patience|calm|temper|control what|in your control/i],
  ['Death and Time', /death|mortal|memento|time|short life|life is short|die|dying/i],
  ['Wealth, Success and Ambition', /wealth|money|rich|success|ambition|status|fame|power|career|goal/i],
  ['Pain, Struggle and Resilience', /pain|struggl|adversit|obstacle|hardship|resilien|suffer|setback|fail/i],
  ['People, Respect and Relationships', /people|friend|enem|critic|opinion|respect|betray|love|relationship|toxic|loyal/i],
  ['Peace and Mindset', /peace|mind|thought|happi|gratitude|accept|silence|solitude|present|focus/i]
];
function themeOf(text) { const t = String(text || ''); const hit = THEMES.find(([, re]) => re.test(t)); return hit ? hit[0] : null; }
let _plCache = null;
async function myPlaylists(token) {
  if (_plCache) return _plCache;
  const out = [];
  let page = '';
  for (let i = 0; i < 6; i++) {
    const j = await ytc(token, 'GET', `${API}/playlists?part=snippet&mine=true&maxResults=50${page ? '&pageToken=' + page : ''}`);
    (j.items || []).forEach((x) => out.push({ id: x.id, title: x.snippet.title }));
    if (!j.nextPageToken) break;
    page = j.nextPageToken;
  }
  return (_plCache = out);
}
async function ensurePlaylist(token, title, description) {
  const list = await myPlaylists(token);
  let pl = list.find((x) => x.title.toLowerCase() === title.toLowerCase());
  if (!pl) {
    const j = await ytc(token, 'POST', `${API}/playlists?part=snippet,status`, { snippet: { title, description }, status: { privacyStatus: 'public' } });
    pl = { id: j.id, title };
    list.push(pl);
    U.log(`playlist created: ${title}`);
  }
  return pl;
}
/** Adds a video to its playlists. Never throws: a failure is logged (the video stays posted). STOIC_PLAYLIST=0 turns it off. */
async function addToPlaylists(token, videoId, o) {
  if (process.env.STOIC_PLAYLIST === '0') return [];
  const want = [];
  const short = o.kind === 'short';
  want.push([short ? 'Stoic Shorts: daily wisdom' : 'Stoic Deep Dives: full videos', short ? 'Short, sharp Stoic lessons from Marcus Aurelius, Seneca, Epictetus and more. A new one every day.' : 'Longer Stoic videos to build a calm, strong mind. Marcus Aurelius, Seneca, Epictetus and more.']);
  const th = themeOf((o.title || '') + ' ' + (o.text || ''));
  if (th) want.push(['Stoic ' + th, 'Stoic lessons about ' + th.toLowerCase() + '. Watch them in order or pick one.']);
  const done = [];
  for (const [title, desc] of want) {
    try {
      const pl = await ensurePlaylist(token, title, desc);
      await ytc(token, 'POST', `${API}/playlistItems?part=snippet`, { snippet: { playlistId: pl.id, resourceId: { kind: 'youtube#video', videoId } } });
      done.push(title);
    } catch (e) {
      const scope = /403|insufficient|scope/i.test(e.message) ? ' (the YouTube token has no playlist permission: re-authorise it with the full youtube scope)' : '';
      U.log(`playlist skipped (${title}): ${e.message}${scope}`);
      if (scope) break;
    }
  }
  if (done.length) U.log('added to playlists: ' + done.join(' | '));
  return done;
}

async function uploadVideo(o) {
  const token = await getToken();
  await assertChannel(token);
  const tags = (o.tags || []).slice(0, 15);
  const id = await dispatcher().uploadToYouTube(token, o.file, o.title, o.description, tags, 'motivation_stoicism');
  if (!id) throw new Error('YouTube upload returned no video id');
  U.log(`uploaded https://youtu.be/${id}`);
  await addToPlaylists(token, id, o);
  await require('../lane_v1/verify_upload.cjs').verify(token, id);
  return { id, token };
}

async function setThumbnail(token, videoId, jpgPath) {
  try {
    const buf = fs.readFileSync(jpgPath);
    const r = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${videoId}&uploadType=media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'image/jpeg', 'Content-Length': String(buf.length) },
      body: buf,
      signal: AbortSignal.timeout(60000)
    });
    if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
    U.log('custom thumbnail set');
    return true;
  } catch (e) {
    U.log('thumbnail not set (channel may need phone verification): ' + e.message);
    return false;
  }
}

module.exports = { themeOf, addToPlaylists, haveCreds, uploadVideo, setThumbnail };
