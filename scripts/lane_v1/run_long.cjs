'use strict';
/**
 * Finance channel long-form video (16:9). MODE=dry_run (default) renders and writes metadata; MODE=publish also uploads.
 *   LONG_MINUTES=10 (default) or 60.  LONG_TOPIC=...  LONG_FORMAT=deep_dive|roundup|scam_anatomy|start_small_guide|guru_lessons
 * Test hook: LONG_PLAN_FILE=path.json skips the AI script writer.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const Report = require('../ci/report.cjs');
Report.install('lane-long');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');
const Plan = require('./longplan.cjs');
const Build = require('./longbuild.cjs');

const ts = (s) => { s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(x).padStart(2, '0'); };

function qa(video, expect) {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: !!ok, detail: String(detail) });
  const pr = cp.spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height,duration', '-of', 'json', video], { encoding: 'utf8' });
  let st = [];
  try { st = JSON.parse(pr.stdout).streams || []; } catch (_) {}
  const v = st.find((s) => s.codec_type === 'video') || {};
  const a = st.find((s) => s.codec_type === 'audio');
  const dur = parseFloat(v.duration || 0);
  add('size 1920x1080', v.width === 1920 && v.height === 1080, `${v.width}x${v.height}`);
  add('length matches the script', Math.abs(dur - expect) < Math.max(5, expect * 0.02), `${dur.toFixed(0)}s vs ${expect.toFixed(0)}s`);
  add('has audio', !!a, a ? 'yes' : 'none');
  const size = fs.statSync(video).size;
  add('file size under 1.9 GB', size > 2e5 && size < 1.9e9, `${(size / 1e6).toFixed(0)} MB`);
  const vol = cp.spawnSync('ffmpeg', ['-hide_banner', '-i', video, '-af', 'volumedetect', '-vn', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const m = parseFloat(((vol.stderr || '').match(/mean_volume:\s*(-?[\d.]+)/) || [])[1]);
  add('voice audible', m > -32, `${m} dB`);
  let flat = 0;
  for (let i = 1; i <= 6; i++) {
    const buf = cp.spawnSync('ffmpeg', ['-v', 'error', '-ss', String((dur * i) / 7), '-i', video, '-frames:v', '1', '-vf', 'scale=192:108,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 24 }).stdout || Buffer.alloc(0);
    let s = 0, s2 = 0;
    for (const b of buf) { s += b; s2 += b * b; }
    const mm = buf.length ? s / buf.length : 0;
    if (!buf.length || Math.sqrt(Math.max(0, s2 / buf.length - mm * mm)) < 6) flat++;
  }
  add('no blank frames', flat === 0, `${flat} of 6`);
  return { ok: checks.every((c) => c.ok), checks };
}

async function meta(plan, chapters, channel) {
  const brand = channel.detected ? '#' + String(channel.title || '').replace(/[^A-Za-z0-9]/g, '').slice(0, 24) : '';
  const NEWL = ['start_small_guide', 'guru_lessons'].includes(plan.format);
  const lines = chapters.map((c) => `${ts(c.t)} ${c.title}`);
  if (lines.length && !lines[0].startsWith('0:00')) lines[0] = '0:00 ' + chapters[0].title;
  const desc = [
    plan.description,
    '',
    'Chapters:',
    ...lines,
    'Xenvest x LaneCash: one channel, one team. More at https://lanecash.name.ng',
    '',
    'Educational only. This is not financial or legal advice, and rules and taxes differ by country, so check your local rules before you act.',
    '',
    [brand.length > 1 ? brand : '', '#Xenvest', '#LaneCash'].concat(NEWL ? ['#smallbusiness', '#moneylessons'] : ['#sidehustle', '#makemoneyonline']).filter(Boolean).join(' ')
  ].join('\n').slice(0, 4800);
  return { title: plan.title.slice(0, 95), description: desc, tags: [...new Set(['xenvest', 'lanecash'].concat(NEWL ? ['small business ideas', 'investing for beginners', 'money lessons'] : ['side hustle', 'make money online', 'legal or illegal']).concat(plan.tags))].slice(0, 15) };
}

async function main() {
  const mode = (process.env.MODE || 'dry_run').toLowerCase();
  const minutes = parseInt(process.env.LONG_MINUTES || '10', 10) || 10;
  const work = U.ensureDir(path.join(U.ROOT, 'test_artifacts', 'lane_long'));
  const outDir = U.ensureDir(U.OUT_DIR);
  U.log(`mode=${mode} minutes=${minutes}`);
  let plan;
  if (process.env.LONG_PLAN_FILE) plan = JSON.parse(fs.readFileSync(process.env.LONG_PLAN_FILE, 'utf8'));
  else plan = await Plan.makeLongPlan(minutes);
  U.writeJson(path.join(work, 'plan.json'), plan);
  U.log(`plan ok: "${plan.title}" ${plan.chapters.length} chapters, ${plan.words} words`);
  Report.attach(path.join(work, 'plan.json'), 'plan.json');

  const channel = await require('./publish.cjs').channelInfo();
  const { spec, voice, bed, total, chapters } = await Build.buildLong(plan, work, channel);
  const specPath = path.join(work, 'spec.json');
  U.writeJson(specPath, spec);
  U.log(`voice done: ${(total / 60).toFixed(1)} min, ${spec.scenes.length} scenes`);
  const video = path.join(outDir, `lane_long_${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)}.mp4`);
  const t0 = Date.now();
  const rr = cp.spawnSync('python3', [path.join(__dirname, 'lane_long.py'), specPath, video, '--voice', voice, '--bed', bed], { stdio: ['ignore', 'inherit', 'inherit'], timeout: (parseInt(process.env.LONG_RENDER_MIN || '280', 10)) * 60 * 1000 });
  if (rr.status !== 0 || !U.fileOk(video, 100000)) throw new Error('Long render failed (status ' + rr.status + ').');
  U.log(`rendered in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  const q = qa(video, total);
  q.checks.forEach((c) => U.log(`qa ${c.ok ? 'PASS' : 'FAIL'}: ${c.name} (${c.detail})`));
  U.writeJson(path.join(work, 'qa.json'), q);
  Report.attach(path.join(work, 'qa.json'), 'qa.json');
  Report.setStats({ minutes: +(total / 60).toFixed(1), chapters: chapters.length, qa_ok: q.ok });
  if (!q.ok) throw new Error('Long video quality gate failed: ' + q.checks.filter((c) => !c.ok).map((c) => `${c.name} [${c.detail}]`).join('; '));

  const thumb = path.join(outDir, 'lane_long_thumb.jpg');
  cp.spawnSync('python3', [path.join(__dirname, 'lane_long.py'), '--thumb', thumb, plan.thumb_text || plan.title, ['navy', 'plum', 'indigo', 'wine', 'forest'][Math.floor(Math.random() * 5)]]);
  const m = await meta(plan, chapters, channel);
  U.writeJson(path.join(outDir, 'lane_long_last.json'), { mode, title: m.title, minutes: +(total / 60).toFixed(1), chapters, file: path.basename(video), meta: m });
  U.log(`title: ${m.title}`);
  if (mode !== 'publish') { U.log('dry run: nothing uploaded'); return; }

  const Pub = require('./publish.cjs');
  process.env.LANE_PLAYLIST_TITLE = process.env.LANE_PLAYLIST_TITLE || 'Full guides: side hustles explained';
  const r = await Pub.uploadVideo({ file: video, title: m.title, description: m.description, tags: m.tags });
  if (U.fileOk(thumb, 5000)) {
    try {
      const tok = await Pub.getToken();
      const resp = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${r.id}&uploadType=media`, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(thumb), signal: AbortSignal.timeout(60000) });
      U.log(resp.ok ? 'thumbnail set' : `thumbnail skipped: HTTP ${resp.status} (the channel may need phone verification for custom thumbnails)`);
    } catch (e) { U.log('thumbnail skipped: ' + e.message); }
  }
  const hist = U.readJson(path.join(U.DATA_DIR, 'lane_used.json'), { topics: [] });
  hist.topics.push({ t: `${plan.topic} ${plan.title}`, f: plan.format, long: true, id: r.id, at: new Date().toISOString() });
  hist.topics = hist.topics.slice(-300);
  U.writeJson(path.join(U.DATA_DIR, 'lane_used.json'), hist);
  U.log(`published https://youtu.be/${r.id}`);
}

main().catch((e) => { console.error('[lane-long] FAILED:', e.message); process.exit(1); });
