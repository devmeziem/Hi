'use strict';
/**
 * @only_lanecash stickman Shorts.
 *   MODE=verify   -> only report which channel the CH1 secrets belong to
 *   MODE=dry_run  -> write plan, voice, video and metadata (artifact), upload nothing   [default]
 *   MODE=publish  -> same, then upload (strict channel check against EXPECTED_YT_HANDLE) and save topic history
 * Test hook: LANE_PLAN_FILE=path.json skips the AI script writer (still validated).
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const Report = require('../ci/report.cjs');
Report.install('lane');
const U = require('../stoic_v2/util.cjs');
const Plan = require('./plan.cjs');
const Build = require('./build.cjs');
const Meta = require('./meta.cjs');
const QA = require('./qa.cjs');

function toSrt(spec) {
  const ts = (t) => { const ms = Math.round(t * 1000); const p = (n, l) => String(n).padStart(l, '0'); return `${p(Math.floor(ms / 3600000), 2)}:${p(Math.floor(ms / 60000) % 60, 2)}:${p(Math.floor(ms / 1000) % 60, 2)},${p(ms % 1000, 3)}`; };
  let t0 = 0, n = 0, out = '';
  for (const sc of spec.scenes) {
    const ws = sc.words || [];
    for (let i = 0; i < ws.length; i += 5) {
      const g = ws.slice(i, i + 5);
      out += `${++n}\n${ts(t0 + g[0][1])} --> ${ts(t0 + g[g.length - 1][2] + 0.1)}\n${g.map((w) => w[0]).join(' ')}\n\n`;
    }
    t0 += sc.dur;
  }
  return out;
}

async function main() {
  const mode = (process.env.MODE || 'dry_run').toLowerCase();
  if (mode === 'verify') {
    const ok = await require('./verify_channel.cjs').main();
    process.exit(ok ? 0 : 1);
  }
  const work = U.ensureDir(path.join(U.ROOT, 'test_artifacts', 'lane_v1'));
  const outDir = U.ensureDir(U.OUT_DIR);
  const format = Plan.pickFormat();
  U.log(`mode=${mode} format=${format}`);

  let plan;
  if (process.env.LANE_PLAN_FILE) {
    plan = Plan.normalize(JSON.parse(fs.readFileSync(process.env.LANE_PLAN_FILE, 'utf8')), JSON.parse(fs.readFileSync(process.env.LANE_PLAN_FILE, 'utf8')).format || format);
    const problem = Plan.validate(plan, plan.format, []);
    if (problem) throw new Error('LANE_PLAN_FILE invalid: ' + problem);
  } else {
    plan = await Plan.makePlan(format);
  }
  U.writeJson(path.join(work, 'plan.json'), plan);
  U.log(`plan ok: ${plan.topic} | ${plan.hustles.join(', ')}`);

  const channel = await require('./publish.cjs').channelInfo();
  U.log(`channel: ${channel.title} ${channel.handle} (${channel.detected ? 'auto-detected' : 'default'})`);
  const { spec, voice, total } = await Build.buildSpec(plan, work, channel);
  const specPath = path.join(work, 'spec.json');
  U.writeJson(specPath, spec);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  const video = path.join(outDir, `lane_${stamp}.mp4`);
  const rr = cp.spawnSync('python3', [path.join(__dirname, 'lane_render.py'), specPath, video, '--voice', voice], { encoding: 'utf8', timeout: 20 * 60 * 1000, maxBuffer: 64 * 1024 * 1024 });
  if (rr.stdout) console.log(rr.stdout.trim());
  if (rr.status !== 0) {
    console.error((rr.stderr || '').split('\n').slice(-25).join('\n'));
    throw new Error(`renderer exited ${rr.status}`);
  }
  if (!U.fileOk(video, 50000)) throw new Error('Render produced no video.');
  U.log(`rendered ${video} (${total.toFixed(1)}s)`);
  require('./beds.cjs').mixUnder(video, 'fin_short', 0.3); // quiet guitar/piano bed under the voice (skipped silently if anything fails)
  Report.attach(specPath, 'spec.json');
  Report.attach(path.join(work, 'plan.json'), 'plan.json');
  Report.attach(video, 'video.mp4');
  const contact = path.join(work, 'contact.jpg');
  cp.spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', video, '-vf', 'fps=0.6,scale=216:-1,tile=8x5', '-frames:v', '1', '-q:v', '5', contact]);
  Report.attach(contact, 'contact.jpg');
  let anim = {};
  try { anim = JSON.parse(fs.readFileSync(video + '.anim.json', 'utf8')); } catch (_) {}
  const qa = QA.check(video, anim);
  U.writeJson(path.join(work, 'qa.json'), { anim, ...qa });
  Report.attach(path.join(work, 'qa.json'), 'qa.json');
  Report.setStats({ seconds: +total.toFixed(1), format: plan.format, qa_ok: qa.ok, ...anim });
  qa.checks.forEach((c) => U.log(`qa ${c.ok ? 'PASS' : 'FAIL'}: ${c.name} (${c.detail})`));
  if (!qa.ok) throw new Error('Video quality gate failed: ' + qa.checks.filter((c) => !c.ok).map((c) => `${c.name} [${c.detail}]`).join('; '));

  const meta = await Meta.generateMeta(plan, channel);
  const rec = { mode, format: plan.format, topic: plan.topic, hustles: plan.hustles, seconds: +total.toFixed(1), file: path.basename(video), meta };
  U.writeJson(path.join(outDir, 'lane_last.json'), rec);
  Report.attach(path.join(outDir, 'lane_last.json'), 'lane_last.json');
  Report.setStats({ title: meta.title });
  U.log(`title: ${meta.title}`);

  if (mode !== 'publish') {
    U.log('dry run: nothing uploaded');
    return;
  }
  const Pub = require('./publish.cjs');
  const r = await Pub.uploadVideo({ file: video, title: meta.title, description: meta.description, tags: meta.tags, srt: toSrt(spec) });
  Meta.recordTitle(meta.title, plan.format);
  const hist = U.readJson(path.join(U.DATA_DIR, 'lane_used.json'), { topics: [] });
  hist.topics.push({ t: `${plan.hustles.join(' ')} ${plan.topic}`, f: plan.format, id: r.id, at: new Date().toISOString() });
  hist.topics = hist.topics.slice(-300);
  U.writeJson(path.join(U.DATA_DIR, 'lane_used.json'), hist);
  U.log(`published https://youtu.be/${r.id}`);
}

main().catch((e) => {
  console.error('[lane] FAILED:', e.message);
  process.exit(1);
});
