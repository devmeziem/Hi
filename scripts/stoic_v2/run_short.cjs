#!/usr/bin/env node
'use strict';
/**
 * Stoic v2 Shorts runner.
 *   FORMAT=card      -> 5-second modern quote card (AI image, kinetic text, original sound design)
 *   FORMAT=narrated  -> ~25s: hook -> sourced quote -> "your move" take, with voice-over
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

const IMAGE_BANK = [
  'a lone figure in a long dark coat walking toward misty mountains at dawn, seen from behind',
  'a weathered marble statue of a Roman philosopher lit from the side, dark stone background',
  'ancient stone columns under a stormy sky at dusk, ruins and drifting mist',
  'a single candle and an old open book on a dark wooden desk, thin smoke curling upward',
  'a warrior silhouette standing on a cliff above a stormy sea at sunset',
  'an empty desert highway at blue hour with one distant light',
  'rain on a window with blurred city lights at night, moody and quiet',
  'a lighthouse beam cutting through storm clouds over rough waves',
  'a dense foggy forest with one shaft of golden light between the trees',
  'a snow ridge at sunrise with a tiny climber silhouette',
  'an ancient Greek temple on a hill under dramatic clouds at golden hour',
  'a taped fist in a dark gym, strong rim light, chalk dust in the air',
  'a chess king standing among fallen pieces, shallow depth of field, dark',
  'a stone staircase rising into bright light, cinematic and quiet',
  'an hourglass with falling sand, macro, dramatic light, dark background'
];
const HOOKS = [
  'Read this before you react again.',
  'You are tired because you carry what is not yours.',
  'Stop waiting to feel ready.',
  'Nobody is coming to fix this for you.',
  'The thing you dread is the thing you need.',
  'Your mind is louder than the problem.',
  'Calm is a skill, not a mood.',
  'You cannot control it, so why fight it?'
];
const TAKES = [
  'Today, name one thing you control and give it your next hour.',
  'Before you reply to anything tonight, take ten slow breaths. Then answer once.',
  'Pick the hardest task on your list and start it for just ten minutes.',
  'Write down what is bothering you, then circle the part you can actually change.',
  'When irritation shows up today, ask what you control here. Act only on that.'
];

function resolveFormat() {
  let f = String(process.env.FORMAT || 'auto').toLowerCase();
  if (f === 'auto') {
    const hour = String(process.env.SCHEDULE || '').split(/\s+/)[1];
    f = hour === '14' ? 'narrated' : 'card';
  }
  return ['card', 'narrated', 'both'].includes(f) ? f : 'card';
}

async function planCopy(q, kind) {
  const fallback = {
    hook: U.pick(HOOKS),
    take: U.pick(TAKES),
    emphasis: [],
    imagePrompts: U.shuffle(IMAGE_BANK).slice(0, 3),
    theme: ''
  };
  const recent = M.loadTitles().titles.slice(-8).map((x) => x.t).join(' | ');
  const system = 'You write voice-over copy for Deadset, a calm, direct Stoic and mindset Shorts channel. No clichés ("in today\'s fast-paced world"), no hype, no fake facts. Never change or invent quotes.';
  const user = `Verified quote: "${q.quote}" — ${q.authorName}${q.source ? ' (' + q.source + ')' : ''}
Return JSON only:
{
 "hook": "<= 11 words, a pattern-interrupt about a real everyday situation (work, money, family pressure, procrastination, anxiety, comparison) where THIS quote's idea applies; it must be about the same idea as the quote; never politics, government, religion or news; no quote marks",
 "take": "<= 36 words, two short sentences: first reframes the quote in the viewer's real situation, second is one concrete action to do today; second person, plain words",
 "emphasis": ["1-3 words that appear in the quote and deserve highlighting"],
 "imagePrompts": ["3 vivid, different scene descriptions (<= 26 words each) that match the hook, the quote and the take; photographic, cinematic, well lit and bright enough to read on a phone; no text, no logos, no real people, no faces in close-up"],
 "theme": "1-2 words"
}
Avoid hooks similar to: ${recent || '(none)'}`;
  const j = await AI.llmJson(system, user, { maxTokens: 700 });
  if (!j) return fallback;
  const cut = (s, n) => String(s || '').replace(/["“”]/g, '').split(/\s+/).slice(0, n).join(' ').trim();
  const prompts = (Array.isArray(j.imagePrompts) ? j.imagePrompts : []).map((s) => String(s).slice(0, 220)).filter((s) => s.length > 15);
  while (prompts.length < 3) prompts.push(U.pick(IMAGE_BANK));
  return {
    hook: cut(j.hook, 12) || fallback.hook,
    take: cut(j.take, 40) || fallback.take,
    emphasis: Array.isArray(j.emphasis) ? j.emphasis.map(String).slice(0, 3) : [],
    imagePrompts: prompts.slice(0, 3),
    theme: String(j.theme || '').slice(0, 30)
  };
}

async function image(prompt, tag, seed) {
  const out = path.join(U.WORK_DIR, `${tag}.jpg`);
  try {
    const r = await AI.generateImage(prompt, out, 'portrait', 'stoic statue dramatic dark');
    return { path: r.path, source: r.source };
  } catch (e) {
    U.log(`image fell back to gradient (${String(e.message).slice(0, 100)})`);
    return AI.gradientImage(out.replace('.jpg', '_g.jpg'), 'portrait', seed);
  }
}

/* ------------------------------ 5s card ------------------------------ */

const LAYOUTS = [
  { centerY: 0.47, align: 'center' },
  { centerY: 0.62, align: 'center' },
  { centerY: 0.36, align: 'center' },
  { centerY: 0.5, align: 'left' },
  { centerY: 0.62, align: 'left' }
];
const ACCENTS = ['&H42B9F5&', '&HFFD38F&', '&H4F8AFF&', '&HC1F57D&']; // gold, ice, ember, mint (BGR)

async function makeCard(q) {
  const id = Date.now();
  const dur = U.pick([5, 5, 6, 7]);
  const layout = U.pick(LAYOUTS);
  const accent = U.pick(ACCENTS);
  const plan = await planCopy(q, 'card');
  const img = await image(plan.imagePrompts[0], `card_${id}`, id);
  const ev = R.heroEvents({ quote: q.quote, authorName: q.authorName, source: q.source, cred: q.cred, emphasis: plan.emphasis, start: 0.2, end: dur, reveal: 0.42 * Math.ceil(q.quote.length / 24), centerY: Math.round(1920 * layout.centerY), align: layout.align, accent });
  const ass = path.join(U.WORK_DIR, `card_${id}.ass`);
  fs.writeFileSync(ass, R.assDoc(1080, 1920, ev));
  const preset = Math.floor(Math.random() * A.PRESETS.length);
  const bed = A.makeBed(path.join(U.WORK_DIR, `card_${id}.wav`), dur, preset);
  const out = path.join(U.OUT_DIR, `stoic_card_${id}.mp4`);
  R.renderCard({ img: img.path, ass, bed: bed.path, out, dur, centerFrac: layout.centerY, motion: U.pick(R.MOTIONS), grade: Math.floor(Math.random() * R.GRADES.length) });
  return { file: out, kind: 'card', plan, image: img.source, sound: bed.name, layout: `${layout.align}@${layout.centerY}`, meta: { kind: 'card', quote: q.quote, authorName: q.authorName, source: q.source, stoic: q.stoic } };
}

/* ------------------------------ narrated short ------------------------------ */

async function makeNarrated(q) {
  const id = Date.now();
  const plan = await planCopy(q, 'narrated');
  const texts = [plan.hook, `${q.quote} ${q.authorName}.`, plan.take];
  const rates = ['-3%', '-10%', '-6%'];
  const segs = [];
  for (let i = 0; i < 3; i++) {
    const f = path.join(U.WORK_DIR, `nar_${id}_${i}.mp3`);
    await A.speak(texts[i], f, { rate: rates[i] });
    segs.push({ file: f, d: U.duration(f) });
  }
  const P0 = 0.25 + segs[0].d + 0.35;
  const P1 = segs[1].d + 0.45;
  const P2 = segs[2].d + 0.6;
  const total = P0 + P1 + P2;

  // voice track with exact scene lengths
  const norm = (i) => `[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo`;
  const voice = path.join(U.WORK_DIR, `nar_${id}_voice.wav`);
  U.ffmpeg(['-i', segs[0].file, '-i', segs[1].file, '-i', segs[2].file, '-filter_complex',
    `${norm(0)},adelay=250:all=1,apad=whole_dur=${P0.toFixed(3)}[a0];${norm(1)},apad=whole_dur=${P1.toFixed(3)}[a1];${norm(2)},apad=whole_dur=${P2.toFixed(3)}[a2];[a0][a1][a2]concat=n=3:v=0:a=1[v]`,
    '-map', '[v]', '-c:a', 'pcm_s16le', voice]);
  const bed = A.makeBed(path.join(U.WORK_DIR, `nar_${id}_bed.wav`), total + 0.3, Math.floor(Math.random() * A.PRESETS.length), { impact: false });
  const mix = path.join(U.WORK_DIR, `nar_${id}_mix.wav`);
  U.ffmpeg(['-i', voice, '-i', bed.path, '-filter_complex',
    '[0:a]acompressor=threshold=-18dB:ratio=3,volume=1.15[v];[1:a]volume=0.32[b];[v][b]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[m]',
    '-map', '[m]', '-c:a', 'pcm_s16le', mix]);

  const imgs = [];
  for (let i = 0; i < 3; i++) imgs.push((await image(plan.imagePrompts[i], `nar_${id}_img${i}`, id + i)).path);

  const ev = []
    .concat(R.captionEvents(plan.hook, 0.25, P0 - 0.1, { upper: true, maxWords: 3, maxChars: 16, an: 5, y: 960, fs: 84 }))
    .concat(R.heroEvents({ quote: q.quote, authorName: q.authorName, source: q.source, cred: q.cred, emphasis: plan.emphasis, start: P0, end: P0 + P1 + 0.1, reveal: segs[1].d * 0.6, authorAt: P0 + segs[1].d * 0.8, accent: ACCENTS[id % ACCENTS.length] }))
    .concat(R.captionEvents(plan.take, P0 + P1 + 0.1, P0 + P1 + segs[2].d + 0.1, { maxWords: 4, maxChars: 26, y: 1330, fs: 66, accent: ACCENTS[id % ACCENTS.length] }));
  const ass = path.join(U.WORK_DIR, `nar_${id}.ass`);
  fs.writeFileSync(ass, R.assDoc(1080, 1920, ev));
  const out = path.join(U.OUT_DIR, `stoic_narrated_${id}.mp4`);
  const g = Math.floor(Math.random() * R.GRADES.length);
  R.renderNarrated({ imgs, segs: [P0, P1, P2], ass, audio: mix, out, motions: U.shuffle(R.MOTIONS).slice(0, 3), grades: [g, g, g] });
  return { file: out, kind: 'narrated', plan, sound: bed.name, meta: { kind: 'narrated', quote: q.quote, authorName: q.authorName, source: q.source, hook: plan.hook, take: plan.take, stoic: q.stoic } };
}

/* ------------------------------ main ------------------------------ */

async function produce(kind) {
  U.ensureDir(U.WORK_DIR);
  U.ensureDir(U.OUT_DIR);
  const q = await Q.pickQuote(kind === 'narrated' ? { minLen: 70, maxLen: 190 } : { minLen: 35, maxLen: 118 });
  U.log(`${kind}: "${q.quote}" — ${q.authorName}${q.source ? ' (' + q.source + ')' : ''}`);
  let built;
  if (kind === 'narrated') {
    try {
      built = await makeNarrated(q);
    } catch (e) {
      U.log(`narrated failed (${String(e.message).slice(0, 160)}); posting a card instead so the slot is not empty`);
      built = await makeCard(q);
    }
  } else built = await makeCard(q);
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
      const rec = { kind: built.kind, file: built.file, title: built.title, description: built.description, tags: built.tags, quote: q.quote, author: q.authorName, source: q.source, image: built.image, sound: built.sound, layout: built.layout, dry };
      if (dry || !P.haveCreds()) {
        U.log(dry ? 'DRY RUN: not uploading' : 'No YouTube credentials in env: not uploading');
        rec.uploaded = false;
        if (!dry) failed = true;
      } else {
        const up = await P.uploadVideo({ file: built.file, title: built.title, description: built.description, tags: built.tags });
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
    const md = summary.map((s) => (s.error ? `- ❌ ${s.kind}: ${s.error}` : `- ✅ **${s.kind}** — ${s.title}\n  - “${s.quote}” — ${s.author}${s.source ? ' (' + s.source + ')' : ''}\n  - image: ${s.image || 'n/a'} · sound: ${s.sound} · ${s.uploaded ? 'uploaded https://youtu.be/' + s.videoId : 'not uploaded'}`)).join('\n');
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Stoic v2 Shorts\n${md}\n`);
  }
  if (failed) process.exit(1);
}

module.exports = { produce, makeCard, makeNarrated };
if (require.main === module) main();
