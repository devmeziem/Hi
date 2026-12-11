'use strict';
/**
 * Bulk clean-up of @only_lanecash (the CH1 channel). Safe by default: it only LISTS.
 *   WIPE_ACTION = list (default) | private | delete
 *   WIPE_LIMIT  = how many videos to handle this run (oldest first), default 10
 *   CONFIRM     = must be YES-DELETE for action=delete
 * Refuses to run unless the token belongs to EXPECTED_YT_HANDLE. Needs the full "youtube" (or youtube.force-ssl) OAuth scope for private/delete.
 * YouTube quota: every delete/update costs 50 units out of 10,000 per day, so about 190 videos per day at most.
 */
const fs = require('fs');
const Report = require('../ci/report.cjs');
Report.install('wipe');
const U = require('../stoic_v2/util.cjs');
const P = require('./publish.cjs');

const API = 'https://www.googleapis.com/youtube/v3';

async function call(token, url, opt) {
  const r = await fetch(url, Object.assign({ signal: AbortSignal.timeout(30000) }, opt, { headers: Object.assign({ Authorization: `Bearer ${token}` }, (opt && opt.headers) || {}) }));
  return r;
}

async function listUploads(token) {
  const r = await call(token, `${API}/channels?part=contentDetails&mine=true`);
  const j = await r.json();
  const up = j.items && j.items[0] && j.items[0].contentDetails.relatedPlaylists.uploads;
  if (!up) throw new Error('Could not find the uploads playlist: ' + JSON.stringify(j).slice(0, 200));
  const out = [];
  let page = '';
  do {
    const rr = await call(token, `${API}/playlistItems?part=snippet,contentDetails&maxResults=50&playlistId=${up}${page ? '&pageToken=' + page : ''}`);
    const jj = await rr.json();
    if (!rr.ok) throw new Error('playlistItems failed: ' + JSON.stringify(jj).slice(0, 300));
    (jj.items || []).forEach((it) => out.push({ id: it.contentDetails.videoId, title: it.snippet.title, at: it.contentDetails.videoPublishedAt || it.snippet.publishedAt }));
    page = jj.nextPageToken || '';
  } while (page);
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at))); // oldest first
}

async function scopesOf(token) {
  try {
    const r = await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token), { signal: AbortSignal.timeout(15000) });
    const j = await r.json();
    return String(j.scope || '').split(/\s+/).filter(Boolean);
  } catch (_) {
    return [];
  }
}

async function main() {
  const action = String(process.env.WIPE_ACTION || 'list').toLowerCase();
  const limit = Math.max(1, Math.min(190, parseInt(process.env.WIPE_LIMIT || '10', 10) || 10));
  const token = await P.getToken();
  const me = await P.assertChannel(token);
  if (!me.checked) throw new Error('Channel could not be verified; refusing to touch any video.');
  const scopes = await scopesOf(token);
  const canWrite = scopes.some((s) => /\/auth\/youtube$/.test(s) || /youtube\.force-ssl$/.test(s));
  U.log(`token scopes: ${scopes.join(', ') || '(unknown)'}`);
  U.log(`can delete/modify videos: ${canWrite ? 'YES' : 'NO (needs the full youtube or youtube.force-ssl scope)'}`);
  const vids = await listUploads(token);
  U.log(`channel ${me.title} has ${vids.length} videos in its uploads list`);
  vids.slice(0, 15).forEach((v) => U.log(`  ${String(v.at).slice(0, 10)}  ${v.id}  ${v.title}`));
  if (action === 'list') return;
  if (!canWrite) throw new Error('This token cannot delete or edit videos. Re-authorise the channel with the full youtube scope (or youtube.force-ssl) and replace YOUTUBE_REFRESH_TOKEN_CH1. Nothing was changed.');
  if (action === 'delete' && process.env.CONFIRM !== 'YES-DELETE') throw new Error('action=delete needs CONFIRM=YES-DELETE. Nothing was changed.');
  if (!['private', 'delete'].includes(action)) throw new Error('WIPE_ACTION must be list, private or delete.');
  const batch = vids.slice(0, limit);
  let done = 0, skipped = 0;
  for (const v of batch) {
    let r;
    if (action === 'delete') {
      r = await call(token, `${API}/videos?id=${v.id}`, { method: 'DELETE' });
    } else {
      const gs = await call(token, `${API}/videos?part=status&id=${v.id}`);
      const st = (((await gs.json()).items || [])[0] || {}).status;
      if (!st) { skipped++; continue; }
      if (st.privacyStatus === 'private') { skipped++; continue; }
      st.privacyStatus = 'private';
      r = await call(token, `${API}/videos?part=status`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: v.id, status: st }) });
    }
    if (r.status === 204 || r.ok) { done++; U.log(`${action} ok: ${v.id} ${v.title}`); continue; }
    const txt = (await r.text()).slice(0, 300);
    if (r.status === 403 && /quota/i.test(txt)) { U.log('YouTube daily quota reached; stopping. Run again tomorrow.'); break; }
    if (r.status === 404) { skipped++; continue; }
    U.log(`${action} failed for ${v.id}: HTTP ${r.status} ${txt}`);
    skipped++;
  }
  U.log(`DONE: ${done} ${action === 'delete' ? 'deleted' : 'set to private'}, ${skipped} skipped, about ${Math.max(0, vids.length - done)} left`);
}

main().catch((e) => { console.error('[wipe] FAILED: ' + e.message); process.exitCode = 1; });
