'use strict';
/**
 * After an upload: ask YouTube if the video really exists and was accepted.
 * Writes rendered_videos/upload_verified.json ({ok, id, status}); the workflow deletes the temporary release and old logs ONLY when ok is true.
 * Never throws (a failed check just means the release is kept).
 */
const fs = require('fs');
const path = require('path');
const U = require('../stoic_v2/util.cjs');

async function verify(token, id) {
  let res = { ok: false, id, status: 'unknown' };
  try {
    for (let i = 0; i < 4; i++) {
      const r = await fetch(`https://www.googleapis.com/youtube/v3/videos?part=status,processingDetails&id=${id}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
      if (r.ok) {
        const it = ((await r.json()).items || [])[0];
        if (it) {
          const st = it.status || {};
          const bad = ['failed', 'rejected', 'deleted'].includes(st.uploadStatus) || st.failureReason || st.rejectionReason;
          res = { ok: !bad && ['uploaded', 'processed'].includes(st.uploadStatus), id, status: st.uploadStatus || 'unknown', privacy: st.privacyStatus };
          if (res.ok || bad) break;
        }
      }
      await new Promise((x) => setTimeout(x, 4000));
    }
  } catch (e) { res.status = 'check error: ' + String(e.message).slice(0, 80); }
  try {
    U.ensureDir(U.OUT_DIR);
    const f = path.join(U.OUT_DIR, 'upload_verified.json');
    let all = [];
    try { all = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) {}
    all.push(res);
    fs.writeFileSync(f, JSON.stringify(all));
  } catch (_) {}
  U.log(`upload check: ${res.ok ? 'OK' : 'NOT confirmed'} (${res.id}, ${res.status})`);
  return res;
}

module.exports = { verify };
