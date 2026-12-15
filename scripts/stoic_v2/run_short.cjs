#!/usr/bin/env node
'use strict';
/**
 * Stoic v2 Shorts runner. No templates, no canned fallbacks: every video is written for its own quote,
 * and if the AI cannot produce valid copy the run fails instead of posting something generic.
 *   FORMAT=card      -> 5-7 second classic quote card (public-domain art, bold white caption, original sound design)
 *   FORMAT=narrated  -> ~30-45s list Short: hook ("3 ways to ...") -> quote -> numbered steps (3,2,1 or 1,2,3, sometimes 5) -> question
 *   FORMAT=both      -> render both (used for dry-run tests)
 *   FORMAT=auto      -> narrated for the 14:xx UTC schedule, card otherwise
 * DRY_RUN=true renders but never uploads and never marks a quote as used.
 */
const fs = require('fs');
const path = require('path');
const U = require('./util.cjs');
const AI = require('./ai.cjs');
const Q = require('./quotes.cjs');
const R = require('./render.cjs');
const A = require('./audio.cjs');
const M = require('./meta.cjs');
const P = require('./publish.cjs');
const Stock = require('./stock.cjs');

const VOCAB = Stock.VOCAB;
const NUMW = ['', 'one', 'two', 'three', 'four', 'five'];
const TRANSITIONS = ['fade', 'smoothleft', 'smoothright', 'fadegrays'];

function resolveFormat() {
  let f = String(process.env.FORMAT || 'auto').toLowerCase();
  if (f === 'auto') {
    const hour = String(process.env.SCHEDULE || '').split(/\s+/)[1];
    f = hour === '14' ? 'narrated' : 'card';
  }
  return ['card', 'narrated', 'both'].includes(f) ? f : 'card';
}

const words = (s) => String(s || '').split(/\s+/).filter(Boolean).length;
const noQuotes = (s) => String(s || '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
const art = (v) => (VOCAB.includes(String(v || '').toLowerCase().trim()) ? String(v).toLowerCase().trim() : U.pick(VOCAB));

/* ------------------------------ copy planning ------------------------------ */

/** Card: only the background art has to be chosen (the quote is the content). */
async function planCard(q) {
  if (U.offline()) return { art: U.pick(VOCAB) };
  for (let attempt = 0; attempt < 3; attempt++) {
    const j = await AI.llmJson('You choose background artwork for quote videos.', `Quote: "${q.quote}" — ${q.authorName}\nPick the ONE item from this list whose classical painting or sculpture best matches the mood of the quote: ${VOCAB.join(', ')}\nJSON only: {"art": "item"}`, { maxTokens: 60 });
    if (j && VOCAB.includes(String(j.art || '').toLowerCase().trim())) return { art: String(j.art).toLowerCase().trim() };
  }
  throw new Error('Could not choose art for the quote (AI unavailable).');
}

function validatePlan(j, n) {
  if (!j || typeof j !== 'object') return 'Unusable JSON.';
  const hook = noQuotes(j.hook);
  if (!new RegExp(`^(${n}|${NUMW[n]})\\b`, 'i').test(hook)) return `The hook must start with the number ${n}.`;
  if (words(hook) < 6 || words(hook) > 18) return 'The hook must be 6-18 words.';
  if (!Array.isArray(j.steps) || j.steps.length !== n) return `Need exactly ${n} steps.`;
  for (const s of j.steps) {
    const line = noQuotes(s && s.line);
    if (words(line) < 4 || words(line) > 16) return 'Each step must be 4-16 words.';
  }
  if (words(noQuotes(j.cta)) < 4 || words(noQuotes(j.cta)) > 14) return 'The closing question must be 4-14 words.';
  if (!noQuotes(j.situation)) return 'Missing situation.';
  return '';
}

/** Narrated list Short: hook -> quote -> N numbered steps -> question. Every part is written for THIS quote. */
async function planNarrated(q) {
  const n = U.pick([3, 3, 3, 5]);
  const order = U.pick(['up', 'down']);
  if (U.offline()) {
    const steps = Array.from({ length: n }, (_, i) => ({ line: `Take one calm breath, then do the next small thing number ${i + 1}.`, art: U.pick(VOCAB) }));
    return finishPlan({ situation: 'a hard day', hook: `${n} calm ways to handle a hard day.`, steps, cta: 'Which one will you try first today?', hookArt: U.pick(VOCAB), quoteArt: U.pick(VOCAB) }, n, order);
  }
  const system = 'You write voice-over for Deadset, a calm, direct Stoic mindset Shorts channel. Plain spoken English a real person would say. No clichés, no hype, no fake facts. Never change or invent quotes.';
  const recent = M.loadTitles().titles.slice(-8).map((x) => x.t).join(' | ');
  let hint = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const user = `Verified quote: "${q.quote}" — ${q.authorName}
Make a ${n}-point list Short that applies THIS quote's idea to ONE real everyday situation (work, money, family, comparison, anxiety, procrastination, a setback).
JSON only:
{
 "situation": "<= 8 words, the real situation",
 "hook": "6-16 words, spoken, MUST start with the number ${n}, promises ${n} ways/rules/steps for that situation, grammatical, makes sense on its own",
 "steps": [ exactly ${n} objects: {"line": "<= 14 words, imperative, one concrete thing to do today that follows the quote's idea", "art": "ONE item from the ART list that matches the line"} ],
 "cta": "<= 12 words, one specific question that invites a comment",
 "hookArt": "ART item", "quoteArt": "ART item"
}
ART list: ${VOCAB.join(', ')}
Rules: the hook and every step must clearly follow from the quote; do not mention the author or repeat the quote in the steps; no quote marks; never politics, government, religion or news; do not use the words profound, insight, journey, unlock. Avoid hooks similar to: ${recent || '(none)'}
${hint}`;
    const j = await AI.llmJson(system, user, { maxTokens: 900 });
    const problem = validatePlan(j, n);
    if (problem) { hint = `Previous attempt rejected: ${problem} Fix it.`; continue; }
    const judge = await AI.llmJson('You are a strict editor.', `Quote: "${q.quote}" — ${q.authorName}\nHook: ${j.hook}\nSteps: ${j.steps.map((s, i) => `${i + 1}) ${s.line}`).join(' ')}\nQuestion: ${j.cta}\nDo the hook and each step logically follow from the quote and read as natural, sensible English advice for the situation "${j.situation}"? JSON only: {"ok": true or false, "problem": "what is wrong"}`, { maxTokens: 150 });
    if (!judge || judge.ok !== true) { hint = `Previous attempt rejected by the editor${judge && judge.problem ? ': ' + judge.problem : ''}. Write it again so every step follows from the quote.`; continue; }
    return finishPlan(j, n, order);
  }
  throw new Error('Could not write a coherent list for this quote after 3 attempts.');
}

function finishPlan(j, n, order) {
  const nums = order === 'down' ? Array.from({ length: n }, (_, i) => n - i) : Array.from({ length: n }, (_, i) => i + 1);
  return {
    n, order,
    situation: noQuotes(j.situation),
    hook: noQuotes(j.hook),
    cta: noQuotes(j.cta),
    hookArt: art(j.hookArt),
    quoteArt: art(j.quoteArt),
    steps: j.steps.map((s, i) => ({ n: nums[i], line: noQuotes(s.line).replace(/[.!]+$/, '') + '.', art: art(s.art) }))
  };
}

/* ------------------------------ images ------------------------------ */

async function image(word, tag, seed) {
  const out = path.join(U.WORK_DIR, `${tag}.jpg`);
  try {
    const a = await Stock.fetchArt({ out, orientation: 'portrait', query: word });
    return { path: a.path, source: a.source };
  } catch (e) {
    U.log(`public-domain art unavailable for "${word}" (${String(e.message).slice(0, 80)}); trying an AI image`);
  }
  try {
    const r = await AI.generateImage(`classical oil painting, ${word}, dark moody atmosphere, dramatic light`, out, 'portrait', 'stoic statue dramatic dark');
    return { path: r.path, source: r.source };
  } catch (e) {
    if (!U.offline()) throw new Error(`No image available for "${word}": ${String(e.message).slice(0, 100)}`);
    return AI.gradientImage(out.replace('.jpg', '_g.jpg'), 'portrait', seed); // offline self-test only
  }
}

/* ------------------------------ 5-7s card ------------------------------ */

const CENTERS = [0.46, 0.5, 0.54, 0.58]; // vertical centre of the quote block
// quote-card looks rotate per video so the channel does not read as one template (classic = the original look, kept most often)
const ACCENTS = ['&H42B9F5&', '&HF0D28C&', '&H4F52E0&', '&H8BCB9C&']; // gold, ice blue, red, sage (ASS BGR)
const CARD_LOOKS = ['classic', 'classic', 'hero', 'hero', 'heroLeft'];

async function makeCard(q) {
  const id = Date.now();
  const dur = U.pick([5, 5, 6, 7]);
  const centerFrac = U.pick(CENTERS);
  const plan = await planCard(q);
  const img = await image(plan.art, `card_${id}`, id);
  const look = U.pick(CARD_LOOKS);
  const accent = U.pick(ACCENTS);
  const ev = look === 'classic'
    ? R.classicEvents({ quote: q.quote, authorName: q.authorName, start: 0.1, end: dur, centerY: Math.round(1920 * centerFrac) })
    : R.heroEvents({ quote: q.quote, authorName: q.authorName, source: q.source, start: 0.1, end: dur, centerY: Math.round(1920 * centerFrac), align: look === 'heroLeft' ? 'left' : 'center', accent, reveal: Math.min(1.6, dur * 0.3) });
  const ass = path.join(U.WORK_DIR, `card_${id}.ass`);
  fs.writeFileSync(ass, R.assDoc(1080, 1920, ev));
  const preset = Math.floor(Math.random() * A.PRESETS.length);
  const bed = require('../lane_v1/beds.cjs').pick('stoic_short', dur, path.join(U.WORK_DIR, `card_${id}_music.wav`)) || A.makeBed(path.join(U.WORK_DIR, `card_${id}.wav`), dur, preset);
  const out = path.join(U.OUT_DIR, `stoic_card_${id}.mp4`);
  R.renderCard({ img: img.path, ass, bed: bed.path, out, dur, centerFrac, motion: U.pick(R.MOTIONS), grade: Math.floor(Math.random() * R.GRADES.length) });
  return { file: out, kind: 'card', plan, image: img.source, sound: bed.name, layout: `${look}@${centerFrac}`, meta: { kind: 'card', quote: q.quote, authorName: q.authorName, source: q.source, stoic: q.stoic } };
}

/* ------------------------------ narrated list short ------------------------------ */

function joinVoice(files, gap, out) {
  if (files.length === 1) return files[0];
  const fmt = (i) => `[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo${i < files.length - 1 ? `,apad=pad_dur=${gap}` : ''}[j${i}]`;
  U.ffmpeg([].concat(...files.map((f) => ['-i', f])).concat(['-filter_complex', files.map((_, i) => fmt(i)).join(';') + ';' + files.map((_, i) => `[j${i}]`).join('') + `concat=n=${files.length}:v=0:a=1[v]`, '-map', '[v]', '-c:a', 'pcm_s16le', out]));
  return out;
}

async function makeNarrated(q) {
  const id = Date.now();
  const plan = await planNarrated(q);
  const say = async (text, rate, tag) => {
    const f = path.join(U.WORK_DIR, `nar_${id}_${tag}.mp3`);
    await A.speak(text, f, { rate });
    return { file: f, d: U.duration(f) };
  };
  const vHook = await say(plan.hook, '-3%', 'hook');
  const vQuote = await say(`${q.quote} ${q.authorName}.`, '-10%', 'quote');
  const vSteps = [];
  for (let i = 0; i < plan.steps.length; i++) vSteps.push(await say(`Number ${NUMW[plan.steps[i].n]}. ${plan.steps[i].line}`, '-4%', `step${i}`));
  const vCta = await say(plan.cta, '-4%', 'cta');

  // scene lengths: hook, quote, steps (last step also carries the closing question)
  const lastGap = 0.45;
  const P = [0.25 + vHook.d + 0.35, vQuote.d + 0.5];
  vSteps.forEach((v, i) => P.push(i === vSteps.length - 1 ? v.d + lastGap + vCta.d + 0.6 : v.d + 0.5));
  const total = P.reduce((a, b) => a + b, 0);

  const lastWav = joinVoice([vSteps[vSteps.length - 1].file, vCta.file], lastGap, path.join(U.WORK_DIR, `nar_${id}_last.wav`));
  const sceneFiles = [vHook.file, vQuote.file].concat(vSteps.slice(0, -1).map((v) => v.file), [lastWav]);
  const norm = (i) => `[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const voice = path.join(U.WORK_DIR, `nar_${id}_voice.wav`);
  U.ffmpeg([].concat(...sceneFiles.map((f) => ['-i', f])).concat(['-filter_complex',
    sceneFiles.map((_, i) => `${norm(i)}${i === 0 ? ',adelay=250:all=1' : ''},apad=whole_dur=${P[i].toFixed(3)}[a${i}]`).join(';') + ';' + sceneFiles.map((_, i) => `[a${i}]`).join('') + `concat=n=${sceneFiles.length}:v=0:a=1[v]`,
    '-map', '[v]', '-c:a', 'pcm_s16le', voice]));
  const bed = require('../lane_v1/beds.cjs').pick('stoic_short', total + 0.3, path.join(U.WORK_DIR, `nar_${id}_music.wav`)) || A.makeBed(path.join(U.WORK_DIR, `nar_${id}_bed.wav`), total + 0.3, Math.floor(Math.random() * A.PRESETS.length), { impact: false });
  const mix = path.join(U.WORK_DIR, `nar_${id}_mix.wav`);
  U.ffmpeg(['-i', voice, '-i', bed.path, '-filter_complex',
    `[0:a]acompressor=threshold=-18dB:ratio=3,volume=1.15[v];[1:a]volume=${/^(gen|own):/.test(bed.name || '') ? 0.16 : 0.32}[b];[v][b]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[m]`,
    '-map', '[m]', '-c:a', 'pcm_s16le', mix]);

  const arts = [plan.hookArt, plan.quoteArt].concat(plan.steps.map((s) => s.art));
  const imgs = [];
  for (let i = 0; i < arts.length; i++) imgs.push((await image(arts[i], `nar_${id}_img${i}`, id + i)).path);

  // on-screen text: hook, quote (classic), big step number + step line, closing question
  // caption look rotates per video: case, position, highlight colour
  const cap = { upper: Math.random() < 0.5, plain: Math.random() < 0.4, y: U.pick([1180, 1300, 1450]), accent: U.pick(ACCENTS) };
  const ev = [].concat(R.captionEvents(plan.hook, 0.25, P[0] - 0.1, { upper: true, plain: true, maxWords: 4, maxChars: 18, an: 5, y: 960, fs: 84 }));
  ev.push(...R.classicEvents({ quote: q.quote, authorName: q.authorName, start: P[0], end: P[0] + P[1] + 0.1 }));
  let t = P[0] + P[1];
  plan.steps.forEach((s, i) => {
    ev.push({ t0: t, t1: t + P[2 + i] + 0.1, style: 'C', text: `{\\an8\\pos(540,300)\\fs300\\bord10\\shad4}${s.n}` });
    ev.push(...R.captionEvents(s.line, t + 1.0, t + vSteps[i].d + 0.1, { plain: cap.plain, accent: cap.accent, upper: cap.upper, maxWords: 4, maxChars: 24, y: cap.y, fs: 68 }));
    if (i === plan.steps.length - 1) ev.push(...R.captionEvents(plan.cta, t + vSteps[i].d + lastGap, t + vSteps[i].d + lastGap + vCta.d + 0.1, { plain: cap.plain, accent: cap.accent, upper: cap.upper, maxWords: 4, maxChars: 24, y: cap.y, fs: 68 }));
    t += P[2 + i];
  });
  const ass = path.join(U.WORK_DIR, `nar_${id}.ass`);
  fs.writeFileSync(ass, R.assDoc(1080, 1920, ev));
  const out = path.join(U.OUT_DIR, `stoic_narrated_${id}.mp4`);
  const g = Math.floor(Math.random() * R.GRADES.length);
  R.renderNarrated({ imgs, segs: P, ass, audio: mix, out, motions: U.shuffle(R.MOTIONS), grades: [g], transitions: imgs.slice(1).map(() => U.pick(TRANSITIONS)) });
  return {
    file: out, kind: 'narrated', plan, sound: bed.name, image: `${imgs.length} art images`,
    meta: { kind: 'narrated', quote: q.quote, authorName: q.authorName, source: q.source, hook: plan.hook, situation: plan.situation, steps: plan.steps.map((s) => ({ n: s.n, line: s.line })), stoic: q.stoic }
  };
}

/* ------------------------------ main ------------------------------ */

async function produce(kind) {
  U.ensureDir(U.WORK_DIR);
  U.ensureDir(U.OUT_DIR);
  let built;
  let q;
  const tries = kind === 'narrated' ? 3 : 1;
  let lastErr;
  for (let i = 0; i < tries && !built; i++) {
    q = await Q.pickQuote(kind === 'narrated' ? { minLen: 60, maxLen: 150 } : { minLen: 35, maxLen: 118 });
    U.log(`${kind}: "${q.quote}" — ${q.authorName}${q.source ? ' (' + q.source + ')' : ''}`);
    try {
      built = kind === 'narrated' ? await makeNarrated(q) : await makeCard(q);
    } catch (e) {
      lastErr = e;
      U.log(`${kind} attempt ${i + 1} failed: ${String(e.message).slice(0, 160)}`);
    }
  }
  if (!built) throw lastErr || new Error(`${kind} could not be produced`);
  const meta = await M.generateMeta(built.meta);
  built.title = meta.title;
  built.description = meta.description;
  built.tags = meta.tags;
  return { q, built };
}

async function main() {
  const dry = process.env.DRY_RUN === 'true';
  const fmt = resolveFormat();
  const kinds = fmt === 'both' ? ['card', 'narrated'] : [fmt];
  U.log(`format=${fmt} dry_run=${dry}`);
  const summary = [];
  let failed = false;
  for (const kind of kinds) {
    try {
      const { q, built } = await produce(kind);
      const rec = { kind: built.kind, file: built.file, title: built.title, description: built.description, tags: built.tags, quote: q.quote, author: q.authorName, source: q.source, image: built.image, sound: built.sound, layout: built.layout, plan: built.plan, dry };
      if (dry || !P.haveCreds()) {
        U.log(dry ? 'DRY RUN: not uploading' : 'No YouTube credentials in env: not uploading');
        rec.uploaded = false;
        if (!dry) failed = true;
      } else {
        const up = await P.uploadVideo({ file: built.file, title: built.title, description: built.description, tags: built.tags, kind: 'short', text: String(q.quote || '') + ' ' + String(q.authorName || '') });
        rec.uploaded = true;
        rec.videoId = up.id;
        Q.markUsed({ quote: q.quote, authorName: q.authorName });
        M.recordTitle(built.title, built.kind);
      }
      summary.push(rec);
    } catch (e) {
      failed = true;
      console.error('[stoic-v2] FAILED:', e.message);
      summary.push({ kind, error: e.message });
    }
  }
  U.ensureDir(U.OUT_DIR);
  U.writeJson(path.join(U.OUT_DIR, 'stoic_v2_last.json'), summary);
  if (process.env.GITHUB_STEP_SUMMARY) {
    const md = summary.map((s) => (s.error ? `- ❌ ${s.kind}: ${s.error}` : `- ✅ **${s.kind}** — ${s.title}\n  - “${s.quote}” — ${s.author}\n  - image: ${s.image || 'n/a'} · sound: ${s.sound} · ${s.uploaded ? 'uploaded https://youtu.be/' + s.videoId : 'not uploaded'}`)).join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Stoic v2 Shorts\n${md}\n`);
  }
  if (failed) process.exit(1);
}

module.exports = { produce, makeCard, makeNarrated };
if (require.main === module) main();