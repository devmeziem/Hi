'use strict';
/**
 * CI report writer. Captures everything a run prints and, when the run ends (pass or fail), publishes a small
 * report to the orphan branch "ci-reports" so it can be read without opening the Actions page:
 *   <name>/last.md        status, links, readiness streak, log tail
 *   <name>/last.log       full log (tail)
 *   <name>/history.json   last 30 runs
 *   <name>/<attachments>  plan.json, qa.json, contact.jpg, video.mp4 ... (whatever the run attached)
 * Best effort: any problem in here is swallowed and never changes the run's exit code. Does nothing outside GitHub Actions.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');

const BRANCH = 'ci-reports';
const MAX_ATTACH = 30 * 1024 * 1024;
let NAME = 'run';
let startedAt = Date.now();
const lines = [];
const attachments = [];
let stats = {};
let installed = false;

const strip = (s) => String(s).replace(/\x1b\[[0-9;]*m/g, '');

function install(name) {
  if (installed) return;
  installed = true;
  NAME = name;
  startedAt = Date.now();
  for (const m of ['log', 'info', 'warn', 'error']) {
    const orig = console[m].bind(console);
    console[m] = (...a) => {
      try {
        lines.push(`${new Date().toISOString().slice(11, 19)} ${strip(a.map((x) => (typeof x === 'string' ? x : x && x.stack ? x.stack : JSON.stringify(x))).join(' '))}`);
      } catch (_) {}
      orig(...a);
    };
  }
  process.on('uncaughtException', (e) => { console.error('UNCAUGHT', e && e.stack || e); process.exitCode = 1; });
  process.on('unhandledRejection', (e) => { console.error('UNHANDLED REJECTION', e && e.stack || e); process.exitCode = 1; });
  process.on('exit', (code) => { try { flush(process.exitCode || code || 0); } catch (e) { process.stderr.write('[ci-report] failed: ' + e.message + '\n'); } });
}

function attach(file, asName) {
  attachments.push({ file, as: asName || path.basename(file) });
}
function setStats(o) { stats = Object.assign(stats, o); }
function note(s) { lines.push(`${new Date().toISOString().slice(11, 19)} [note] ${s}`); }

function git(args, opts) {
  return cp.execFileSync('git', args, Object.assign({ encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 90000, maxBuffer: 64 * 1024 * 1024 }, opts || {}));
}

function runUrl() {
  const e = process.env;
  return e.GITHUB_SERVER_URL && e.GITHUB_REPOSITORY && e.GITHUB_RUN_ID ? `${e.GITHUB_SERVER_URL}/${e.GITHUB_REPOSITORY}/actions/runs/${e.GITHUB_RUN_ID}` : '';
}

function flush(code) {
  if (!process.env.GITHUB_ACTIONS && !process.env.CI_REPORT_FORCE) return;
  const ok = code === 0;
  const text = lines.join('\n');
  const failLine = (lines.slice().reverse().find((l) => /FAILED|Error:|UNCAUGHT|UNHANDLED/.test(l)) || '').slice(0, 400);
  const mode = process.env.MODE || '';
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cir-'));
  const idx = path.join(tmp, 'index');
  const envG = Object.assign({}, process.env, { GIT_INDEX_FILE: idx, GIT_AUTHOR_NAME: 'ci-report', GIT_AUTHOR_EMAIL: 'ci-report@users.noreply.github.com', GIT_COMMITTER_NAME: 'ci-report', GIT_COMMITTER_EMAIL: 'ci-report@users.noreply.github.com' });
  let base = '';
  try { git(['fetch', '--depth=1', 'origin', BRANCH]); base = 'FETCH_HEAD'; } catch (_) {}
  let history = [];
  if (base) {
    try { history = JSON.parse(git(['show', `${base}:${NAME}/history.json`])); } catch (_) {}
  }
  if (!Array.isArray(history)) history = [];
  const entry = { at: new Date().toISOString(), ok, mode, run: runUrl(), sec: Math.round((Date.now() - startedAt) / 1000), error: ok ? '' : failLine, stats };
  history.push(entry);
  history = history.slice(-30);
  // readiness: consecutive successful non-verify runs counted from the newest
  const real = history.filter((h) => h.mode && h.mode !== 'verify');
  let streak = 0;
  for (let i = real.length - 1; i >= 0 && real[i].ok; i--) streak++;

  const files = {};
  const put = (p, buf) => { files[`${NAME}/${p}`] = Buffer.isBuffer(buf) ? buf : Buffer.from(String(buf)); };
  const att = [];
  for (const a of attachments) {
    try {
      if (fs.existsSync(a.file) && fs.statSync(a.file).size <= MAX_ATTACH) { put(a.as, fs.readFileSync(a.file)); att.push(a.as); }
    } catch (_) {}
  }
  const tail = text.length > 60000 ? '...(cut)...\n' + text.slice(-60000) : text;
  const md = [
    `# ${NAME}: ${ok ? 'PASSED' : 'FAILED'}`,
    '',
    `- when: ${entry.at}  (${entry.sec}s)`,
    `- mode: ${mode || '(n/a)'}`,
    runUrl() ? `- run: ${runUrl()}` : '',
    ok ? '' : `- error: ${failLine}`,
    `- readiness streak: ${streak} green run(s) in a row (non-verify)`,
    Object.keys(stats).length ? `- stats: \`${JSON.stringify(stats)}\`` : '',
    att.length ? `- files here: ${att.join(', ')}` : '',
    '',
    '## Log tail',
    '```',
    tail.split('\n').slice(-120).join('\n'),
    '```',
    ''
  ].filter((x) => x !== '').join('\n');
  put('last.md', md);
  put('last.log', text.length > 200000 ? text.slice(-200000) : text);
  put('history.json', JSON.stringify(history, null, 1));

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (attempt > 0) { try { git(['fetch', '--depth=1', 'origin', BRANCH]); base = 'FETCH_HEAD'; } catch (_) {} }
      try { fs.unlinkSync(idx); } catch (_) {}
      if (base) {
        git(['read-tree', base], { env: envG });
        const old = git(['ls-tree', '-r', '--name-only', base, '--', `${NAME}/`]).split('\n').filter(Boolean);
        for (const o of old) git(['update-index', '--force-remove', o], { env: envG });
      }
      for (const [p, buf] of Object.entries(files)) {
        const sha = git(['hash-object', '-w', '--stdin'], { input: buf, env: envG }).trim();
        git(['update-index', '--add', '--cacheinfo', `100644,${sha},${p}`], { env: envG });
      }
      const tree = git(['write-tree'], { env: envG }).trim();
      const commit = git(['commit-tree', tree, '-m', `ci-report ${NAME} ${ok ? 'pass' : 'FAIL'} [skip ci]`], { env: envG }).trim();
      git(['push', 'origin', `${commit}:refs/heads/${BRANCH}`, '--force']);
      process.stdout.write(`[ci-report] published ${NAME} report to branch ${BRANCH}\n`);
      break;
    } catch (e) {
      process.stderr.write(`[ci-report] push attempt ${attempt + 1} failed: ${String(e.message).slice(0, 200)}\n`);
    }
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
}

module.exports = { install, attach, setStats, note };
