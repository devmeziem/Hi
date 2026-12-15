'use strict';
/**
 * Posts the finished Driftreel video to TikTok through Buffer (account: the Driftreel / archie.the.explorer6 channel).
 * Reads rendered_videos/driftreel_manifest.json (caption written by the story engine), uses the real Buffer publisher in tiktok_core.cjs.
 * Never posts to any other connected TikTok account (no fallback channel). Writes rendered_videos/tiktok_result.json and, on success,
 * rendered_videos/upload_verified.json so the workflow cleans temporary files. Old relay videos are pruned to the newest 3.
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
    const old = (rel.assets || []).filter((a) => /driftreel/i.test(a.name)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))).slice(3);
    for (const a of old) await fetch(`https://api.github.com/repos/${repo}/releases/assets/${a.id}`, { method: 'DELETE', headers: H, signal: AbortSignal.timeout(20000) });
    if (old.length) U.log(`relay cleanup: removed ${old.length} old video(s)`);
  } catch (e) { U.log('relay cleanup skipped: ' + String(e.message).slice(0, 80)); }
}

async function main() {
  const dir = U.OUT_DIR;
  const man = U.readJson(path.join(dir, 'driftreel_manifest.json'), null);
  if (!man || !man.caption) { console.error('[driftreel-post] no manifest/caption: nothing to post'); process.exit(1); }
  const video = man.video && fs.existsSync(man.video) ? man.video : path.join(dir, 'driftreel_documentary_latest.mp4');
  if (!fs.existsSync(video)) { console.error('[driftreel-post] VIDEO_NOT_FOUND'); process.exit(1); }
  if (process.env.DRY_RUN === 'true') { U.log('dry run: TikTok post skipped. Caption would be:\n' + man.caption); return; }
  if (!core.BUFFER_API_KEY) { console.error('[driftreel-post] BUFFER_API_KEY_2 is not set'); process.exit(1); }

  const channels = await core.discoverTikTokChannels();
  const target = core.resolveTargetChannel(channels, process.env.BUFFER_TIKTOK_DRIFTREEL_CHANNEL_ID || core.BUFFER_TIKTOK_MOVIE_CHANNEL_ID, 'driftreel');
  if (!target) { console.error('[driftreel-post] NO_TARGET_TIKTOK_CHANNEL'); process.exit(1); }
  const ver = core.verifyChannelOrSkip('driftreel', target);
  if (ver && ver.skip) { console.error(`[driftreel-post] CHANNEL_NAME_NOT_VERIFIED: ${ver.reason}`); process.exit(1); }
  U.log(`TikTok channel: "${target.name}" (${target.id}); caption:\n${man.caption}`);

  const url = process.env.BUFFER_VIDEO_URL || await core.uploadToPublicRelay(video);
  const res = await core.postToTikTok(target.id, url, man.caption, null); // no fallback account on purpose
  fs.writeFileSync(path.join(dir, 'tiktok_result.json'), JSON.stringify(Object.assign({ at: new Date().toISOString(), channel: target.name, title: man.title }, res), null, 1));
  if (!res || !res.success) { console.error('[driftreel-post] TikTok post failed: ' + JSON.stringify(res)); process.exit(1); }
  U.log(`TikTok post accepted by Buffer: ${res.id} (${res.status})`);
  fs.writeFileSync(path.join(dir, 'upload_verified.json'), JSON.stringify([{ ok: true, id: res.id, status: res.status, where: 'tiktok via buffer' }]));
  await pruneRelay();
}
main().catch((e) => { console.error('[driftreel-post] ' + e.message); process.exit(1); });
