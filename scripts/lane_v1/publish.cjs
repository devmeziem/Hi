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

async function uploadVideo(o) {
  const token = await getToken();
  await assertChannel(token);
  const id = await dispatcher().uploadToYouTube(token, o.file, o.title, o.description, (o.tags || []).slice(0, 15), 'finance_saas');
  if (!id) throw new Error('YouTube upload returned no video id');
  U.log(`uploaded https://youtu.be/${id}`);
  return { id };
}

module.exports = { channelInfo, haveCreds, getToken, whoAmI, assertChannel, uploadVideo, WANT };
