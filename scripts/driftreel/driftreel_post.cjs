'use strict';
/**
 * Posts the finished Driftreel video to TikTok through Buffer (account: the Driftreel / archie.the.explorer6 channel).
 * Reads rendered_videos/driftreel_manifest.json (one or two parts). Part 1 goes out now, part 2 is scheduled DRIFT_PART2_HOURS (default 4) later.
 * Never posts to any other connected TikTok account (no fallback channel). Writes rendered_videos/tiktok_result.json and, on success,
 * rendered_videos/upload_verified.json so the workflow cleans temporary files. Old relay videos are pruned to the newest 4.
 * Exit code 1 = the post did not go out.
 */
const fs = require('fs');
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const core = require('./tiktok_core.cjs');

async function pruneRelay() {
  const tok = process.env.GITHUB_TOKEN || process.env.GH_TOKEN, repo = process.env.GITHUB_REPOSITORY;
  if (!tok || !repo) return;
  try {
    const H = { Authorization: `Bearer ${tok}`, 'User-Agent': 'DriftreelBot', Accept: 'application/vnd.github+json' };
    const r = await fetch(`https://api.github.com/repos/${repo}/releases/tags/buffer-media-assets`, { headers: H, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return;
    const rel = await r.json();
    const old = (rel.assets || []).filter((a) => /driftreel/i.test(a.name)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(4);
    for (const a of old) await fetch(`https://api.github.com/repos/${repo}/releases/assets/${a.id}`, { method: 'DELETE', headers: H, signal: AbortSignal.timeout(20000) });
    if (old.length) U.log(`relay cleanup: removed ${old.length} old video(s)`);
  } catch (e) { U.log('relay cleanup skipped: ' + String(e.message).slice(0, 80)); }
}

async function main() {
  const dir = U.OUT_DIR;
  const man = U.readJson(path.join(dir, 'driftreel_manifest.json'), null);
  const parts = man && (man.parts && man.parts.length ? man.parts : (man.caption ? [{ n: 1, of: 1, video: man.video, caption: man.caption }] : []));
  if (!parts || !parts.length) { console.error('[driftreel-post] no manifest/caption: nothing to post'); process.exit(1); }
  for (const p of parts) if (!p.video || !fs.existsSync(p.video)) { console.error('[driftreel-post] VIDEO_NOT_FOUND ' + p.video); process.exit(1); }
  if (process.env.DRY_RUN === 'true') { parts.forEach((p) => U.log(`dry run: TikTok post skipped. Part ${p.n}/${p.of} (${p.seconds || '?'} s) caption would be:\n${p.caption}`)); return; }
  if (!core.BUFFER_API_KEY) { console.error('[driftreel-post] BUFFER_API_KEY_2 is not set'); process.exit(1); }

  const channels = await core.discoverTikTokChannels();
  const target = core.resolveTargetChannel(channels, process.env.BUFFER_TIKTOK_DRIFTREEL_CHANNEL_ID || core.BUFFER_TIKTOK_MOVIE_CHANNEL_ID, 'driftreel');
  if (!target) { console.error('[driftreel-post] NO_TARGET_TIKTOK_CHANNEL'); process.exit(1); }
  const ver = core.verifyChannelOrSkip('driftreel', target);
  if (ver && ver.skip) { console.error(`[driftreel-post] CHANNEL_NAME_NOT_VERIFIED: ${ver.reason}`); process.exit(1); }
  U.log(`TikTok channel: "${target.name}" (${target.id}); ${parts.length} video(s)`);

  const hours = Math.max(0.5, parseFloat(process.env.DRIFT_PART2_HOURS || '4'));
  const results = [], verified = [];
  for (const p of parts) {
    U.log(`part ${p.n}/${p.of}: caption:\n${p.caption}`);
    const url = await core.uploadToPublicRelay(p.video);
    let res;
    if (p.n > 1) {
      // later parts go out hours after part 1 (scheduled in Buffer); if scheduling is refused, post right away instead of losing the part
      const dueAt = new Date(Date.now() + hours * 3600 * 1000 * (p.n - 1)).toISOString();
      U.log(`part ${p.n}: scheduled for ${dueAt}`);
      res = await core.postToTikTok(target.id, url, p.caption, null, { dueAt });
      if (!res || !res.success) { U.log('scheduling refused, posting part ' + p.n + ' now'); res = await core.postToTikTok(target.id, url, p.caption, null); }
    } else res = await core.postToTikTok(target.id, url, p.caption, null); // no fallback account on purpose
    results.push(Object.assign({ at: new Date().toISOString(), channel: target.name, part: p.n }, res));
    if (res && res.success) { U.log(`TikTok part ${p.n} accepted by Buffer: ${res.id} (${res.status})`); verified.push({ ok: true, id: res.id, status: res.status, where: 'tiktok via buffer part ' + p.n }); }
    else verified.push({ ok: false, part: p.n });
  }
  fs.writeFileSync(path.join(dir, 'tiktok_result.json'), JSON.stringify(results, null, 1));
  if (!verified.every((v) => v.ok)) { console.error('[driftreel-post] a TikTok post failed: ' + JSON.stringify(results)); process.exit(1); }
  fs.writeFileSync(path.join(dir, 'upload_verified.json'), JSON.stringify(verified));
  await pruneRelay();
}
main().catch((e) => { console.error('[driftreel-post] ' + e.message); process.exit(1); });
