'use strict';
/**
 * Stoic v2 shared helpers (Node built-ins only, no npm install needed).
 * Everything for the @mindwakers Stoic channel lives in scripts/stoic_v2/.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const WORK_DIR = path.join(ROOT, 'test_artifacts', 'stoic_v2');
const OUT_DIR = path.join(ROOT, 'rendered_videos');

function ensureDir(d) {
  fs.mkdirSync(d, { recursive: true });
  return d;
}
function readJson(p, fallback) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (_) {
    return fallback;
  }
}
function writeJson(p, obj) {
  ensureDir(path.dirname(p));
  fs.writeFileSync(p, JSON.stringify(obj, null, 2));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function words(s) {
  return norm(s)
    .split(' ')
    .filter((w) => w.length > 2);
}
function jaccard(a, b) {
  const A = new Set(words(a));
  const B = new Set(words(b));
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / Math.max(A.size, B.size);
}
function sha(s) {
  return crypto.createHash('sha256').update(norm(s)).digest('hex').slice(0, 16);
}
function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}
function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Run a program WITHOUT a shell (no quoting bugs, no injection). */
function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, Object.assign({ encoding: 'utf8', maxBuffer: 1 << 28 }, opts || {}));
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${cmd} exited ${r.status}: ${(r.stderr || '').slice(-900)}`);
  return r.stdout;
}
function ffmpeg(args) {
  return run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error'].concat(args));
}
function duration(file) {
  const out = run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
  return parseFloat(out) || 0;
}
function fileOk(p, min) {
  try {
    return fs.statSync(p).size >= (min || 1000);
  } catch (_) {
    return false;
  }
}
/** Escape a path for use inside an ffmpeg filter option. */
function filterPath(p) {
  return String(p).replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}
function log() {
  console.log.apply(console, ['[stoic-v2]'].concat([].slice.call(arguments)));
}
const offline = () => process.env.STOIC_OFFLINE === '1';

module.exports = {
  ROOT, DATA_DIR, WORK_DIR, OUT_DIR,
  ensureDir, readJson, writeJson, sleep, norm, words, jaccard, sha, pick, shuffle,
  run, ffmpeg, duration, fileOk, filterPath, log, offline
};

// Publish a run report (log, status, attachments) to the ci-reports branch when running inside GitHub Actions.
if (process.env.GITHUB_ACTIONS && require.main) {
  try { require('../ci/report.cjs').install(path.basename(require.main.filename, '.cjs')); } catch (_) {}
}
