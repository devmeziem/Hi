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

async function uploadVideo(o) {
  const token = await getToken();
  await assertChannel(token);
  const tags = (o.tags || []).slice(0, 15);
  const id = await dispatcher().uploadToYouTube(token, o.file, o.title, o.description, tags, 'motivation_stoicism');
  if (!id) throw new Error('YouTube upload returned no video id');
  U.log(`uploaded https://youtu.be/${id}`);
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

module.exports = { haveCreds, uploadVideo, setThumbnail };
