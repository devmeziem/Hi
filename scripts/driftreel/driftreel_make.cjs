'use strict';
/**
 * Driftreel video maker (vertical 1080x1920, about 45 s, pure black and white).
 *   story (own AI retelling, grounded in Wikipedia)  ->  voice with real word timings  ->  one public-domain artwork per scene
 *   ->  Ken Burns + hblur/slide transitions  ->  mono grade  ->  captions in the platform safe zone  ->  quiet music bed under the voice.
 * Output: rendered_videos/driftreel_documentary_latest.mp4 and rendered_videos/driftreel_manifest.json (texts for TikTok and YouTube).
 * Test switches: STORY_JSON=file (skip the AI), DRIFT_FAKE_VOICE=1 (tone voice, tests only).
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const U = require('../stoic_v2/util.cjs');
const Story = require('./story.cjs');
const Art = require('./art.cjs');

const W = 1080, H = 1920, FPS = 30, TD = 0.3, LEAD = 0.35, TAIL = 1.6;
const WORK = path.join(U.WORK_DIR, 'driftreel');
const OUT = U.OUT_DIR;
// Platform safe zone (TikTok, Reels, Shorts): keep 60px left, 180px right (action buttons), 420px bottom (name, description, music), 240px top (tabs).
const SAFE = { left: 60, right: 180, bottom: 470, topEra: 240 };
const VOICE = process.env.DRIFT_VOICE || 'en-US-ChristopherNeural';

function pickFont() {
  let list = '';
  try { list = cp.execSync('fc-list : family', { encoding: 'utf8' }); } catch (_) { /* none */ }
  for (const f of ['Inter', 'Liberation Sans', 'DejaVu Sans']) if (new RegExp('(^|[,\\n])' + f + '([,\\n]|$)', 'i').test(list)) return f;
  return 'Liberation Sans';
}
const letters = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '').length;

/* ------------------------------------------------------------------ voice */
function voiceFake(words, out) {
  // tests only: a quiet tone per word, so the whole pipeline can be checked without a voice service
  let t = 0; const ts = [];
  for (const w of words) { const d = 0.12 + 0.045 * letters(w); ts.push({ w, s: t, d }); t += d + 0.07; }
  const expr = ts.map((x) => `between(t,${x.s.toFixed(3)},${(x.s + x.d).toFixed(3)})*0.25*sin(2*PI*${140 + (letters(x.w) % 5) * 20}*t)`).join('+');
  U.ffmpeg(['-f', 'lavfi', '-i', `aevalsrc='${expr}':s=44100:d=${(t + 0.2).toFixed(2)}`, '-c:a', 'libmp3lame', '-q:a', '4', out]);
  return ts;
}
async function makeVoice(text, mp3) {
  const txt = mp3 + '.txt';
  fs.writeFileSync(txt, text);
  if (process.env.DRIFT_FAKE_VOICE === '1') return { words: voiceFake(text.split(/\s+/), mp3), how: 'fake' };
  const json = mp3 + '.json';
  for (let a = 0; a < 2; a++) {
    const r = cp.spawnSync('python3', [path.join(__dirname, 'edge_words.py'), txt, VOICE, process.env.DRIFT_RATE || '-3%', process.env.DRIFT_PITCH || '-5Hz', mp3, json], { encoding: 'utf8', timeout: 180000 });
    if (r.status === 0 && U.fileOk(mp3, 3000)) {
      try { const words = JSON.parse(fs.readFileSync(json, 'utf8')); if (words.length > 10) return { words, how: 'edge word timings' }; } catch (_) { /* fall through */ }
    }
    U.log('voice attempt failed: ' + String(r.stderr || r.error || '').trim().split('\n').slice(-1)[0].slice(0, 160));
    await U.sleep(3000);
  }
  try { // second voice route of the repo (several providers); no word timings, so the timing is estimated from the text
    const { synthesizeSpeechResilient } = require('../tts_resilient_engine.cjs');
    const r = await synthesizeSpeechResilient(text, mp3, { voice: VOICE, rate: '-3%', pitch: '-5Hz', emotionProfile: 'narrator' });
    if (r && r.provider === 'failsafe') throw new Error('only the robotic failsafe voice worked, refusing it');
    if (U.fileOk(mp3, 3000)) return { words: null, how: `fallback voice engine (${r && r.provider}, estimated timing)` };
  } catch (e) { U.log('fallback voice failed: ' + String(e.message).slice(0, 120)); }
  throw new Error('no voice could be made (edge-tts and the fallback engine both failed)');
}
/** Bolder, warmer, steadier voice: tidy lows, warmth, presence, compression, loudness, then LEAD seconds of silence in front. */
function masterVoice(src, out) {
  const ms = Math.round(LEAD * 1000);
  U.ffmpeg(['-i', src, '-af', `highpass=f=70,equalizer=f=140:t=q:w=1:g=2.5,equalizer=f=3000:t=q:w=1.2:g=3,acompressor=threshold=0.09:ratio=3.2:attack=6:release=110:makeup=2.2,loudnorm=I=-14:TP=-1.5:LRA=7,adelay=${ms}|${ms}`, '-ar', '44100', '-ac', '2', out]);
}

/* ------------------------------------------------------------------ timing */
/** Map our own words (original spelling) onto the voice timeline by letter position, so odd tokenisation never breaks the captions. */
function alignTokens(tokens, bw) {
  const cum = [0]; bw.forEach((b) => cum.push(cum[cum.length - 1] + Math.max(1, letters(b.w))));
  const tot = cum[cum.length - 1];
  const timeAt = (c) => {
    c = Math.min(Math.max(c, 0), tot);
    let j = 0; while (j < bw.length - 1 && cum[j + 1] <= c) j++;
    const lb = Math.max(1, letters(bw[j].w));
    return LEAD + bw[j].s + Math.min(1, (c - cum[j]) / lb) * bw[j].d;
  };
  const tl = tokens.map((t) => Math.max(1, letters(t)));
  const tcum = [0]; tl.forEach((x) => tcum.push(tcum[tcum.length - 1] + x));
  const scale = tot / tcum[tcum.length - 1];
  return tokens.map((t, i) => ({ w: t, s: timeAt(tcum[i] * scale), e: timeAt(tcum[i + 1] * scale) }));
}
function estimateWords(tokens, dur) {
  const wt = tokens.map((t) => letters(t) + (/[.!?]$/.test(t) ? 5 : /[,;:]$/.test(t) ? 2.5 : 0) + 1);
  const sum = wt.reduce((a, b) => a + b, 0); let t = 0;
  return tokens.map((w, i) => { const d = (wt[i] / sum) * dur; const o = { w, s: t, d: d * 0.85 }; t += d; return o; });
}

/* ------------------------------------------------------------------ captions (ASS) */
const assT = (t) => { t = Math.max(0, t); const cs = Math.round(t * 100); const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60; return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
function buildAss(timed, sceneOf, story, font, out) {
  const chunks = []; let cur = [];
  const flush = () => { if (cur.length) chunks.push(cur); cur = []; };
  timed.forEach((tk, i) => {
    const hook = sceneOf[i] === 0;
    const maxW = hook ? 2 : 3, maxC = hook ? 13 : 17;
    if (cur.length && (cur.length >= maxW || sceneOf[i] !== sceneOf[i - 1] || cur.map((x) => x.w).join(' ').length + tk.w.length + 1 > maxC || /[.!?,;:]$/.test(cur[cur.length - 1].w))) flush();
    cur.push(Object.assign({ hook }, tk));
  });
  flush();
  const lines = [];
  chunks.forEach((ch, ci) => {
    const nextStart = chunks[ci + 1] ? chunks[ci + 1][0].s : Infinity;
    ch.forEach((tk, k) => {
      const start = tk.s, end = k + 1 < ch.length ? ch[k + 1].s : Math.min(tk.e + 0.3, nextStart);
      if (end - start < 0.04) return;
      const txt = ch.map((x, j) => (j === k ? `{\\c&HFFFFFF&\\fscx110\\fscy110}${x.w.toUpperCase()}{\\r}` : `{\\c&HB4B4B4&}${x.w.toUpperCase()}`)).join(' ');
      lines.push(`Dialogue: 1,${assT(start)},${assT(end)},${tk.hook ? 'Hook' : 'Cap'},,0,0,0,,${txt}`);
    });
  });
  const era = [story.era, story.place].filter(Boolean).join('  ·  ').toUpperCase();
  if (era) lines.push(`Dialogue: 0,${assT(LEAD + 0.15)},${assT(LEAD + 4.6)},Era,,0,0,0,,{\\fad(350,500)}${era}`);
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${font},74,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,1,0,0,0,100,100,0.5,0,1,7,1,2,${SAFE.left},${SAFE.right},${SAFE.bottom},1
Style: Hook,${font},92,&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,1,0,0,0,100,100,0.5,0,1,8,1,2,${SAFE.left},${SAFE.right},${SAFE.bottom},1
Style: Era,${font},40,&H00E6E6E6,&H00E6E6E6,&H00000000,&H64000000,1,0,0,0,100,100,3,0,1,4,0,8,${SAFE.left},${SAFE.right},${SAFE.topEra},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  fs.writeFileSync(out, head + lines.join('\n') + '\n', 'utf8');
}

/* ------------------------------------------------------------------ pictures */
function darkFrame(out, i) {
  U.ffmpeg(['-f', 'lavfi', '-i', `color=c=0x${['141414', '101010', '181818'][i % 3]}:s=${W}x${H}:d=1,noise=alls=38:allf=t+u`, '-frames:v', '1', out]);
  return out;
}
function sceneClip(img, dur, i, out) {
  const d = (() => { try { const o = U.run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', img]).trim().split(','); return { w: +o[0], h: +o[1] }; } catch (_) { return { w: 1, h: 1 }; } })();
  const BW = 1404, BH = 2496;
  const cover = d.h / d.w >= 1.2; // tall art fills the screen; wide art sits on a blurred, darkened copy of itself
  const base = cover
    ? `scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH}`
    : `split[a][b];[a]scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH},gblur=sigma=40,eq=brightness=-0.22:contrast=1.1[bg];[b]scale=1120:-2:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`;
  const frames = Math.ceil((dur + TD) * FPS);
  const zin = `min(1+0.0010*on,1.16)`, zout = `max(1.16-0.0010*on,1.0)`;
  const mode = i % 3;
  const z = mode === 1 ? zout : zin;
  const x = mode === 2 ? `(iw-iw/zoom)*on/${frames}` : `iw/2-(iw/zoom/2)`;
  const y = `ih/2-(ih/zoom/2)`;
  U.ffmpeg(['-i', img, '-vf', `${base},zoompan=z='${z}':x='${x}':y='${y}':d=${frames}:s=${W}x${H}:fps=${FPS},format=yuv420p`, '-t', (dur + TD).toFixed(3), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-an', out]);
}

function testArt(i, out) { // tests only: pictures from a folder instead of museums
  const fs2 = fs.readdirSync(process.env.DRIFT_TEST_ART).filter((f) => /\.(jpg|png)$/i.test(f)).sort();
  fs.copyFileSync(path.join(process.env.DRIFT_TEST_ART, fs2[i % fs2.length]), out);
  return { path: out, credit: 'test image ' + fs2[i % fs2.length] };
}

/* ------------------------------------------------------------------ main */
async function main() {
  U.ensureDir(WORK); U.ensureDir(OUT);
  const t0 = Date.now();
  const story = process.env.STORY_JSON ? JSON.parse(fs.readFileSync(process.env.STORY_JSON, 'utf8')) : await Story.makeStory();
  story.narration = story.scenes.map((s) => s.text).join(' ');
  const tokens = story.narration.split(/\s+/).filter(Boolean);
  const sceneOf = []; story.scenes.forEach((s, si) => s.text.split(/\s+/).filter(Boolean).forEach(() => sceneOf.push(si)));

  // voice
  const raw = path.join(WORK, 'voice_raw.mp3'), voice = path.join(WORK, 'voice.wav');
  const v = await makeVoice(story.narration, raw);
  masterVoice(raw, voice);
  const vdur = U.duration(voice);
  const bw = v.words || estimateWords(tokens, Math.max(5, vdur - LEAD - 0.3));
  U.log(`voice: ${VOICE}, ${v.how}, ${vdur.toFixed(1)} s`);
  const timed = alignTokens(tokens, bw);
  const total = Math.max(vdur, timed[timed.length - 1].e) + TAIL;

  // scene windows from the real timing (scene i starts with its first word; the first scene starts at 0)
  const firstTok = story.scenes.map((_, si) => sceneOf.indexOf(si));
  const starts = firstTok.map((k, si) => (si === 0 ? 0 : Math.max(0.5, timed[k].s - 0.12)));
  const durs = starts.map((s, si) => (si + 1 < starts.length ? starts[si + 1] : total) - s);

  // pictures and clips
  const clips = []; const credits = []; let lastImg = null;
  for (let i = 0; i < story.scenes.length; i++) {
    const sc = story.scenes[i];
    const img = path.join(WORK, `art_${i}.jpg`);
    let art = null;
    try { art = process.env.DRIFT_TEST_ART ? testArt(i, img) : await Art.fetchArt(sc.queries || [sc.art, story.subject], img); } catch (e) { U.log('art error: ' + String(e.message).slice(0, 100)); }
    let use = art ? art.path : (lastImg || darkFrame(path.join(WORK, `dark_${i}.png`), i));
    if (art) { credits.push(art.credit); lastImg = art.path; }
    const clip = path.join(WORK, `clip_${i}.mp4`);
    sceneClip(use, durs[i], art ? i : i + 1, clip);
    clips.push(clip);
  }

  // transitions: every clip is TD longer, so the overlaps land exactly on the scene changes of the voice
  const trans = ['hblur', 'smoothleft', 'hblur', 'fadeblack', 'smoothright'];
  let fc = '', prev = '[0:v]', off = 0;
  for (let i = 1; i < clips.length; i++) {
    off += durs[i - 1];
    fc += `${prev}[${i}:v]xfade=transition=${trans[(i - 1) % trans.length]}:duration=${TD}:offset=${off.toFixed(3)}[x${i}];`;
    prev = `[x${i}]`;
  }
  const silent = path.join(WORK, 'silent.mp4');
  U.ffmpeg([].concat(...clips.map((c) => ['-i', c]), ['-filter_complex', fc.replace(/;$/, ''), '-map', prev, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-r', String(FPS), silent]));

  // captions + mono grade + voice
  const font = pickFont();
  const ass = path.join(WORK, 'driftreel.ass');
  buildAss(timed, sceneOf, story, font, ass);
  U.log(`captions: font "${font}", safe zone left ${SAFE.left} right ${SAFE.right} bottom ${SAFE.bottom}`);
  const final = path.join(OUT, 'driftreel_documentary_latest.mp4');
  const vf = `hue=s=0,eq=contrast=1.16:brightness=-0.03:gamma=0.96,noise=alls=3:allf=t,vignette=PI/5,subtitles=${U.filterPath(ass)}`;
  U.ffmpeg(['-i', silent, '-i', voice, '-vf', vf, '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-maxrate', '5M', '-bufsize', '10M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-t', total.toFixed(2), final]);

  // quiet, even music under the voice (own tracks in data/beds/hist_short first, else a fresh generated one; BEDS=off disables)
  const bed = require('../lane_v1/beds.cjs').mixUnder(final, 'hist_short', Number(process.env.DRIFT_BED || 0.17));

  const tx = Story.texts(story, credits);
  const manifest = { title: story.title, subject: story.subject, kind: story.kind, era: story.era, place: story.place, hook: story.hook, wiki: story.wiki, caption: tx.tiktok, youtubeTitle: tx.ytTitle, youtubeDescription: tx.ytDesc, tags: tx.tags, credits, music: bed || 'none', font, seconds: +total.toFixed(1), video: final, channel: 'Driftreel' };
  fs.writeFileSync(path.join(OUT, 'driftreel_manifest.json'), JSON.stringify(manifest, null, 2));
  if (!process.env.STORY_JSON) Story.saveHist(story);
  U.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s: "${story.title}" ${total.toFixed(1)} s, ${credits.length}/${story.scenes.length} real artworks, music ${bed || 'none'}`);
}

if (require.main === module) main().catch((e) => { console.error('[driftreel] FAILED: ' + e.message); process.exit(1); });
module.exports = { alignTokens, estimateWords, buildAss };
