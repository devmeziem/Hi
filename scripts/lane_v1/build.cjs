'use strict';
/** Turns an approved plan into: per-scene voice-over, one voice track, and the renderer spec (stickman.py). */
const fs = require('fs');
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const Audio = require('../stoic_v2/audio.cjs');
const { lastSentence } = require('./plan.cjs');

const VOICE = { voice: process.env.LANE_VOICE || 'en-US-ChristopherNeural', rate: process.env.LANE_RATE || '+4%', pitch: process.env.LANE_PITCH || '+0Hz' };
const LEAD = 0.3; // silence before the voice in each scene
const TAIL = 0.65; // breathing room after the voice
const BAD = ['illegal', 'scam', 'risky'];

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

function layoutProps(sc, dur) {
  const kinds = sc.props || [];
  const out = [];
  const t0 = 0.7;
  const bubble = kinds.find((p) => p.kind === 'bubble');
  const chart = kinds.some((p) => p.kind === 'chart');
  const prim = kinds.find((p) => ['laptop', 'phone', 'box', 'card', 'bill', 'coin'].includes(p.kind));
  const holds = sc.pose_a === 'hold' || sc.pose_b === 'hold';
  const y = bubble ? 990 : 950;
  if (chart && prim) {
    out.push({ kind: 'chart', t: t0 + 0.5, x: 770, y: 800, s: 0.7 });
    out.push({ kind: prim.kind, t: t0, x: 770, y: 960, s: 1.0 });
  } else if (chart) {
    out.push({ kind: 'chart', t: t0, x: 770, y: 900, s: 0.9 });
  } else if (prim) {
    if (prim.kind === 'box' && holds) out.push({ kind: 'box', t: t0, attach: 'rHand', s: 0.8 });
    else out.push({ kind: prim.kind, t: t0, x: 770, y: prim.kind === 'phone' ? y - 20 : y, s: prim.kind === 'phone' ? 1.1 : 1.0 });
  }
  if (bubble) out.push({ kind: 'bubble', t: t0 + 0.5, x: 770, y: 760, text: bubble.text, tail: 'left' });
  kinds.filter((p) => p.kind === 'warning' || p.kind === 'siren').forEach((a, i) => out.push({ kind: a.kind, t: +(dur * 0.35 + i * 0.3).toFixed(2), x: a.kind === 'siren' ? 640 : 800, y: 1020, s: 0.9 }));
  if (sc.amount) out.push({ kind: 'counter', t: 1.4, x: 770, y: 1130, from: 0, to: sc.amount.to, prefix: sc.amount.prefix, suffix: sc.amount.suffix || '', size: 84 });
  return out;
}

function trackFor(i, sc, dur) {
  const x = i === 0 ? 540 : 330;
  const endMouth = sc.verdict === 'legal' ? 'smile' : BAD.includes(sc.verdict) ? 'frown' : sc.verdict === 'depends' ? 'flat' : sc.mouth;
  const entrance = i === 1;
  const mid = Math.min(dur - 0.4, Math.max(entrance ? 2.2 : 1.6, dur * 0.55));
  const k = [];
  if (entrance) {
    k.push({ t: 0, pose: 'idle', x: -150, walk: true, mouth: 'smile' });
    k.push({ t: 1.0, pose: sc.pose_a, x, mouth: sc.mouth });
  } else {
    k.push({ t: 0, pose: 'idle', x, mouth: 'smile' });
    k.push({ t: 0.5, pose: sc.pose_a, x, mouth: sc.mouth });
  }
  k.push({ t: +mid.toFixed(2), pose: sc.pose_b, x, mouth: endMouth });
  k.push({ t: +dur.toFixed(2), pose: sc.pose_b, x, mouth: endMouth });
  return k;
}

async function buildSpec(plan, workDir) {
  U.ensureDir(workDir);
  const scenes = [];
  const durs = [];
  const files = [];
  for (let i = 0; i < plan.scenes.length; i++) {
    const sc = plan.scenes[i];
    const f = path.join(workDir, `lane_v${i}.mp3`);
    await Audio.speak(sc.narration, f, VOICE);
    const d = U.duration(f);
    if (!d || d < 1.5) throw new Error(`Voice-over for scene ${i + 1} is too short (${d}s).`);
    const dur = +(LEAD + d + TAIL).toFixed(2);
    files.push(f);
    durs.push(dur);
    const words = wordTimes(sc.narration, LEAD, d);
    const entry = { dur, title: sc.heading, words, bg: i % 2 ? 'dots' : 'grid', actors: [{ track: trackFor(i, sc, dur) }], props: layoutProps(sc, dur) };
    if (sc.num) entry.num = sc.num;
    if (sc.verdict !== 'none') {
      const sents = sc.narration.trim().match(/[^.!?]+[.!?]+["”']?/g) || [sc.narration];
      let vi = sents.length - 1;
      while (vi > 0 && !/(legal|illegal|fraud|scam|risk|depends|varies|fine|safe|allowed|against the law|crime)/i.test(sents[vi])) vi--;
      const nBefore = sents.slice(0, vi).join(' ').split(/\s+/).filter(Boolean).length;
      const t = Math.min(dur - 0.9, (words[Math.max(0, Math.min(words.length - 1, nBefore))][1]) + 0.1);
      entry.stamp = { t: +Math.max(1.4, t).toFixed(2), kind: sc.verdict };
    }
    scenes.push(entry);
  }
  const total = durs.reduce((a, b) => a + b, 0);
  if (total > 59) throw new Error(`Video would be ${total.toFixed(1)}s (Shorts limit is 60s). Plan too long.`);
  // one voice track: each clip delayed by LEAD and padded to its scene length
  const inputs = [];
  files.forEach((f) => inputs.push('-i', f));
  const fc = files.map((_, i) => `[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=mono,adelay=${Math.round(LEAD * 1000)},apad=whole_dur=${durs[i]},atrim=0:${durs[i]}[a${i}]`).join(';') + ';' + files.map((_, i) => `[a${i}]`).join('') + `concat=n=${files.length}:v=0:a=1[o]`;
  const voice = path.join(workDir, 'lane_voice.wav');
  U.ffmpeg(inputs.concat(['-filter_complex', fc, '-map', '[o]', '-ar', '44100', '-c:a', 'pcm_s16le', voice]));
  return { spec: { scenes }, voice, total };
}

module.exports = { buildSpec };
