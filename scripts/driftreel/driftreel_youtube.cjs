'use strict';
/**
 * Optional YouTube Short for Driftreel (Channel 4). Silent when the credentials are missing or the upload fails:
 * it only logs what happened and always exits 0, so TikTok is never affected.
 */
const fs = require('fs');
const path = require('path');
const U = require('../stoic_v2/util.cjs');

(async () => {
  try {
    const e = process.env;
    if (e.DRY_RUN === 'true' || e.PUBLISH_YOUTUBE === 'false') { U.log('YouTube skipped (dry run or switched off)'); return; }
    if (!e.YOUTUBE_CLIENT_ID_CH4 || !e.YOUTUBE_CLIENT_SECRET_CH4 || !e.YOUTUBE_REFRESH_TOKEN_CH4) { U.log('YouTube skipped: no credentials (YOUTUBE_*_CH4 secrets are not set). TikTok is not affected.'); return; }
    const man = U.readJson(path.join(U.OUT_DIR, 'driftreel_manifest.json'), null);
    const list = man && (man.parts && man.parts.length ? man.parts : [man]);
    if (!list || !list.length || !fs.existsSync(list[0].video)) { U.log('YouTube skipped: no finished video found'); return; }
    process.env.YOUTUBE_CLIENT_ID = e.YOUTUBE_CLIENT_ID_CH4; process.env.YOUTUBE_CLIENT_SECRET = e.YOUTUBE_CLIENT_SECRET_CH4; process.env.YOUTUBE_REFRESH_TOKEN = e.YOUTUBE_REFRESH_TOKEN_CH4;
    const { uploadYouTubeShort } = require('../youtube_channel_dispatcher.cjs');
    for (const p of list) {
      const r = await uploadYouTubeShort({ videoPath: p.video, title: p.youtubeTitle, description: p.youtubeDescription, tags: p.tags, channelId: 'movie_brand' });
      U.log('YouTube upload result: ' + JSON.stringify(r || 'sent').slice(0, 200));
    }
  } catch (err) {
    U.log('YouTube skipped after an error (TikTok is not affected): ' + String(err && err.message).slice(0, 200));
  }
  process.exit(0);
})();
