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
const U = require('../stoic_v2/util.cjs');
const Plan = require('./plan.cjs');
const Build = require('./build.cjs');
const Meta = require('./meta.cjs');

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

  const { spec, voice, total } = await Build.buildSpec(plan, work);
  const specPath = path.join(work, 'spec.json');
  U.writeJson(specPath, spec);
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  const video = path.join(outDir, `lane_${stamp}.mp4`);
  U.run('python3', [path.join(__dirname, 'stickman.py'), specPath, video, '--voice', voice], { stdio: ['ignore', 'inherit', 'inherit'], timeout: 20 * 60 * 1000 });
  if (!U.fileOk(video, 50000)) throw new Error('Render produced no video.');
  U.log(`rendered ${video} (${total.toFixed(1)}s)`);

  const meta = await Meta.generateMeta(plan);
  const rec = { mode, format: plan.format, topic: plan.topic, hustles: plan.hustles, seconds: +total.toFixed(1), file: path.basename(video), meta };
  U.writeJson(path.join(outDir, 'lane_last.json'), rec);
  U.log(`title: ${meta.title}`);

  if (mode !== 'publish') {
    U.log('dry run: nothing uploaded');
    return;
  }
  const Pub = require('./publish.cjs');
  const r = await Pub.uploadVideo({ file: video, title: meta.title, description: meta.description, tags: meta.tags });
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
