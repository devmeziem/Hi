'use strict';
/** Automatic quality gate for a rendered Lane Short. Nothing is uploaded unless every check passes. */
const fs = require('fs');
const cp = require('child_process');

function sh(cmd, args) {
  const r = cp.spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { out: (r.stdout || '') + (r.stderr || ''), code: r.status };
}

function check(video, anim) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: String(detail) });
  const pr = sh('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate,duration', '-of', 'json', video]);
  let streams = [];
  try { streams = JSON.parse(pr.out).streams || []; } catch (_) {}
  const v = streams.find((s) => s.codec_type === 'video') || {};
  const a = streams.find((s) => s.codec_type === 'audio');
  const dur = parseFloat(v.duration || 0);
  add('size 1080x1920', v.width === 1080 && v.height === 1920, `${v.width}x${v.height}`);
  add('length 15-59s (Shorts)', dur >= 15 && dur <= 59, `${dur.toFixed(1)}s`);
  add('has audio track', !!a, a ? 'yes' : 'no audio');
  add('file size 0.3-60 MB', fs.statSync(video).size > 3e5 && fs.statSync(video).size < 60e6, `${(fs.statSync(video).size / 1e6).toFixed(1)} MB`);
  const vol = sh('ffmpeg', ['-hide_banner', '-i', video, '-af', 'volumedetect', '-vn', '-f', 'null', '-']).out;
  const mean = parseFloat((vol.match(/mean_volume:\s*(-?[\d.]+)/) || [])[1]);
  const max = parseFloat((vol.match(/max_volume:\s*(-?[\d.]+)/) || [])[1]);
  add('voice audible (mean above -30 dB)', mean > -30, `${mean} dB`);
  add('no clipping (peak at or below 0 dB)', max <= 0.1, `${max} dB`);
  const sil = sh('ffmpeg', ['-hide_banner', '-i', video, '-af', 'silencedetect=n=-40dB:d=2.2', '-vn', '-f', 'null', '-']).out;
  const longSilence = (sil.match(/silence_duration/g) || []).length;
  add('no dead air over 2.2s', longSilence === 0, `${longSilence} gaps`);
  // frames must not be blank: sample 5 moments
  let flat = 0;
  for (let i = 1; i <= 5; i++) {
    const t = (dur * i) / 6;
    const buf = cp.spawnSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', video, '-frames:v', '1', '-vf', 'scale=108:192,format=gray', '-f', 'rawvideo', '-']).stdout || Buffer.alloc(0);
    if (!buf.length) { flat++; continue; }
    let s = 0, s2 = 0;
    for (const b of buf) { s += b; s2 += b * b; }
    const m = s / buf.length;
    if (Math.sqrt(Math.max(0, s2 / buf.length - m * m)) < 6) flat++;
  }
  add('no blank frames', flat === 0, `${flat} of 5 samples blank`);
  if (anim && typeof anim.lip_corr === 'number') {
    add('lip-sync follows the voice (corr >= 0.6)', anim.lip_corr >= 0.6, anim.lip_corr);
    add('mouth opens on speech (>= 85%)', anim.voiced_open_ratio >= 0.85, anim.voiced_open_ratio);
    add('mouth closes in silence (>= 70%)', anim.quiet_closed_ratio >= 0.7, anim.quiet_closed_ratio);
    add('presenter keeps moving (no still span over 1.6s)', anim.longest_still_s <= 1.6, anim.longest_still_s + 's');
    add('enough gesture energy (>= 25 deg/s)', anim.motion_deg_per_s >= 25, anim.motion_deg_per_s);
  } else {
    add('animation stats present', false, 'missing');
  }
  return { ok: checks.every((c) => c.ok), checks };
}

module.exports = { check };
