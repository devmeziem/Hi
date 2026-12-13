'use strict';
/** Turns an approved plan into: per-scene voice-over, one voice track, and the renderer spec (stickman.py). */
const fs = require('fs');
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const Audio = require('../stoic_v2/audio.cjs');
const Broll = require('./broll.cjs');
const Icons = require('./icons.cjs');

const VOICE = { voice: process.env.LANE_VOICE || 'en-US-ChristopherNeural', rate: process.env.LANE_RATE || '+10%', pitch: process.env.LANE_PITCH || '+8Hz' };
const LEAD = 0.2; // silence before the voice in each scene
const TAIL = 0.3; // breathing room after the voice
const PITCH_UP = Math.min(1.3, Math.max(1.0, parseFloat(process.env.LANE_PITCHUP || '1.13'))); // cartoon voice: higher pitch, same speed
// ending screen: spoken line names the channel (auto-detected), card theme and pill style rotate per video
const OUTROS = ['Follow {n} for more.', 'Want more? Follow {n}.', 'New videos all the time. Follow {n}.', 'Follow {n} so you never miss the next one.'];
const BASES = ['indigo', 'navy', 'plum', 'forest', 'wine', 'teal'];
const OUTRO_BG = ['black', 'black', 'black', 'wine', 'forest', 'navy', 'plum'];
const PILLS = ['red', 'white', 'green'];
const BD_STYLES = ['grow', 'pop', 'slide', 'drop']; // how the board enters/leaves; one style per video

/** Make the TTS read money and symbols like a person: $20 -> 20 dollars, 5% -> 5 percent, /mo -> a month. */
function speakable(t) {
  return String(t)
    .replace(/\$\s?(\d[\d,]*(?:\.\d+)?)(?:\s?([kKmM])\b)?/g, (m, n, u) => { const num = n.replace(/,/g, ''); const unit = u ? (/k/i.test(u) ? ' thousand' : ' million') : ''; return `${n}${unit} ${num === '1' && !u ? 'dollar' : 'dollars'}`; })
    .replace(/(\d)\s?%/g, '$1 percent')
    .replace(/\/\s?mo(nth)?\b/gi, ' a month').replace(/\/\s?(yr|year)\b/gi, ' a year').replace(/\/\s?(day|hr|hour|week)\b/gi, ' a $1')
    .replace(/~\s?/g, 'about ')
    .replace(/\s+/g, ' ').trim();
}
const TRANS = ['swipe', 'push', 'fade', 'iris'];
const BAD = ['illegal', 'scam', 'risky'];
const MONEY_RE = /\b(money|cash|income|earn\w*|paid|pay|profit|dollars?|rich|salary|invest\w*|sell\w*|sales|revenue|freelanc\w*|\$)/i;
// presenter tie: long tie or bow tie, picked per video (LANE_TIE=tie|bow forces one)
const TIE = ['tie', 'bow'].includes(process.env.LANE_TIE) ? process.env.LANE_TIE : (Math.random() < 0.5 ? 'tie' : 'bow');

function wordTimes(narr, start, d) {
  const ws = narr.split(/\s+/).filter(Boolean);
  const wts = ws.map((w) => w.length + 2);
  const tot = wts.reduce((a, b) => a + b, 0);
  let cur = start;
  return ws.map((w, i) => {
    const dt = (d * wts[i]) / tot;
    const r = [w, +cur.toFixed(3), +(cur + dt).toFixed(3)];
    cur += dt;
    return r;
  });
}

function layoutProps(sc, dur, last) {
  const kinds = sc.props || [];
  const out = [];
  const t0 = 0.7;
  const bubble = kinds.find((p) => p.kind === 'bubble');
  const chart = kinds.some((p) => p.kind === 'chart');
  const prim = kinds.find((p) => ['laptop', 'phone', 'box', 'card', 'bill', 'coin'].includes(p.kind));
  const holds = sc.pose_a === 'hold' || sc.pose_b === 'hold';
  const y = bubble ? 1050 : 1010;
  if (chart && prim) {
    out.push({ kind: 'chart', t: t0 + 0.5, x: 695, y: 850, s: 0.7 });
    out.push({ kind: prim.kind, t: t0, x: 695, y: 1060, s: 1.0 });
  } else if (chart) {
    out.push({ kind: 'chart', t: t0, x: 695, y: 960, s: 0.9 });
  } else if (prim) {
    if (prim.kind === 'box' && holds) out.push({ kind: 'box', t: t0, attach: 'rHand', s: 0.8 });
    else out.push({ kind: prim.kind, t: t0, x: 695, y: prim.kind === 'phone' ? y - 20 : y, s: prim.kind === 'phone' ? 1.1 : 1.0 });
  }
  if (bubble) out.push({ kind: 'bubble', t: t0 + 0.5, x: 695, y: 800, text: bubble.text, tail: 'left' });
  kinds.filter((p) => p.kind === 'warning' || p.kind === 'siren').forEach((a, i) => out.push({ kind: a.kind, t: +(dur * 0.35 + i * 0.3).toFixed(2), x: a.kind === 'siren' ? 600 : 800, y: 1100, s: 0.9 }));
  if (sc.amount) out.push({ kind: 'counter', t: 1.4, x: 695, y: 1165, from: 0, to: sc.amount.to, prefix: sc.amount.prefix, suffix: sc.amount.suffix || '', size: 62 });
  return out;
}

function sentenceStarts(narr, words) {
  const ws = narr.split(/\s+/).filter(Boolean);
  const starts = [];
  let first = true;
  ws.forEach((w, idx) => {
    if (first) { starts.push(words[Math.min(idx, words.length - 1)][1]); first = false; }
    if (/[.!?]["”']?$/.test(w)) first = true;
  });
  return starts;
}

/** Presenter gesture plan: pose changes land on sentence starts, verdict reaction on the last sentence. */
function gestFor(i, sc, dur, words, bdc) {
  const hasProps = (sc.props || []).length > 0 || !!sc.amount;
  const x0_ = hasProps ? (i === 0 ? 360 : 330) : 540;
  const x = bdc && bdc.side < 0 ? 1080 - x0_ : x0_; // board on the left -> presenter on the right, facing it
  const endMouth = sc.verdict === 'legal' ? 'smile' : BAD.includes(sc.verdict) ? 'frown' : sc.verdict === 'depends' ? 'flat' : sc.mouth;
  const holdsBox = (sc.props || []).some((p) => p.kind === 'box') && (sc.pose_a === 'hold' || sc.pose_b === 'hold');
  const starts = sentenceStarts(sc.narration, words);
  const mid = !hasProps ? ['present', 'point_up'] : (bdc && bdc.dy < 0 ? ['present', 'point_hi'] : ['present', 'point']);
  const entrance = false; // no empty first frames: the presenter is always on screen
  const g = [{ t: 0, pose: 'idle', x, mood: 'smile' }];
  const push = (t, pose, mood) => g.push({ t: +Math.max(t, g[g.length - 1].t + 0.35).toFixed(2), pose, mood });
  push(entrance ? 1.0 : Math.max(0.12, starts[0] - 0.2), sc.pose_a, sc.mouth);
  for (let k = 1; k < starts.length - 1; k++) push(starts[k] - 0.12, holdsBox ? sc.pose_a : mid[(k - 1) % 2], sc.mouth);
  push(starts.length >= 2 ? starts[starts.length - 1] - 0.25 : dur * 0.55, sc.pose_b, endMouth);
  return { x0: entrance ? -150 : x, gest: g, hasProps };
}

/** Camera shot list: cut on every sentence start (and mid-way through long sentences) between wide, face close-up and prop close-up. */
function shotsFor(i, sc, words, hasProps, verdictSent, closeUps) {
  const ws = sc.narration.split(/\s+/).filter(Boolean);
  const cuts = []; // word indexes where a new shot may start, with sentence number
  let sIdx = 0, first = true, runLen = 0;
  ws.forEach((w, idx) => {
    if (first) { cuts.push({ idx, s: sIdx }); first = false; runLen = 0; }
    else if (runLen === 7 && ws.length - idx > 5 && !/[.!?]["”']?$/.test(ws[idx - 1])) cuts.push({ idx, s: sIdx, mid: true });
    runLen++;
    if (/[.!?]["”']?$/.test(w)) { first = true; sIdx++; }
  });
  const seq = closeUps ? (hasProps ? ['face', 'prop', 'face', 'face', 'prop', 'wide'] : ['face', 'low', 'face', 'face', 'low', 'wide']) : hasProps ? ['face', 'prop', 'far', 'face', 'prop', 'wide'] : ['face', 'low', 'far', 'face', 'low', 'wide'];
  const shots = [{ t: 0, cam: 'wide' }];
  let n = 0;
  let hookEnd = 0;
  if (i === 0) {
    // hook: show the full set-up first, punch-zoom onto the presenter while he drops the hook, then pull back out
    const hi = ws.findIndex((w) => /[.!?]["”']?$/.test(w));
    const lastIdx = Math.min(words.length - 1, hi < 0 ? ws.length - 1 : hi);
    const firstT = words[0][1];
    const tIn = +Math.max(0.45, firstT - 0.28).toFixed(2);
    hookEnd = +Math.max(tIn + 1.1, words[lastIdx][2] + 0.1).toFixed(2);
    shots.push({ t: tIn, cam: 'hookface', dur: 0.16, punch: 0.12 });
    shots.push({ t: hookEnd, cam: 'wide', dur: 0.26, punch: 0.05 });
  }
  cuts.forEach((c, k) => {
    if (k === 0) return;
    const t = +Math.max(0.5, words[Math.min(c.idx, words.length - 1)][1] - 0.05).toFixed(2);
    if (t <= Math.max(hookEnd, shots[shots.length - 1].t) + 0.9) return;
    const cam = c.s === verdictSent && !c.mid ? 'wide' : seq[n % seq.length];
    shots.push({ t, cam });
    n++;
  });
  return shots;
}

const pick = (a) => a[Math.floor(Math.random() * a.length)];

/** Style hints from the weekly research (data/lane_playbook.json style_notes): more face close-ups when the top Shorts use faces/characters. */
function playbookStyle() {
  try {
    const pb = U.readJson(path.join(U.DATA_DIR, 'lane_playbook.json'), null);
    const t = String((pb && pb.insights && pb.insights.style_notes) || '').toLowerCase();
    return { bright: /bright|high.?contrast|vibrant|colou?rful/.test(t), close: /face|character|close/.test(t) };
  } catch (_) { return { bright: false, close: false }; }
}

async function buildSpec(plan, workDir, channel) {
  channel = channel || {};
  const chName = String(channel.title || 'us').replace(/[^\p{L}\p{N} '&.-]/gu, ' ').replace(/\s+/g, ' ').trim() || 'us';
  const chHandle = String(channel.handle || '').trim();
  U.ensureDir(workDir);
  const scenes = [];
  const durs = [];
  const files = [];
  const leads = [];
  const PB = playbookStyle();
  const basePool = BASES; // teal/amber/crimson stay reserved for verdict scenes
  const bases = [pick(basePool)];
  bases.push(pick(basePool.filter((b) => b !== bases[0])));
  const bgStart = Math.floor(Math.random() * 5);
  const bdStyle = pick(BD_STYLES);
  let prevBg = bases[0], prevTrans = '';
  const all = plan.scenes.map((x) => Object.assign({}, x));
  all.push({ heading: '', narration: pick(OUTROS).replace('{n}', chName), verdict: 'none', pose_a: 'point_up', pose_b: 'celebrate', mouth: 'smile', props: [], isOutro: true });
  let brollLeft = 2; // at most 2 photo inserts per video
  let iconsLeft = 3; // at most 3 free-SVG icon cards per video (scenes that would otherwise have nothing on the board)
  for (let i = 0; i < all.length; i++) {
    const sc = all[i];
    const isLast = false;
    const f = path.join(workDir, `lane_v${i}.mp3`);
    await Audio.speak(speakable(sc.narration), f, VOICE);
    // per clip: cut leading/trailing silence and cap long pauses, then cartoon pitch-up at constant speed + punchy compression
    const proc = path.join(workDir, `lane_p${i}.wav`);
    const chain = `silenceremove=start_periods=1:start_duration=0:start_threshold=-45dB:stop_periods=-1:stop_duration=0.3:stop_threshold=-45dB:stop_silence=0.12,aresample=44100,asetrate=${Math.round(44100 * PITCH_UP)},aresample=44100,atempo=${(1 / PITCH_UP).toFixed(4)},acompressor=threshold=-21dB:ratio=3.5:attack=4:release=70:makeup=4,equalizer=f=3200:t=q:w=1.1:g=3,equalizer=f=140:t=q:w=1:g=2,aformat=sample_fmts=s16:channel_layouts=mono`;
    U.ffmpeg(['-i', f, '-af', chain, '-ar', '44100', '-ac', '1', proc]);
    const d = U.duration(proc);
    if (!d || d < 1.2) throw new Error(`Voice-over for scene ${i + 1} is too short (${d}s).`);
    const lead = i === 0 ? [0.8, 1.0, 1.3][Math.floor(Math.random() * 3)] : LEAD; // hook: show the set-up a moment before he speaks
    const dur = +(lead + d + TAIL).toFixed(2);
    files.push(proc);
    durs.push(dur);
    leads.push(lead);
    const words = wordTimes(sc.narration, lead, d);
    let photoFile = '';
    if (brollLeft > 0 && i > 0 && !sc.isOutro && (sc.props || []).length === 0 && !sc.amount && Math.random() < 0.6) {
      photoFile = await Broll.fetchPhoto(`${(plan.hustles || [])[0] || plan.topic} ${sc.heading || ''}`.trim(), path.join(workDir, `broll_${i}.jpg`));
      if (photoFile) { brollLeft--; sc.props = (sc.props || []).concat([{ kind: 'photo' }]); }
    }
    let iconRef = '';
    if (!photoFile && iconsLeft > 0 && i > 0 && !sc.isOutro && (sc.props || []).length === 0 && !sc.amount && Math.random() < 0.7) {
      iconRef = await Icons.iconFor(`${sc.heading || ''} ${sc.narration}`, path.join(workDir, `icon_${i}.svg`));
      if (iconRef) { iconsLeft--; sc.props = (sc.props || []).concat([{ kind: 'icon' }]); }
    }
    const hasBoard = i > 0 && !sc.isOutro && ((sc.props || []).length > 0 || !!sc.amount);
    const side = hasBoard && Math.random() < 0.5 ? -1 : 1;
    const bdc = hasBoard ? { side, dy: pick([-100, 0, 60]) } : null;
    const gp = gestFor(i, sc, dur, words, bdc);
    const shiftP = (p) => (bdc && p.x !== undefined ? Object.assign({}, p, { x: p.x + (side < 0 ? -310 : 0), y: p.y + bdc.dy }) : p);
    const entry = { dur, title: sc.heading, words, bg: sc.verdict === 'legal' ? 'teal' : BAD.includes(sc.verdict) ? 'crimson' : sc.verdict === 'depends' ? 'amber' : bases[i % 2], actors: [{ x0: gp.x0, gest: gp.gest }], props: layoutProps(sc, dur, isLast).concat(photoFile ? [{ kind: 'photo', file: photoFile, t: 0.7, x: 695, y: 950 }] : []).concat(iconRef ? [{ kind: 'icon', ref: iconRef, t: 0.7, x: 695, y: 940 }] : []).map(shiftP), board: i > 0 && gp.hasProps, tie: TIE, bgv: (bgStart + i) % 5, prev_bg: prevBg };
    if (bdc) {
      const out = dur > 3.4 && Math.random() < 0.55 ? +(dur - 0.55).toFixed(2) : null; // swoosh out near the end of some scenes
      entry.bd = { style: bdStyle, dx: side < 0 ? -310 : 0, dy: bdc.dy, out };
      if (side < 0) entry.face = -1;
    }
    if (i > 0) {
      const opts = TRANS.filter((t) => t !== prevTrans);
      entry.tin = opts[Math.floor(Math.random() * opts.length)];
      prevTrans = entry.tin;
      if (Math.random() < 0.6) entry.walk = 1.0; // presenter walks in place while the scenery scrolls past
    }
    prevBg = entry.bg;
    if (MONEY_RE.test(sc.narration + ' ' + (sc.heading || '')) || sc.amount) entry.money = true;
    if (sc.num) entry.num = sc.num;
    if (sc.isOutro) {
      entry.bg = pick(OUTRO_BG);
      entry.bgv = 0;
      entry.board = false;
      entry.money = false;
      entry.outro = { t: 0.3, word1: 'FOLLOW', word2: pick(['FOR MORE', 'FOR MORE', 'FOR PART 2', 'DON\'T MISS OUT']), handle: chHandle || chName, pill: pick(PILLS) };
    }
    let vi = -1;
    if (sc.verdict !== 'none') {
      const sents = sc.narration.trim().match(/[^.!?]+[.!?]+["”']?/g) || [sc.narration];
      vi = sents.length - 1;
      while (vi > 0 && !/(legal|illegal|fraud|scam|risk|depends|varies|fine|safe|allowed|against the law|crime)/i.test(sents[vi])) vi--;
      const nBefore = sents.slice(0, vi).join(' ').split(/\s+/).filter(Boolean).length;
      const t = Math.min(dur - 0.9, (words[Math.max(0, Math.min(words.length - 1, nBefore))][1]) + 0.1);
      entry.stamp = { t: +Math.max(1.4, t).toFixed(2), kind: sc.verdict, x: entry.face === -1 ? 760 : 320, y: 1165, scale: 0.5 };
    }
    entry.shots = sc.isOutro ? [{ t: 0, cam: 'wide' }] : shotsFor(i, sc, words, gp.hasProps, vi, PB.close);
    if (entry.bd && entry.bd.out) entry.shots.forEach((sh) => { if (sh.cam === 'prop' && sh.t >= entry.bd.out - 0.2) sh.cam = 'wide'; });
    scenes.push(entry);
  }
  const total = durs.reduce((a, b) => a + b, 0);
  if (total > 100) throw new Error(`Video would be ${total.toFixed(1)}s. Plan too long.`);
  // one voice track: each clip delayed by LEAD and padded to its scene length
  const inputs = [];
  files.forEach((f) => inputs.push('-i', f));
  const fc = files.map((_, i) => `[${i}:a]aformat=sample_fmts=fltp:channel_layouts=mono,adelay=${Math.round(leads[i] * 1000)},apad=whole_dur=${durs[i]},atrim=0:${durs[i]}[a${i}]`).join(';') + ';' + files.map((_, i) => `[a${i}]`).join('') + `concat=n=${files.length}:v=0:a=1[o]`;
  const voice = path.join(workDir, 'lane_voice.wav');
  U.ffmpeg(inputs.concat(['-filter_complex', fc, '-map', '[o]', '-ar', '44100', '-c:a', 'pcm_s16le', voice]));
  return { spec: { scenes }, voice, total };
}

module.exports = { buildSpec };
