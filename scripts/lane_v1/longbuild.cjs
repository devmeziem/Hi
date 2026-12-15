'use strict';
/** Turns a long plan into voice-over (per beat), one voice track, a looping music bed and the lane_long.py spec. */
const fs = require('fs');
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const Audio = require('../stoic_v2/audio.cjs');
const Icons = require('./icons.cjs');

const VOICE = { voice: process.env.LANE_VOICE || 'en-US-ChristopherNeural', rate: process.env.LANE_RATE || '+10%', pitch: process.env.LANE_PITCH || '+8Hz' };
const PITCH_UP = Math.min(1.3, Math.max(1.0, parseFloat(process.env.LANE_PITCHUP || '1.13')));
const LEAD = 0.25, TAIL = 0.35, CARD = 2.6;
const BASES = ['indigo', 'navy', 'plum', 'forest', 'wine', 'teal'];
const BAD = ['illegal', 'scam', 'risky'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const TIE = Math.random() < 0.5 ? 'tie' : 'bow';

function speakable(t) {
  return String(t)
    .replace(/\$\s?(\d[\d,]*(?:\.\d+)?)(?:\s?([kKmM])\b)?/g, (m, n, u) => { const num = n.replace(/,/g, ''); const unit = u ? (/k/i.test(u) ? ' thousand' : ' million') : ''; return `${n}${unit} ${num === '1' && !u ? 'dollar' : 'dollars'}`; })
    .replace(/(\d)\s?%/g, '$1 percent').replace(/~\s?/g, 'about ').replace(/\s+/g, ' ').trim();
}

function wordTimes(narr, start, d) {
  const ws = narr.split(/\s+/).filter(Boolean);
  const wts = ws.map((w) => w.length + 2);
  const tot = wts.reduce((a, b) => a + b, 0);
  let cur = start;
  return ws.map((w, i) => { const dt = (d * wts[i]) / tot; const r = [w, +cur.toFixed(3), +(cur + dt).toFixed(3)]; cur += dt; return r; });
}

function gest(narr, words, beat, chIdx) {
  const starts = [];
  let first = true;
  narr.split(/\s+/).filter(Boolean).forEach((w, i) => { if (first) { starts.push(words[Math.min(i, words.length - 1)][1]); first = false; } if (/[.!?]["”']?$/.test(w)) first = true; });
  const cyc = beat.pose ? [beat.pose, 'present', 'point'] : ['present', 'point', 'think', 'present', 'point_up', 'shrug'];
  const end = beat.verdict === 'legal' ? 'smile' : BAD.includes(beat.verdict) ? 'frown' : beat.verdict === 'depends' ? 'flat' : 'smile';
  const g = [{ t: 0, pose: 'idle', x: 300, mood: 'smile' }];
  const off = Math.floor(Math.random() * cyc.length);
  starts.forEach((t, k) => {
    const last = k === starts.length - 1 && starts.length > 1;
    g.push({ t: +Math.max(t - 0.15, g[g.length - 1].t + 0.4).toFixed(2), pose: cyc[(off + k) % cyc.length], mood: last ? end : 'smile' });
  });
  return g;
}

async function tts(text, base, minDur) {
  const f = base + '.mp3', proc = base + '.wav';
  await Audio.speak(speakable(text), f, VOICE);
  const chain = `silenceremove=start_periods=1:start_duration=0:start_threshold=-45dB:stop_periods=-1:stop_duration=0.35:stop_threshold=-45dB:stop_silence=0.14,aresample=44100,asetrate=${Math.round(44100 * PITCH_UP)},aresample=44100,atempo=${(1 / PITCH_UP).toFixed(4)},acompressor=threshold=-21dB:ratio=3:attack=4:release=70:makeup=3,aformat=sample_fmts=s16:channel_layouts=mono`;
  U.ffmpeg(['-i', f, '-af', chain, '-ar', '44100', '-ac', '1', proc]);
  const d = U.duration(proc);
  if (!d || d < (minDur || 1.2)) throw new Error('voice clip too short: ' + text.slice(0, 40));
  try { fs.unlinkSync(f); } catch (_) {}
  return { proc, d };
}

async function buildLong(plan, workDir, channel) {
  U.ensureDir(workDir);
  const chName = String(channel.title || 'us').replace(/[^\p{L}\p{N} '&.-]/gu, ' ').replace(/\s+/g, ' ').trim() || 'us';
  const scenes = [], clips = [], chapters = [];
  const bases = U.shuffle(BASES);
  let t = 0, bi = 0, iconCache = {};
  const addClip = (file, dur, lead) => clips.push({ file, dur, lead });
  const silence = (dur, name) => { const f = path.join(workDir, name); U.ffmpeg(['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', String(dur), '-c:a', 'pcm_s16le', f]); return f; };
  for (let ci = 0; ci < plan.chapters.length; ci++) {
    const ch = plan.chapters[ci];
    const bg = bases[ci % bases.length];
    chapters.push({ title: ch.title, t });
    if (ci > 0) {
      scenes.push({ kind: 'card', dur: CARD, bg, title: ch.title, eyebrow: ch.eyebrow || '', num: plan.ranked ? ci : null, words: [] });
      addClip(silence(CARD, `card_${ci}.wav`), CARD, 0);
      t += CARD;
    }
    for (let bj = 0; bj < ch.beats.length; bj++) {
      const b = ch.beats[bj];
      const { proc, d } = await tts(b.narration, path.join(workDir, `b_${ci}_${bj}`));
      const dur = +(LEAD + d + TAIL).toFixed(2);
      const words = wordTimes(b.narration, LEAD, d);
      const vis = Object.assign({}, b.vis);
      if (vis.type === 'icon') {
        const key = vis.kw || vis.heading;
        if (!iconCache[key]) iconCache[key] = await Icons.iconFor(`${vis.heading} ${vis.caption || ''} ${vis.kw || ''}`, path.join(workDir, `icon_${ci}_${bj}.svg`));
        vis.ref = iconCache[key] || 'builtin:coin';
      }
      const sc = { kind: 'beat', dur, bg, tie: TIE, vis, verdict: b.verdict, vt: Math.min(dur - 1, Math.max(1.5, words[Math.floor(words.length * 0.6)][1])), words, actors: [{ x0: 300, gest: gest(b.narration, words, b, ci) }] };
      scenes.push(sc);
      addClip(proc, dur, LEAD);
      t += dur;
    }
  }
  // outro: follow line
  const outro = `That is it for this one. Follow ${chName} for more explainers like this.`;
  const o = await tts(outro, path.join(workDir, 'b_outro'));
  const od = +(LEAD + o.d + 0.8).toFixed(2);
  scenes.push({ kind: 'beat', dur: od, bg: 'black', tie: TIE, vis: { type: 'cta', heading: 'FOLLOW FOR MORE', handle: channel.handle || chName }, verdict: 'none', vt: 99, words: wordTimes(outro, LEAD, o.d), actors: [{ x0: 300, gest: [{ t: 0, pose: 'idle', x: 300, mood: 'smile' }, { t: 0.5, pose: 'point_up', mood: 'smile' }, { t: 2.6, pose: 'celebrate', mood: 'smile' }] }] });
  addClip(o.proc, od, LEAD);
  t += od;
  // one voice track: concat demuxer of per-clip wavs, each delayed by its lead and padded to its scene length
  const list = [];
  clips.forEach((c, i) => {
    const f = path.join(workDir, `seg_${i}.wav`);
    U.ffmpeg(['-i', c.file, '-af', `adelay=${Math.round(c.lead * 1000)},apad=whole_dur=${c.dur},atrim=0:${c.dur}`, '-ar', '44100', '-ac', '1', '-c:a', 'pcm_s16le', f]);
    list.push(`file '${f.replace(/'/g, "'\\''")}'`);
  });
  const lf = path.join(workDir, 'voice_list.txt');
  fs.writeFileSync(lf, list.join('\n') + '\n');
  const voice = path.join(workDir, 'long_voice.wav');
  U.ffmpeg(['-f', 'concat', '-safe', '0', '-i', lf, '-c:a', 'pcm_s16le', voice]);
  let bed = path.join(workDir, 'long_bed.wav');
  const custom = path.join(U.DATA_DIR, 'long_bed.mp3'); // your own music bed: upload it to data/long_bed.mp3 and it is used (looped) instead of the built-in one
  const picked = require('./beds.cjs').pick('fin_long'); // own tracks in data/beds/fin_long, else a freshly generated rising track
  if (picked) bed = picked.path;
  else if (fs.existsSync(custom) && fs.statSync(custom).size > 50000) bed = custom;
  else Audio.makeLongBed(bed, Math.min(t + 5, 240), Math.floor(Math.random() * 6)); // looped by the renderer
  return { spec: { scenes }, voice, bed, total: t, chapters };
}

module.exports = { buildLong };
