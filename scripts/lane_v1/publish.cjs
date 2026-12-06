'use strict';
/**
 * Upload for @only_lanecash using the finance channel's YouTube OAuth secrets (CH1).
 * STRICT channel check: asks YouTube which channel the token belongs to and refuses to upload unless it is EXPECTED_YT_HANDLE.
 * If the token cannot read its own channel (upload-only scope) the upload is refused too, unless ALLOW_UNVERIFIED=1.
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

async function assertChannel(token) {
  const want = WANT();
  const me = await whoAmI(token);
  if (!me.ok) {
    if (process.env.ALLOW_UNVERIFIED === '1') {
      U.log(`channel check could not run (HTTP ${me.status}); ALLOW_UNVERIFIED=1 so continuing`);
      return { checked: false };
    }
    throw new Error(`Cannot verify which channel this token belongs to (HTTP ${me.status}: ${me.detail}). Upload cancelled. The OAuth token needs the youtube.readonly (or full youtube) scope, or set ALLOW_UNVERIFIED=1 to skip this check.`);
  }
  if (me.handle !== want) throw new Error(`Channel mismatch: token belongs to "${me.title}" (${me.handle}) but EXPECTED_YT_HANDLE is ${want}. Upload cancelled.`);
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

module.exports = { haveCreds, getToken, whoAmI, assertChannel, uploadVideo, WANT };
