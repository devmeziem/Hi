'use strict';
/**
 * Driftreel video maker v2 (vertical 1080x1920, black and white art, length follows the story, one or TWO parts per run).
 *   story (own AI retelling, grounded in Wikipedia, see story.cjs)  ->  voice per chapter with real word timings  ->  one public-domain artwork per beat
 *   ->  Ken Burns + soft transitions  ->  mono grade  ->  stickman presenter beside the art  ->  call-to-action icons when the narrator says like / comment / save / share / follow
 *   ->  light captions inside the platform safe zone  ->  quiet music bed under the voice.
 * Output: rendered_videos/driftreel_part1.mp4 (and part2) + rendered_videos/driftreel_manifest.json { parts:[{n, video, caption, ...}] }.
 * Test switches: STORY_JSON=file (skip the AI), DRIFT_FAKE_VOICE=1 (tone voice), DRIFT_TEST_ART=dir (local pictures), DRIFT_NO_OVERLAYS=1.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const U = require('../stoic_v2/util.cjs');
const Story = require('./story.cjs');
const Art = require('./art.cjs');

const W = 1080, H = 1920, FPS = 30, TD = 0.3, LEAD = 0.35, TAIL = 1.8;
const WORK = path.join(U.WORK_DIR, 'driftreel');
const OUT = U.OUT_DIR;
// Platform safe zone (TikTok, Reels, Shorts): 60px left, 180px right (action buttons), 470px bottom (name, description, music), 240px top (tabs).
const SAFE = { left: 60, right: 180, bottom: 470, topEra: 250 };
const VOICE = process.env.DRIFT_VOICE || 'en-US-ChristopherNeural';
const PRES_X = { L: 20, R: 430 };         // left edge of the presenter sprite (sprite is 500 wide, the figure is in its middle)
const PRES_FEET_Y = 1345;                 // where the presenter's feet stand (above the captions)
// estimated centre height of the platform buttons (TikTok column), override with DRIFT_CTA_Y='{"like":1000,...}'
const CTA_Y = Object.assign({ follow: 840, like: 990, comment: 1120, save: 1250, share: 1380 }, (() => { try { return JSON.parse(process.env.DRIFT_CTA_Y || '{}'); } catch (_) { return {}; } })());

function pickFont() {
  let list = '';
  try { list = cp.execSync('fc-list : family', { encoding: 'utf8' }); } catch (_) { /* none */ }
  for (const f of ['Inter', 'Liberation Sans', 'DejaVu Sans']) if (new RegExp('(^|[,\\n])' + f + '([,\\n]|$)', 'i').test(list)) return f;
  return 'Liberation Sans';
}
const letters = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '').length;

/* ------------------------------------------------------------------ voice */
function voiceFake(words, out) {
  let t = 0; const ts = [];
  for (const w of words) { const d = 0.12 + 0.045 * letters(w); ts.push({ w, s: t, d }); t += d + 0.07; }
  const expr = ts.map((x) => `between(t,${x.s.toFixed(3)},${(x.s + x.d).toFixed(3)})*0.25*sin(2*PI*${140 + (letters(x.w) % 5) * 20}*t)`).join('+');
  U.ffmpeg(['-f', 'lavfi', '-i', `aevalsrc='${expr}':s=44100:d=${(t + 0.2).toFixed(2)}`, '-c:a', 'libmp3lame', '-q:a', '4', out]);
  return ts;
}
function estimateWords(tokens, dur) {
  const wt = tokens.map((t) => letters(t) + (/[.!?]$/.test(t) ? 5 : /[,;:]$/.test(t) ? 2.5 : 0) + 1);
  const sum = wt.reduce((a, b) => a + b, 0); let t = 0;
  return tokens.map((w, i) => { const d = (wt[i] / sum) * dur; const o = { w, s: t, d: d * 0.85 }; t += d; return o; });
}
/** One voice clip for a group of beats. Returns { wav, dur, words|null, how }. Edge-tts first (real word times), second engine as fallback (no times). */
async function voiceGroup(text, base) {
  const mp3 = base + '.mp3', txt = base + '.txt', json = base + '.json', wav = base + '.wav';
  fs.writeFileSync(txt, text);
  let words = null, how = '';
  if (process.env.DRIFT_FAKE_VOICE === '1') { words = voiceFake(text.split(/\s+/), mp3); how = 'fake'; }
  else {
    for (let a = 0; a < 3 && !how; a++) {
      const r = cp.spawnSync('python3', [path.join(__dirname, 'edge_words.py'), txt, VOICE, process.env.DRIFT_RATE || '-3%', process.env.DRIFT_PITCH || '-5Hz', mp3, json], { encoding: 'utf8', timeout: 240000 });
      if (r.status === 0 && U.fileOk(mp3, 3000)) {
        try { const w = JSON.parse(fs.readFileSync(json, 'utf8')); if (w.length > 3) { words = w; how = 'edge'; } } catch (_) { /* retry */ }
      }
      if (!how) { U.log('voice attempt failed: ' + String(r.stderr || r.error || '').trim().split('\n').slice(-1)[0].slice(0, 160)); await U.sleep(2500); }
    }
    if (!how) {
      try {
        const { synthesizeSpeechResilient } = require('../tts_resilient_engine.cjs');
        const r = await synthesizeSpeechResilient(text, mp3, { voice: VOICE, rate: '-3%', pitch: '-5Hz', emotionProfile: 'narrator' });
        if (r && r.provider === 'failsafe') throw new Error('only the robotic failsafe voice worked, refusing it');
        if (U.fileOk(mp3, 3000)) how = `fallback (${r && r.provider}, estimated timing)`;
      } catch (e) { U.log('fallback voice failed: ' + String(e.message).slice(0, 120)); }
    }
  }
  if (!how) throw new Error('no voice could be made (edge-tts and the fallback engine both failed)');
  U.ffmpeg(['-i', mp3, '-ar', '44100', '-ac', '2', wav]);
  return { wav, dur: U.duration(wav), words, how };
}
/** Bolder, warmer, steadier voice: tidy lows, warmth, presence, compression, loudness, then LEAD seconds of silence in front. */
function masterVoice(src, out) {
  const ms = Math.round(LEAD * 1000);
  U.ffmpeg(['-i', src, '-af', `highpass=f=70,equalizer=f=140:t=q:w=1:g=2.5,equalizer=f=3000:t=q:w=1.2:g=3,acompressor=threshold=0.09:ratio=3.2:attack=6:release=110:makeup=2.2,loudnorm=I=-14:TP=-1.5:LRA=7,adelay=${ms}|${ms}`, '-ar', '44100', '-ac', '2', out]);
}

/* ------------------------------------------------------------------ timing */
/** Map our own words (original spelling) onto one voice clip's word timings by letter position. base = seconds added to every time. */
function alignTokens(tokens, bw, base) {
  const cum = [0]; bw.forEach((b) => cum.push(cum[cum.length - 1] + Math.max(1, letters(b.w))));
  const tot = cum[cum.length - 1];
  const timeAt = (c) => {
    c = Math.min(Math.max(c, 0), tot);
    let j = 0; while (j < bw.length - 1 && cum[j + 1] <= c) j++;
    const lb = Math.max(1, letters(bw[j].w));
    return base + bw[j].s + Math.min(1, (c - cum[j]) / lb) * bw[j].d;
  };
  const tl = tokens.map((t) => Math.max(1, letters(t)));
  const tcum = [0]; tl.forEach((x) => tcum.push(tcum[tcum.length - 1] + x));
  const scale = tot / tcum[tcum.length - 1];
  return tokens.map((t, i) => ({ w: t, s: timeAt(tcum[i] * scale), e: timeAt(tcum[i + 1] * scale) }));
}

/* ------------------------------------------------------------------ captions (ASS) */
const assT = (t) => { t = Math.max(0, t); const cs = Math.round(t * 100); const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60; return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
function buildAss(timed, sceneOf, roles, label, font, out) {
  const chunks = []; let cur = [];
  const flush = () => { if (cur.length) chunks.push(cur); cur = []; };
  timed.forEach((tk, i) => {
    const hook = roles[sceneOf[i]] === 'hook';
    const maxW = hook ? 3 : 4, maxC = hook ? 17 : 24;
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
      const txt = ch.map((x, j) => (j === k ? `{\\c&HFFFFFF&}${x.w}` : `{\\c&HC8C8C8&}${x.w}`)).join(' ');
      lines.push(`Dialogue: 1,${assT(start)},${assT(end)},${tk.hook ? 'Hook' : 'Cap'},,0,0,0,,${txt}`);
    });
  });
  if (label) lines.push(`Dialogue: 0,${assT(LEAD + 0.15)},${assT(LEAD + 5)},Era,,0,0,0,,{\\fad(350,500)}${label.toUpperCase()}`);
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: ${W}
PlayResY: ${H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Cap,${font},58,&H00FFFFFF,&H00FFFFFF,&H00000000,&H78000000,0,0,0,0,100,100,0.6,0,1,4,1.5,2,${SAFE.left},${SAFE.right},${SAFE.bottom},1
Style: Hook,${font},70,&H00FFFFFF,&H00FFFFFF,&H00000000,&H78000000,1,0,0,0,100,100,0.6,0,1,5,2,2,${SAFE.left},${SAFE.right},${SAFE.bottom},1
Style: Era,${font},34,&H00E6E6E6,&H00E6E6E6,&H00000000,&H78000000,0,0,0,0,100,100,3,0,1,3,0,8,${SAFE.left},${SAFE.right},${SAFE.topEra},1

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
  const BW = 1296, BH = 2304;
  const cover = d.h / d.w >= 1.2; // tall art fills the screen; wide art sits on a blurred, darkened copy of itself
  const base = cover
    ? `scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH}`
    : `split[a][b];[a]scale=${BW}:${BH}:force_original_aspect_ratio=increase,crop=${BW}:${BH},gblur=sigma=40,eq=brightness=-0.22:contrast=1.1[bg];[b]scale=1040:-2:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2`;
  const frames = Math.ceil((dur + TD) * FPS);
  const zin = `1+0.15*on/${frames}`, zout = `1.15-0.15*on/${frames}`;
  const mode = i % 3;
  const z = mode === 1 ? zout : zin;
  const x = mode === 2 ? `(iw-iw/zoom)*on/${frames}` : `iw/2-(iw/zoom/2)`;
  const y = `ih/2-(ih/zoom/2)`;
  U.ffmpeg(['-i', img, '-vf', `${base},zoompan=z='${z}':x='${x}':y='${y}':d=${frames}:s=${W}x${H}:fps=${FPS},format=yuv420p`, '-t', (dur + TD).toFixed(3), '-r', String(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-an', out]);
}
function testArt(i, out) {
  const fs2 = fs.readdirSync(process.env.DRIFT_TEST_ART).filter((f) => /\.(jpg|png)$/i.test(f)).sort();
  fs.copyFileSync(path.join(process.env.DRIFT_TEST_ART, fs2[i % fs2.length]), out);
  return { path: out, credit: 'test image ' + fs2[i % fs2.length] };
}

/* ------------------------------------------------------------------ one part */
const CTA_WORD = [['like', /^(like|likes|liked)[^a-z]*$/i], ['comment', /^comments?[^a-z]*$/i], ['save', /^save[^a-z]*$/i], ['share', /^share[^a-z]*$/i], ['follow', /^follow[^a-z]*$/i]];

async function renderPart(story, part, tag) {
  const wd = path.join(WORK, tag); U.ensureDir(wd);
  const beats = part.beats;
  const tokensOf = beats.map((b) => b.text.split(/\s+/).filter(Boolean));
  const tokens = [].concat(...tokensOf);
  const sceneOf = []; tokensOf.forEach((t, si) => t.forEach(() => sceneOf.push(si)));

  // ---- voice: groups of beats (about 120 words), each its own clip with real word times
  const groups = []; let g = [], gw = 0;
  beats.forEach((b, i) => { g.push(i); gw += tokensOf[i].length; if (gw >= 120) { groups.push(g); g = []; gw = 0; } });
  if (g.length) { if (groups.length && gw < 40) groups[groups.length - 1].push(...g); else groups.push(g); }
  const clips = []; let off = 0; const timed = []; const how = new Set();
  for (let gi = 0; gi < groups.length; gi++) {
    const idx = groups[gi];
    const toks = [].concat(...idx.map((i) => tokensOf[i]));
    const v = await voiceGroup(toks.join(' '), path.join(wd, `v${gi}`));
    how.add(v.how.split(' ')[0]);
    const bw = v.words || estimateWords(toks, Math.max(2, v.dur - 0.25));
    alignTokens(toks, bw, off).forEach((x) => timed.push(x));
    clips.push(v.wav); off += v.dur;
  }
  const listFile = path.join(wd, 'voices.txt');
  fs.writeFileSync(listFile, clips.map((c) => `file '${c}'`).join('\n'));
  const joined = path.join(wd, 'voice_joined.wav'), voice = path.join(wd, 'voice.wav');
  U.ffmpeg(['-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', joined]);
  masterVoice(joined, voice);
  timed.forEach((t) => { t.s += LEAD; t.e += LEAD; });
  const vdur = U.duration(voice);
  const total = Math.max(vdur, timed[timed.length - 1].e) + TAIL;
  U.log(`${tag}: voice ${VOICE} (${[...how].join('+')}), ${tokens.length} words, ${vdur.toFixed(1)} s, video ${total.toFixed(1)} s`);

  // ---- beat windows from the real timing
  const firstTok = beats.map((_, si) => sceneOf.indexOf(si));
  const starts = firstTok.map((k, si) => (si === 0 ? 0 : Math.max(0.5, timed[k].s - 0.12)));
  const durs = starts.map((s, si) => (si + 1 < starts.length ? starts[si + 1] : total) - s);

  // ---- pictures and clips
  const vclips = []; const credits = []; let lastImg = null;
  for (let i = 0; i < beats.length; i++) {
    const img = path.join(wd, `art_${i}.jpg`);
    let art = null;
    try { art = process.env.DRIFT_TEST_ART ? testArt(i + (part.n - 1) * 40, img) : await Art.fetchArt(beats[i].queries || [beats[i].art, story.subject], img); } catch (e) { U.log('art error: ' + String(e.message).slice(0, 100)); }
    const use = art ? art.path : (lastImg || darkFrame(path.join(wd, `dark_${i}.png`), i));
    if (art) { credits.push(art.credit); lastImg = art.path; }
    const clip = path.join(wd, `clip_${i}.mp4`);
    sceneClip(use, durs[i], art ? i : i + 1, clip);
    vclips.push(clip);
  }

  // ---- transitions (shuffled per video so two videos never share the same rhythm)
  const pool = U.shuffle(['hblur', 'smoothleft', 'fadeblack', 'smoothright', 'dissolve', 'fade', 'smoothup', 'circleopen']);
  let fc = '', prev = '[0:v]', offT = 0;
  for (let i = 1; i < vclips.length; i++) {
    offT += durs[i - 1];
    fc += `${prev}[${i}:v]xfade=transition=${pool[(i - 1) % pool.length]}:duration=${TD}:offset=${offT.toFixed(3)}[x${i}];`;
    prev = `[x${i}]`;
  }
  const silent = path.join(wd, 'silent.mp4');
  U.ffmpeg([].concat(...vclips.map((c) => ['-i', c]), ['-filter_complex', fc.replace(/;$/, ''), '-map', prev, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-r', String(FPS), silent]));
  vclips.forEach((c) => { try { fs.unlinkSync(c); } catch (_) { /* keep going */ } });

  // ---- presenter + call-to-action overlays
  const segs = []; let sideNow = Math.random() < 0.5 ? 'L' : 'R';
  beats.forEach((b, i) => {
    if (!b.present) return;
    const s = starts[i], e = Math.min(total, starts[i] + durs[i]);
    const last = segs[segs.length - 1];
    if (last && Math.abs(last.e - s) < 0.05 && b.role !== 'outro' && last.role !== 'outro') { last.e = +e.toFixed(2); return; }
    if (b.role !== 'outro') sideNow = sideNow === 'L' ? 'R' : 'L';
    const sd = b.role === 'outro' ? 'R' : sideNow;
    segs.push({ s: +s.toFixed(2), e: +e.toFixed(2), side: sd, f: b.role === 'outro' ? 1 : (sd === 'L' ? 1 : -1), pose: b.role === 'outro' ? 'point' : (b.role === 'hook' ? 'present' : null), role: b.role });
  });
  const cta = [];
  const oi = beats.findIndex((b) => b.role === 'outro');
  if (oi >= 0) {
    const qi = story.question ? beats[oi].text.indexOf(story.question) : -1;
    const qStart = qi >= 0 ? beats[oi].text.slice(0, qi).split(/\s+/).filter(Boolean).length : -1;
    const qEnd = qStart >= 0 ? qStart + story.question.split(/\s+/).filter(Boolean).length : -1;
    const base0 = tokensOf.slice(0, oi).reduce((a, t) => a + t.length, 0);
    const seen = new Set();
    tokensOf[oi].forEach((w, k) => {
      if (k >= qStart && k < qEnd) return; // words inside the comment question are not calls to action
      for (const [type, re] of CTA_WORD) if (re.test(w) && !seen.has(type)) { seen.add(type); cta.push({ t: +Math.max(0, timed[base0 + k].s - 0.05).toFixed(2), type }); }
    });
  }
  const ovDir = path.join(wd, 'ov');
  const useOv = process.env.DRIFT_NO_OVERLAYS !== '1';
  if (useOv) {
    fs.writeFileSync(path.join(wd, 'ov_spec.json'), JSON.stringify({ outdir: ovDir, voice, total: +total.toFixed(2), pfps: 12, cfps: 20, presenter: segs, cta, handle: Story.HANDLE, ctaY: CTA_Y, seed: Math.floor(Math.random() * 1e6) }));
    const r = cp.spawnSync('python3', [path.join(__dirname, 'overlays.py'), path.join(wd, 'ov_spec.json')], { encoding: 'utf8', timeout: 900000 });
    U.log(`${tag} overlays: ${String(r.stdout || '').trim()} ${r.status === 0 ? '' : 'FAILED ' + String(r.stderr).slice(-300)}`);
    if (r.status !== 0) throw new Error('overlay frames failed');
  }
  const lay = useOv ? JSON.parse(fs.readFileSync(path.join(ovDir, 'layout.json'), 'utf8')) : null;

  // ---- captions + grade + overlays + voice, one pass
  const font = pickFont();
  const ass = path.join(wd, 'driftreel.ass');
  const label = [part.of > 1 ? `Part ${part.n} of ${part.of}` : '', story.place, story.era].filter(Boolean).join('  ·  ');
  buildAss(timed, sceneOf, beats.map((b) => b.role), label, font, ass);
  const final = path.join(OUT, `driftreel_part${part.n}.mp4`);
  const grade = 'hue=s=0,eq=contrast=1.16:brightness=-0.03:gamma=0.96,noise=alls=3:allf=t,vignette=PI/5';
  const rSegs = segs.filter((s) => s.side === 'R');
  const xExpr = rSegs.length ? `${PRES_X.L}+${PRES_X.R - PRES_X.L}*(${rSegs.map((s) => `between(t,${s.s},${s.e})`).join('+')})` : `${PRES_X.L}`;
  const py = PRES_FEET_Y - (lay ? lay.PH - 16 : 0);
  const args = ['-i', silent];
  let filt;
  if (useOv) {
    args.push('-framerate', '12', '-i', path.join(ovDir, 'pres', 'p%05d.png'), '-framerate', '20', '-i', path.join(ovDir, 'cta', 'c%05d.png'), '-i', voice);
    filt = `[0:v]${grade}[g];[g][1:v]overlay=x='${xExpr}':y=${py}:format=auto[a];[a][2:v]overlay=x=${lay.CX0}:y=${lay.CY0}:format=auto[b];[b]subtitles=${U.filterPath(ass)}[v]`;
  } else {
    args.push('-i', voice);
    filt = `[0:v]${grade},subtitles=${U.filterPath(ass)}[v]`;
  }
  const vi = useOv ? 3 : 1;
  const enc = (crf, maxrate) => U.ffmpeg(args.concat(['-filter_complex', filt, '-map', '[v]', '-map', `${vi}:a`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-maxrate', maxrate, '-bufsize', '5M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-t', total.toFixed(2), final]));
  enc(24, '2600k');
  if (fs.statSync(final).size > 95 * 1024 * 1024) { U.log(`${tag}: file ${(fs.statSync(final).size / 1048576).toFixed(0)} MB is large, encoding again smaller`); enc(29, '1800k'); }
  try { fs.rmSync(ovDir, { recursive: true, force: true }); } catch (_) { /* keep going */ }

  const bed = require('../lane_v1/beds.cjs').mixUnder(final, 'hist_short', Number(process.env.DRIFT_BED || 0.17));
  const tx = Story.texts(story, credits, part);
  const shorts = total <= 170;
  U.log(`${tag}: ${total.toFixed(1)} s, ${(fs.statSync(final).size / 1048576).toFixed(1)} MB, ${credits.length}/${beats.length} real artworks, presenter segments ${segs.length}, CTA icons ${cta.map((c) => c.type).join('/') || 'none'}, music ${bed || 'none'}`);
  return { n: part.n, of: part.of, video: final, seconds: +total.toFixed(1), words: tokens.length, caption: tx.tiktok, youtubeTitle: shorts ? tx.ytTitle + ' #Shorts' : tx.ytTitle, youtubeDescription: shorts ? tx.ytDesc + ' #Shorts' : tx.ytDesc, tags: tx.tags, credits, music: bed || 'none', font, cta: cta.map((c) => c.type) };
}

/* ------------------------------------------------------------------ main */
async function main() {
  U.ensureDir(WORK); U.ensureDir(OUT);
  const t0 = Date.now();
  for (const f of fs.readdirSync(OUT)) if (/^driftreel_(part\d|documentary_latest)/.test(f) && f.endsWith('.mp4')) { try { fs.unlinkSync(path.join(OUT, f)); } catch (_) { /* old file */ } }
  const story = process.env.STORY_JSON ? JSON.parse(fs.readFileSync(process.env.STORY_JSON, 'utf8')) : await Story.makeStory();
  const parts = [];
  for (const p of story.parts) parts.push(await renderPart(story, p, `part${p.n}`));
  const manifest = {
    title: story.title, subject: story.subject, kind: story.kind, era: story.era, place: story.place, hook: story.hook, wiki: story.wiki, channel: 'Driftreel',
    parts, partCount: parts.length,
    // single-video fields kept for older scripts
    video: parts[0].video, caption: parts[0].caption, youtubeTitle: parts[0].youtubeTitle, youtubeDescription: parts[0].youtubeDescription, tags: parts[0].tags, credits: parts[0].credits, seconds: parts[0].seconds
  };
  fs.writeFileSync(path.join(OUT, 'driftreel_manifest.json'), JSON.stringify(manifest, null, 2));
  if (!process.env.STORY_JSON) Story.saveHist(story);
  U.log(`done in ${((Date.now() - t0) / 1000).toFixed(0)} s: "${story.title}" ${parts.length} video(s): ${parts.map((p) => p.seconds + ' s').join(' + ')}`);
}

if (require.main === module) main().catch((e) => { console.error('[driftreel] FAILED: ' + e.message); process.exit(1); });
module.exports = { alignTokens, estimateWords, buildAss };
