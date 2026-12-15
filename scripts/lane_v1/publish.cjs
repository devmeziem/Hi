'use strict';
/**
 * Upload for the finance channel (auto-detects its name and handle) using the finance channel's YouTube OAuth secrets (CH1).
 * Asks YouTube which channel the token belongs to; refuses only the blocked Stoic handle (STRICT_HANDLE=1 enforces EXPECTED_YT_HANDLE).
 */
const U = require('../stoic_v2/util.cjs');

const WANT = () => String(process.env.EXPECTED_YT_HANDLE || '@only_lanecash').toLowerCase().replace(/^@?/, '@');

function dispatcher() {
  return require('../youtube_channel_dispatcher.cjs');
}

function creds() {
  const e = process.env;
  return {
    id: e.YOUTUBE_CLIENT_ID_CH1 || e.YOUTUBE_CLIENT_ID_FIN || e.YOUTUBE_CLIENT_ID_LANE,
    secret: e.YOUTUBE_CLIENT_SECRET_CH1 || e.YOUTUBE_CLIENT_SECRET_FIN || e.YOUTUBE_CLIENT_SECRET_LANE,
    refresh: e.YOUTUBE_REFRESH_TOKEN_CH1 || e.YOUTUBE_REFRESH_TOKEN_FIN || e.YOUTUBE_REFRESH_TOKEN_LANE
  };
}

function haveCreds() {
  const c = creds();
  return !!(c.id && c.secret && c.refresh);
}

async function getToken() {
  const c = creds();
  if (!c.id || !c.secret || !c.refresh) throw new Error('Missing YouTube secrets: YOUTUBE_CLIENT_ID_CH1 / YOUTUBE_CLIENT_SECRET_CH1 / YOUTUBE_REFRESH_TOKEN_CH1.');
  const token = await dispatcher().getAccessToken(c.refresh, c.id, c.secret);
  if (!token) throw new Error('Could not get a YouTube access token (check the CH1 OAuth secrets).');
  return token;
}

/** Returns { ok, status, id, title, handle } describing the channel behind the token. */
async function whoAmI(token) {
  const r = await fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true', { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) return { ok: false, status: r.status, detail: (await r.text()).slice(0, 300) };
  const j = await r.json();
  const it = j.items && j.items[0];
  if (!it) return { ok: false, status: 200, detail: 'No channel returned for this token.' };
  const handle = String(it.snippet.customUrl || '').toLowerCase().replace(/^@?/, '@');
  return { ok: true, id: it.id, title: it.snippet.title, handle, subs: it.statistics && it.statistics.subscriberCount, videos: it.statistics && it.statistics.videoCount };
}

/** Channel the secrets belong to; never throws. Falls back to env LANE_CHANNEL_TITLE / LANE_CHANNEL_HANDLE, then a neutral default. */
async function channelInfo() {
  const fb = { title: process.env.LANE_CHANNEL_TITLE || 'us', handle: process.env.LANE_CHANNEL_HANDLE || '', detected: false };
  if (!haveCreds() || process.env.STOIC_OFFLINE === '1') return fb;
  try {
    const me = await whoAmI(await getToken());
    if (me.ok && me.title) return { title: me.title, handle: me.handle || '', detected: true, id: me.id };
  } catch (e) { U.log('channel auto-detect failed: ' + e.message); }
  return fb;
}

// Refuse only the Stoic channel by default. Set STRICT_HANDLE=1 to require EXPECTED_YT_HANDLE exactly.
const BLOCK = () => String(process.env.BLOCK_YT_HANDLES || '@mindwakers').toLowerCase().split(',').map((x) => x.trim().replace(/^@?/, '@')).filter(Boolean);

async function assertChannel(token) {
  const me = await whoAmI(token);
  if (!me.ok) {
    U.log(`channel check could not run (HTTP ${me.status}); continuing, the token uploads to its own channel`);
    return { checked: false };
  }
  if (BLOCK().includes(me.handle)) throw new Error(`Token belongs to ${me.handle}, which is blocked for this pipeline. Upload cancelled.`);
  if (process.env.STRICT_HANDLE === '1' && me.handle !== WANT()) throw new Error(`Channel mismatch: token belongs to "${me.title}" (${me.handle}) but EXPECTED_YT_HANDLE is ${WANT()}. Upload cancelled.`);
  U.log(`channel check ok: ${me.title} (${me.handle})`);
  return Object.assign({ checked: true }, me);
}

const API = 'https://www.googleapis.com/youtube/v3';
async function yt(token, method, url, body) {
  const r = await fetch(url, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(30000) });
  const t = await r.text();
  if (!r.ok) throw new Error(`HTTP ${r.status} ${t.slice(0, 160)}`);
  return t ? JSON.parse(t) : {};
}

/** Nice-to-have extras after the upload. Every step is optional: a failure is logged and never breaks the run. */
async function extras(token, id, o) {
  const step = async (name, fn) => { try { await fn(); U.log(`extra ok: ${name}`); } catch (e) { U.log(`extra skipped (${name}): ${e.message}`); } };
  await step('language', async () => {
    const j = await yt(token, 'GET', `${API}/videos?part=snippet&id=${id}`);
    const sn = j.items && j.items[0] && j.items[0].snippet;
    if (!sn) throw new Error('video not readable yet');
    await yt(token, 'PUT', `${API}/videos?part=snippet`, { id, snippet: { title: sn.title, description: sn.description, tags: sn.tags, categoryId: sn.categoryId, defaultLanguage: 'en', defaultAudioLanguage: 'en' } });
  });
  // one playlist per week (new one each Monday); about 1 video in 5 is posted with no playlist at all. LANE_PLAYLIST=0 turns it off.
  if (process.env.LANE_PLAYLIST !== '0' && Math.random() >= 0.2) {
    await step('playlist', async () => {
      const now = new Date();
      const mon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7)));
      const label = mon.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
      const title = (process.env.LANE_PLAYLIST_TITLE || 'Side hustles: legal or illegal?') + ' - week of ' + label;
      const list = await yt(token, 'GET', `${API}/playlists?part=snippet&mine=true&maxResults=50`);
      let pl = (list.items || []).find((x) => x.snippet.title === title);
      if (!pl) pl = await yt(token, 'POST', `${API}/playlists?part=snippet,status`, { snippet: { title, description: 'This week\'s side income ideas explained simply: which are legal, which are not, and which only look safe.' }, status: { privacyStatus: 'public' } });
      await yt(token, 'POST', `${API}/playlistItems?part=snippet`, { snippet: { playlistId: pl.id, resourceId: { kind: 'youtube#video', videoId: id } } });
    });
  } else U.log('extra skipped (playlist): none for this video');
  if (process.env.LANE_SRT === '1' && o.srt) {
    await step('captions (srt)', async () => {
      const b = 'lane' + Date.now();
      const meta = JSON.stringify({ snippet: { videoId: id, language: 'en', name: 'English', isDraft: false } });
      const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: application/octet-stream\r\n\r\n${o.srt}\r\n--${b}--`;
      const r = await fetch(`https://www.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${b}` }, body, signal: AbortSignal.timeout(60000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
    });
  }
}

async function uploadVideo(o) {
  const token = await getToken();
  await assertChannel(token);
  const id = await dispatcher().uploadToYouTube(token, o.file, o.title, o.description, (o.tags || []).slice(0, 15), 'finance_saas');
  if (!id) throw new Error('YouTube upload returned no video id');
  U.log(`uploaded https://youtu.be/${id}`);
  await extras(token, id, o);
  await require('./verify_upload.cjs').verify(token, id);
  return { id };
}

module.exports = { channelInfo, haveCreds, getToken, whoAmI, assertChannel, uploadVideo, WANT };
