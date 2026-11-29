'use strict';
/**
 * Audio: original synthesized ambient beds (no copyright claims possible) + Edge TTS voice-over.
 * Beds are built from ffmpeg synth: warm pad + slow air + soft piano-style plucks + a deep sub "hit".
 */
const fs = require('fs');
const path = require('path');
const U = require('./util.cjs');

const MINOR3 = 1.18921;
const FIFTH = 1.49831;
const PRESETS = [
  { name: 'Dusk', root: 110.0, notes: [1, 1.5, 1.18921, 2, 1.5, 1.18921], lp: 1200, echo: '0.8:0.88:70|1300:0.45|0.3' },
  { name: 'Stone', root: 98.0, notes: [1, 1.18921, 1.49831, 1.18921, 2, 1.49831], lp: 1000, echo: '0.8:0.9:90|1700:0.4|0.28' },
  { name: 'Ember', root: 130.81, notes: [1, 1.49831, 2, 1.49831, 1.18921, 1], lp: 1400, echo: '0.8:0.86:60|1100:0.42|0.3' },
  { name: 'Tide', root: 87.31, notes: [1.49831, 1, 1.18921, 1.49831, 2, 1.18921], lp: 1100, echo: '0.8:0.9:80|1500:0.45|0.3' },
  { name: 'Ash', root: 123.47, notes: [1, 1.18921, 1, 1.49831, 1.18921, 2], lp: 1300, echo: '0.8:0.88:75|1400:0.4|0.3' },
  { name: 'Night', root: 103.83, notes: [1, 2, 1.49831, 1.18921, 1.49831, 1], lp: 950, echo: '0.8:0.9:100|1800:0.42|0.28' }
];

/**
 * Build an ambient bed WAV (stereo, 44.1 kHz).
 * opts: { impact: true|false, plucks: true|false }
 */
function makeBed(out, seconds, presetIdx, opts) {
  opts = opts || {};
  const p = PRESETS[Math.abs(presetIdx || 0) % PRESETS.length];
  const d = Math.max(2, seconds).toFixed(2);
  const inputs = [];
  const chains = [];
  const labels = [];
  let n = 0;
  const add = (spec) => {
    inputs.push('-f', 'lavfi', '-i', spec);
    return n++;
  };

  // warm pad: root, minor third, fifth, sub-octave
  const pad = [p.root, p.root * MINOR3, p.root * FIFTH, p.root / 2].map((f) => add(`sine=f=${f.toFixed(2)}:d=${d}:sample_rate=44100`));
  chains.push(`${pad.map((i) => `[${i}]`).join('')}amix=inputs=4:normalize=0,volume=0.30,tremolo=f=0.18:d=0.45,lowpass=f=${p.lp},aecho=${p.echo}[pad]`);
  labels.push('[pad]');

  // slow air
  const air = add(`anoisesrc=d=${d}:c=pink:r=44100:a=0.08`);
  chains.push(`[${air}]highpass=f=300,lowpass=f=2400,tremolo=f=0.11:d=0.6,volume=0.35[air]`);
  labels.push('[air]');

  // soft piano-style plucks
  if (opts.plucks !== false) {
    const step = 2.4;
    const count = Math.min(14, Math.max(0, Math.floor((seconds - 1.2) / step)));
    for (let k = 0; k < count; k++) {
      const f = (p.root * 2 * p.notes[k % p.notes.length]).toFixed(2);
      const idx = add(`aevalsrc=0.30*(sin(2*PI*${f}*t)+0.35*sin(4*PI*${f}*t)+0.12*sin(6*PI*${f}*t))*exp(-2.4*t):d=3.2:s=44100`);
      const ms = Math.round((0.9 + k * step) * 1000);
      chains.push(`[${idx}]adelay=${ms}:all=1,volume=0.9,aecho=0.8:0.85:180|420:0.35|0.22[pl${k}]`);
      labels.push(`[pl${k}]`);
    }
  }

  // deep sub hit with a falling pitch
  if (opts.impact !== false) {
    const imp = add('aevalsrc=0.9*sin(2*PI*(58-20*t)*t)*exp(-2.6*t):d=2.4:s=44100');
    chains.push(`[${imp}]adelay=350:all=1,lowpass=f=140,volume=1.6[imp]`);
    labels.push('[imp]');
  }

  const fadeOutAt = Math.max(0.5, seconds - 0.9).toFixed(2);
  chains.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:duration=longest,aformat=channel_layouts=stereo,alimiter=limit=0.9,atrim=0:${d},afade=t=in:st=0:d=0.6,afade=t=out:st=${fadeOutAt}:d=0.9[out]`);

  U.ffmpeg(inputs.concat(['-filter_complex', chains.join(';'), '-map', '[out]', '-ar', '44100', '-c:a', 'pcm_s16le', out]));
  return { path: out, name: p.name };
}

/** Longer bed for long-form: build a 36s loop and repeat it. */
function makeLongBed(out, seconds, presetIdx) {
  const loop = out.replace(/\.wav$/, '_loop.wav');
  makeBed(loop, 36, presetIdx, { impact: false });
  U.ffmpeg(['-stream_loop', '-1', '-i', loop, '-t', seconds.toFixed(2), '-af', `afade=t=in:st=0:d=2,afade=t=out:st=${Math.max(1, seconds - 4).toFixed(2)}:d=4`, '-ar', '44100', '-c:a', 'pcm_s16le', out]);
  return { path: out };
}

/* ------------------------------ voice-over ------------------------------ */

function toneStub(text, out) {
  const secs = Math.max(1.2, U.words(text).length * 0.36 + 0.4);
  U.ffmpeg(['-f', 'lavfi', '-i', `sine=f=170:d=${secs.toFixed(2)}`, '-af', 'volume=0.25', '-ar', '24000', out]);
}

/** Synthesize one piece of narration with Edge TTS (free). Retries; throws if it cannot. */
async function speak(text, out, opts) {
  opts = opts || {};
  const clean = String(text).replace(/\s+/g, ' ').replace(/[“”]/g, '"').trim();
  if (!clean) throw new Error('empty narration');
  if (U.offline()) {
    toneStub(clean, out);
    return out;
  }
  const voice = opts.voice || process.env.STOIC_VOICE || 'en-US-AndrewNeural';
  const rate = opts.rate || process.env.STOIC_RATE || '-6%';
  const pitch = opts.pitch || process.env.STOIC_PITCH || '-6Hz';
  const base = ['--voice', voice, `--rate=${rate}`, `--pitch=${pitch}`, `--text=${clean}`, '--write-media', out];
  const attempts = [['edge-tts', base], ['python3', ['-m', 'edge_tts'].concat(base)], ['python', ['-m', 'edge_tts'].concat(base)]];
  let lastErr;
  for (let round = 0; round < 3; round++) {
    for (const [cmd, args] of attempts) {
      try {
        U.run(cmd, args, { timeout: 120000 });
        if (U.fileOk(out, 1500)) return out;
      } catch (e) {
        lastErr = e;
      }
    }
    await U.sleep(2000 * (round + 1));
  }
  throw new Error('Edge TTS failed: ' + (lastErr ? String(lastErr.message).slice(0, 200) : 'unknown'));
}

/** Narrate long text by splitting at sentence ends (Edge TTS handles ~1000 chars comfortably). */
async function speakLong(text, outWav, workDir, tag) {
  const sentences = String(text).replace(/\s+/g, ' ').match(/[^.!?]+[.!?]+["”']?|[^.!?]+$/g) || [String(text)];
  const pieces = [];
  let cur = '';
  sentences.forEach((s) => {
    if ((cur + ' ' + s).length > 850 && cur) {
      pieces.push(cur.trim());
      cur = s;
    } else cur += ' ' + s;
  });
  if (cur.trim()) pieces.push(cur.trim());
  const files = [];
  for (let i = 0; i < pieces.length; i++) {
    const f = path.join(workDir, `${tag}_p${i}.mp3`);
    await speak(pieces[i], f);
    files.push(f);
  }
  const inputs = [];
  files.forEach((f) => inputs.push('-i', f));
  const fc = files.map((_, i) => `[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`).join(';') + ';' + files.map((_, i) => `[a${i}]`).join('') + `concat=n=${files.length}:v=0:a=1[o]`;
  U.ffmpeg(inputs.concat(['-filter_complex', fc, '-map', '[o]', '-c:a', 'pcm_s16le', outWav]));
  return outWav;
}

module.exports = { PRESETS, makeBed, makeLongBed, speak, speakLong };
