#!/usr/bin/env node
'use strict';
/**
 * Weekly long-form (about 6-8 minutes, 1920x1080) for the Stoic channel.
 *  1. picks an unused Stoic practice/topic
 *  2. pulls VERIFIED quotes for it from Wikiquote (the AI may only quote these, verbatim)
 *  3. AI writes an outline, then each section's voice-over
 *  4. Edge TTS narrates; two AI images per section; animated captions; chapter cards; ambient bed
 *  5. Cloudflare AI makes the thumbnail (image + big hook text)
 *  6. AI-written title/description (with chapters), upload, set thumbnail
 * DRY_RUN=true renders everything but uploads nothing and marks nothing as used.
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

const TOPICS_PATH = path.join(U.DATA_DIR, 'stoic_weekly_topics.json');
const CORE = Q.CORE_PAGES;
const TOPICS = [
  { id: 'control', title: 'The one question that ends most of your stress', kw: ['control', 'power', 'depends'], thumb: 'CONTROL THIS' },
  { id: 'premeditatio', title: 'Premeditatio malorum: expect the worst, fear it less', kw: ['misfortune', 'prepare', 'expect'], thumb: 'EXPECT THE WORST' },
  { id: 'memento', title: 'Memento mori: how remembering death fixes your priorities', kw: ['death', 'life', 'time'], thumb: 'YOU WILL DIE' },
  { id: 'amorfati', title: 'Amor fati: love what happens to you', kw: ['fate', 'nature', 'accept'], thumb: 'LOVE YOUR FATE' },
  { id: 'above', title: 'The view from above: shrink any problem in 60 seconds', kw: ['earth', 'universe', 'small'], thumb: 'ZOOM OUT' },
  { id: 'review', title: 'The evening review: the 5-minute habit of Seneca', kw: ['day', 'night', 'examine'], thumb: 'REVIEW YOUR DAY' },
  { id: 'anger', title: 'How the Stoics beat anger', kw: ['anger', 'wrath', 'rage'], thumb: 'BEAT ANGER' },
  { id: 'people', title: 'Dealing with difficult people without losing your peace', kw: ['men', 'people', 'injury'], thumb: 'STAY UNBOTHERED' },
  { id: 'obstacle', title: 'The obstacle is the way: turning setbacks into fuel', kw: ['obstacle', 'impediment', 'action'], thumb: 'USE THE OBSTACLE' },
  { id: 'discomfort', title: 'Voluntary discomfort: the Stoic way to build real discipline', kw: ['hardship', 'poverty', 'hard'], thumb: 'CHOOSE HARD' },
  { id: 'impressions', title: 'Stop believing every thought: the Stoic trick for your mind', kw: ['opinion', 'judgment', 'impression'], thumb: 'DOUBT YOUR MIND' },
  { id: 'opinions', title: 'Why other people\'s opinions have no power over you', kw: ['opinion', 'praise', 'blame'], thumb: 'NEVER CARE' },
  { id: 'future', title: 'How to stop fearing the future', kw: ['fear', 'future', 'imagination'], thumb: 'STOP FEARING' },
  { id: 'time', title: 'Life is not short: how you waste it', kw: ['time', 'life', 'short'], thumb: 'STOP WASTING' },
  { id: 'grief', title: 'Loss and grief: what Stoicism can and cannot do', kw: ['loss', 'grief', 'tears'], thumb: 'WHEN YOU LOSE' },
  { id: 'morning', title: 'The Stoic morning routine of Marcus Aurelius', kw: ['morning', 'rise', 'dawn'], thumb: 'WAKE UP RIGHT' },
  { id: 'discipline', title: 'Discipline over motivation: the Stoic method', kw: ['habit', 'practice', 'discipline'], thumb: 'NO MOTIVATION' },
  { id: 'envy', title: 'Comparison and envy: the Stoic cure', kw: ['envy', 'compare', 'enough'], thumb: 'STOP COMPARING' },
  { id: 'enough', title: 'How much is enough? Stoic wealth without chasing more', kw: ['wealth', 'rich', 'enough'], thumb: 'WANT LESS' },
  { id: 'courage', title: 'Courage under pressure: how Stoics stayed calm', kw: ['courage', 'brave', 'fear'], thumb: 'BE FEARLESS' },
  { id: 'selftalk', title: 'Change how you talk to yourself: Epictetus on inner dialogue', kw: ['yourself', 'say', 'mind'], thumb: 'TALK TO YOURSELF' },
  { id: 'setbacks', title: 'Failure and setbacks: what the Stoics did next', kw: ['fail', 'adversity', 'misfortune'], thumb: 'FAIL FORWARD' },
  { id: 'present', title: 'Live in the present: the Stoic answer to overthinking', kw: ['present', 'now', 'moment'], thumb: 'ONLY NOW' },
  { id: 'simplicity', title: 'Stoic simplicity: owning less, needing less', kw: ['simple', 'need', 'luxury'], thumb: 'NEED LESS' },
  { id: 'ego', title: 'Ego and humility: the Stoic view of pride', kw: ['pride', 'arrogance', 'humble'], thumb: 'KILL YOUR EGO' }
];

function pickTopic() {
  const st = U.readJson(TOPICS_PATH, { used: [] });
  let fresh = TOPICS.filter((t) => !(st.used || []).includes(t.id));
  if (!fresh.length) fresh = TOPICS;
  const forced = process.env.TOPIC_ID && TOPICS.find((t) => t.id === process.env.TOPIC_ID);
  return forced || U.pick(fresh);
}
function markTopic(id) {
  const st = U.readJson(TOPICS_PATH, { used: [] });
  st.used = (st.used || []).filter((x) => x !== id).concat(id);
  if (st.used.length >= TOPICS.length) st.used = [id];
  U.writeJson(TOPICS_PATH, st);
}

const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const wordCount = (s) => String(s).split(/\s+/).filter(Boolean).length;

/** Remove quote marks around anything the AI "quoted" that is not one of the verified quotes. */
function stripUnverifiedQuotes(text, anchors) {
  return text.replace(/["“]([^"”]{18,})["”]/g, (m, inner) => (anchors.some((a) => U.jaccard(a.quote, inner) >= 0.6) ? m : inner));
}

function cannedScript(topic) {
  const body = (n) => `This is test narration number ${n} for the offline self test. ` + 'Keep calm and decide what is yours to control. '.repeat(3);
  return {
    hookLine: 'You are not stressed by events. You are stressed by what you tell yourself about them.',
    scenes: [1, 2, 3, 4, 5, 6].map((n) => ({ heading: `Part ${n}`, beats: '', imagePrompts: ['a lone figure on a misty ridge at dawn', 'a stone staircase rising into light'], narration: body(n) })),
    outro: 'Try one thing today, then come back tomorrow.',
    thumbnail: { text: topic.thumb, prompt: 'a lone silhouette facing a storm at sunset, dramatic light' },
    summary: 'Offline test video.'
  };
}

async function writeScript(topic, anchors) {
  if (U.offline()) return cannedScript(topic);
  const qlist = anchors.length ? anchors.map((a, i) => `${i + 1}. "${a.quote}" — ${a.authorName}${a.source ? ' (' + a.source + ')' : ''}`).join('\n') : '(none available: do not quote anyone, paraphrase the idea without naming a quote)';
  const system = 'You are the writer for Deadset, a calm, direct Stoic mindset channel for ambitious young adults. Write like a sharp friend, not a lecturer: short spoken sentences, concrete examples, no clichés, no hype. Never invent quotes, studies or statistics.';
  const outline = await AI.llmJson(system, `Plan a 7-minute YouTube video: "${topic.title}".
Verified quotes you may use (verbatim only, name the author and source when quoting):
${qlist}
Return JSON only:
{
 "hookLine": "first spoken line, <= 18 words, a pattern-interrupt about a specific real situation, no quote marks",
 "scenes": [ exactly 6 objects: {"heading": "<= 5 words, title case", "beats": "what this section must cover, 2 sentences", "points": ["3 short points ONLY this section makes; no other section may make them"], "imagePrompts": ["2 different cinematic scene descriptions, <= 24 words each, dark moody photography, no text, no logos, no real people"]} ],
 "outro": "<= 45 words: restate the one action to try today and invite viewers to subscribe in a natural way",
 "thumbnail": {"text": "2-4 words ALL CAPS, punchy, no punctuation", "prompt": "<= 30 words: dramatic cinematic composition, strong subject on the right third, dark background, golden accent light, no text"},
 "summary": "2 sentences describing the video"
}
EVERY section must teach something new: no two sections may repeat an idea, example, story or quote. Give each section its own 3 distinct points.
Section order: 1 the problem as the viewer feels it, 2 the Stoic idea (use a verified quote), 3 why it works (plain-language psychology, no fake studies), 4 the practice step by step, 5 common mistakes, 6 a 7-day challenge.`, { maxTokens: 1800 });
  if (!outline || !Array.isArray(outline.scenes) || outline.scenes.length < 5) throw new Error('The AI did not return a usable outline (no working LLM provider?).');
  outline.scenes = outline.scenes.slice(0, 6);
  let prev = '';
  const said = []; // gist of every earlier section, so later ones never repeat it
  const usedSent = [];
  for (let i = 0; i < outline.scenes.length; i++) {
    const s = outline.scenes[i];
    let text = '';
    for (let attempt = 0; attempt < 2 && wordCount(text) < 110; attempt++) {
      text = (await AI.llmText(system, `Write the spoken voice-over for section ${i + 1} of 6, "${s.heading}", about 165 words.
Cover: ${s.beats}${Array.isArray(s.points) && s.points.length ? '\nThis section makes ONLY these points: ' + s.points.map((x) => String(x).slice(0, 90)).join(' | ') : ''}
Already said earlier in this video (NEVER repeat, rephrase or give another example of these): ${said.slice(-14).join(' | ') || '(nothing yet)'}.
Rules: second person, short sentences, plain spoken English. No headings, bullets, stage directions or emojis. Do not say "section" or "chapter". Do not invent facts, studies or statistics.
Quotes: you may quote ONLY these verified lines, verbatim, naming author and source. Put nothing else in quotation marks.
${qlist}
${i === 0 ? `Begin with exactly this line: ${outline.hookLine}` : `The previous section ended with: "${prev.slice(-140)}". Continue naturally; do not repeat the hook.`}
Return only the narration text.`, { maxTokens: 700 })) || '';
      text = text.replace(/^["“]|["”]$/g, '').replace(/\*\*|__|#+ /g, '').trim();
    }
    if (wordCount(text) < 90) throw new Error(`Section ${i + 1} came back too short (${wordCount(text)} words).`);
    text = stripUnverifiedQuotes(text, anchors);
    // drop sentences that are near-copies of earlier ones (no AI call); keep the original if that would leave too little
    const sents = text.split(/(?<=[.!?])\s+/);
    const kept = sents.filter((x) => wordCount(x) < 6 || !usedSent.some((u) => U.jaccard(u, x) > 0.5));
    if (wordCount(kept.join(' ')) >= 90) text = kept.join(' ');
    sents.forEach((x) => usedSent.push(x));
    s.narration = text;
    said.push(`${s.heading}: ${(Array.isArray(s.points) && s.points.length ? s.points.map((x) => String(x).slice(0, 60)).join('; ') : String(s.beats || '').slice(0, 100))}`);
    prev = s.narration;
  }
  const last = outline.scenes[outline.scenes.length - 1];
  last.narration = `${last.narration} ${String(outline.outro || '').replace(/["“”]/g, '')}`.trim();
  return outline;
}

async function sceneImage(prompt, tag, seed) {
  const out = path.join(U.WORK_DIR, `${tag}.jpg`);
  try {
    return (await Stock.fetchArt({ out, orientation: 'landscape' })).path;
  } catch (e) {
    U.log(`art for ${tag} unavailable (${String(e.message).slice(0, 70)}); using AI image`);
  }
  try {
    return (await AI.generateImage(prompt, out, 'landscape', 'stoic statue dramatic dark')).path;
  } catch (e) {
    U.log(`image ${tag} fell back to gradient (${String(e.message).slice(0, 90)})`);
    return AI.gradientImage(out.replace('.jpg', '_g.jpg'), 'landscape', seed).path;
  }
}

async function main() {
  const dry = process.env.DRY_RUN === 'true';
  U.ensureDir(U.WORK_DIR);
  U.ensureDir(U.OUT_DIR);
  const id = Date.now();
  const topic = pickTopic();
  U.log(`topic: ${topic.title} (dry_run=${dry})`);

  const anchors = (await Q.quotesForTopic(CORE, topic.kw, 6)).slice(0, 6);
  U.log(`${anchors.length} verified quotes available for the script`);
  const script = await writeScript(topic, anchors);
  const scenes = script.scenes;
  const total = scenes.length;

  // 1. voice-over per scene
  const vo = [];
  for (let i = 0; i < total; i++) {
    const wav = path.join(U.WORK_DIR, `wk_${id}_s${i}.wav`);
    await A.speakLong(scenes[i].narration, wav, U.WORK_DIR, `wk_${id}_s${i}`);
    vo.push({ wav, d: U.duration(wav) });
    U.log(`voice ${i + 1}/${total}: ${vo[i].d.toFixed(1)}s`);
  }
  const D = vo.map((v, i) => v.d + (i === 0 ? 0.5 : 0) + 0.7 + (i === total - 1 ? 1.0 : 0));
  const starts = [];
  D.reduce((t, d) => (starts.push(t), t + d), 0);
  const length = D.reduce((a, b) => a + b, 0);

  const inputs = [];
  vo.forEach((v) => inputs.push('-i', v.wav));
  const fc = vo.map((_, i) => `[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo${i === 0 ? ',adelay=500:all=1' : ''},apad=whole_dur=${D[i].toFixed(3)}[a${i}]`).join(';') + ';' + vo.map((_, i) => `[a${i}]`).join('') + `concat=n=${total}:v=0:a=1[v]`;
  const voice = path.join(U.WORK_DIR, `wk_${id}_voice.wav`);
  U.ffmpeg(inputs.concat(['-filter_complex', fc, '-map', '[v]', '-c:a', 'pcm_s16le', voice]));

  const bed = require('../lane_v1/beds.cjs').pick('stoic_long', length + 1, path.join(U.WORK_DIR, `wk_${id}_music.wav`)) || A.makeLongBed(path.join(U.WORK_DIR, `wk_${id}_bed.wav`), length + 1, Math.floor(Math.random() * A.PRESETS.length));
  const mix = path.join(U.WORK_DIR, `wk_${id}_mix.wav`);
  U.ffmpeg(['-i', voice, '-i', bed.path, '-filter_complex',
    `[0:a]acompressor=threshold=-18dB:ratio=3,volume=1.1[v];[1:a]volume=${/^(gen|own):/.test(bed.name || '') ? 0.09 : 0.15}[b];[v][b]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95,loudnorm=I=-16:TP=-1.5:LRA=9,aresample=44100[m]`,
    '-map', '[m]', '-c:a', 'pcm_s16le', mix]);

  // 2. captions + chapter cards (absolute times)
  const events = [];
  scenes.forEach((s, i) => {
    const t0 = starts[i] + (i === 0 ? 0.5 : 0);
    events.push({ t0: starts[i] + 0.3, t1: starts[i] + 3.4, style: 'A', text: `{\\an8\\pos(960,86)\\fs34\\c&H42B9F5&}${String(i + 1).padStart(2, '0')}  ·  ${String(s.heading).toUpperCase().replace(/[{}\\]/g, '')}` });
    R.captionEvents(s.narration, t0, t0 + vo[i].d, { maxWords: 7, an: 2, x: 960, y: 985, fs: 46, maxW: 1700 }).forEach((e) => events.push(e));
  });

  // 3. clips: two images per scene, Ken Burns, captions burned per clip
  const clips = [];
  let motionN = Math.floor(Math.random() * 4);
  for (let i = 0; i < total; i++) {
    const prompts = (scenes[i].imagePrompts || []).concat(scenes[i].imagePrompts || []).slice(0, 2);
    while (prompts.length < 2) prompts.push('a lone figure walking toward distant mountains at dawn, mist');
    const split = Math.round(D[i] * 0.55 * 100) / 100;
    const parts = [[starts[i], split], [starts[i] + split, D[i] - split]];
    for (let j = 0; j < 2; j++) {
      const img = await sceneImage(prompts[j], `wk_${id}_s${i}_${j}`, i * 2 + j);
      const ass = path.join(U.WORK_DIR, `wk_${id}_s${i}_${j}.ass`);
      fs.writeFileSync(ass, R.assDoc(1920, 1080, events, parts[j][0], parts[j][1]));
      const out = path.join(U.WORK_DIR, `wk_${id}_clip_${i}_${j}.mp4`);
      R.renderLongClip({ img, ass, out, dur: Math.round(parts[j][1] * 100) / 100, motion: R.MOTIONS[motionN++ % 4], grade: (i + j) % R.GRADES.length });
      clips.push(out);
    }
    U.log(`rendered scene ${i + 1}/${total}`);
  }
  const silent = R.concatClips(clips, path.join(U.WORK_DIR, `wk_${id}_video.mp4`));
  const finalFile = path.join(U.OUT_DIR, `stoic_weekly_${id}.mp4`);
  R.muxLong(silent, mix, finalFile);
  U.log(`final video ${U.duration(finalFile).toFixed(0)}s`);

  // 4. thumbnail
  const th = (script.thumbnail && script.thumbnail.text) ? script.thumbnail : { text: topic.thumb, prompt: 'a lone silhouette facing a storm at sunset, dramatic light' };
  const thumb = await R.makeThumbnail({ prompt: th.prompt || 'a lone silhouette facing a storm at sunset', text: th.text || topic.thumb, out: path.join(U.OUT_DIR, `stoic_weekly_${id}_thumb.jpg`) });
  U.log(`thumbnail via ${thumb.source}`);

  // 5. metadata
  const chapters = 'Chapters\n' + scenes.map((s, i) => `${mmss(starts[i])} ${s.heading}`).join('\n');
  const used = anchors.filter((a) => scenes.some((s) => U.jaccard(a.quote, s.narration) > 0.12 && s.narration.includes(a.quote.slice(0, 25))));
  const summary = `${script.summary || ''} Quotes used (verbatim): ${used.map((a) => `“${a.quote}” — ${a.authorName}${a.source ? ' (' + a.source + ')' : ''}`).join('; ') || 'none'}`;
  const meta = await M.generateMeta({ kind: 'long', topic: topic.title, summary, chapters, quote: used[0] && used[0].quote, authorName: used[0] && used[0].authorName, source: used[0] && used[0].source, stoic: true });

  const rec = { kind: 'weekly', topic: topic.title, file: finalFile, thumbnail: thumb.path, thumbSource: thumb.source, seconds: Math.round(length), title: meta.title, description: meta.description, tags: meta.tags, uploaded: false };
  let failed = false;
  if (dry) U.log('DRY RUN: not uploading');
  else if (!P.haveCreds()) { U.log('No YouTube credentials in env: not uploading'); failed = true; }
  else {
    const up = await P.uploadVideo({ file: finalFile, title: meta.title, description: meta.description, tags: meta.tags, kind: 'long', text: String(meta.description || '').slice(0, 300) });
    rec.uploaded = true;
    rec.videoId = up.id;
    rec.thumbnailSet = await P.setThumbnail(up.token, up.id, thumb.path);
    used.forEach((a) => Q.markUsed({ quote: a.quote, authorName: a.authorName }));
    markTopic(topic.id);
    M.recordTitle(meta.title, 'long');
  }
  U.writeJson(path.join(U.OUT_DIR, 'stoic_v2_weekly_last.json'), rec);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Stoic v2 weekly long-form\n- **${rec.title}** (${rec.seconds}s)\n- topic: ${rec.topic}\n- thumbnail via ${rec.thumbSource}\n- ${rec.uploaded ? 'uploaded https://youtu.be/' + rec.videoId + (rec.thumbnailSet ? ' (thumbnail set)' : ' (thumbnail NOT set)') : 'not uploaded'}\n`);
  }
  if (failed) process.exit(1);
}

module.exports = { TOPICS };
if (require.main === module) main().catch((e) => { console.error('[stoic-v2] FAILED:', e.message); process.exit(1); });
