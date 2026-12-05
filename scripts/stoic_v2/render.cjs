'use strict';
/**
 * Rendering: kinetic typography (ASS subtitles), cinematic Ken Burns + grade + grain, thumbnails.
 * All ffmpeg calls go through util.ffmpeg (argument arrays, no shell).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const U = require('./util.cjs');
const AI = require('./ai.cjs');

const SERIF = process.env.STOIC_FONT || 'DejaVu Serif';
const SANS = process.env.STOIC_FONT_SANS || 'DejaVu Sans';
const GOLD = '&H42B9F5&'; // #F5B942 in ASS BGR
const WHITE = '&HFFFFFF&';
const MUTED = '&HD2D2D2&';

/* ------------------------------ tiny PNG writer (for gradient scrims) ------------------------------ */

const CRC = (() => {
  const t = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function pngRGBA(w, h, fn) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const px = fn(x, y);
      const o = y * (w * 4 + 1) + 1 + x * 4;
      raw[o] = px[0]; raw[o + 1] = px[1]; raw[o + 2] = px[2]; raw[o + 3] = px[3];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** Vertical scrim: gentle darkening around the text band (centre = fraction of the height). Light at the edges. */
function scrimPng(out, h, center) {
  const c = center || 0.5;
  const buf = pngRGBA(4, h, (_x, y) => {
    const t = y / (h - 1);
    const bell = Math.exp(-Math.pow((t - c) / 0.2, 2));
    const edge = 0.08 + 0.16 * Math.min(1, Math.pow(Math.abs(t - c) * 2, 2));
    return [0, 0, 0, Math.round(255 * Math.min(0.62, edge + 0.36 * bell))];
  });
  fs.writeFileSync(out, buf);
  return out;
}
/** Horizontal scrim for thumbnails: dark on the left (text side). */
function sideScrimPng(out, w) {
  const buf = pngRGBA(w, 4, (x) => {
    const t = x / (w - 1);
    return [0, 0, 0, Math.round(255 * Math.max(0.04, 0.82 - 0.8 * t))];
  });
  fs.writeFileSync(out, buf);
  return out;
}

/* ------------------------------ ASS subtitles ------------------------------ */

function ts(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const x = s % 60;
  return `${h}:${String(m).padStart(2, '0')}:${x.toFixed(2).padStart(5, '0')}`;
}
const esc = (t) => String(t).replace(/[{}\\]/g, '').replace(/\r?\n/g, ' ');

/** events: [{t0,t1,style,text,layer}] with ABSOLUTE times. offset/len cut a window and shift it to 0. */
function assDoc(w, h, events, offset, len) {
  const off = offset || 0;
  const end = len ? off + len : Infinity;
  const body = events
    .filter((e) => e.t1 > off && e.t0 < end)
    .map((e) => `Dialogue: ${e.layer || 0},${ts(Math.max(0, e.t0 - off))},${ts(Math.min(e.t1, end) - off)},${e.style || 'Q'},,0,0,0,,${e.text}`)
    .join('\n');
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${w}
PlayResY: ${h}
ScaledBorderAndShadow: yes
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Q,${SERIF},64,&H00FFFFFF,&H000000FF,&H00000000,&H96000000,-1,0,0,0,100,100,0,0,1,3,3,5,60,60,60,1
Style: A,${SANS},40,&H00FFFFFF,&H000000FF,&H00000000,&H96000000,-1,0,0,0,100,100,3,0,1,2,2,5,60,60,60,1
Style: S,${SANS},30,&H00D2D2D2,&H000000FF,&H00000000,&H96000000,0,0,0,0,100,100,1,0,1,2,2,5,60,60,60,1
Style: K,${SANS},64,&H00FFFFFF,&H000000FF,&H00000000,&H96000000,-1,0,0,0,100,100,0,0,1,4,2,5,60,60,60,1
Style: C,${SANS},62,&H00FFFFFF,&H000000FF,&H00000000,&H96000000,-1,0,0,0,100,100,0,0,1,4,3,5,60,60,60,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${body}
`;
}

function wrap(text, maxChars) {
  const lines = [];
  let cur = '';
  String(text).split(/\s+/).forEach((w) => {
    if ((cur + ' ' + w).trim().length <= maxChars) cur = (cur + ' ' + w).trim();
    else {
      if (cur) lines.push(cur);
      cur = w;
    }
  });
  if (cur) lines.push(cur);
  return lines;
}

const STOP = new Set('about above after again against because before being between could doing during every further having itself myself other ought should their there these things those through under until where which while would your yours yourself'.split(' '));
const plain = (w) => w.toLowerCase().replace(/[^a-z']/g, '');

/** Words to colour gold: the LLM's picks if given, else the two longest meaningful words. */
function highlightSet(text, emphasis) {
  const set = new Set();
  (emphasis || []).forEach((e) => String(e).split(/\s+/).forEach((w) => plain(w) && set.add(plain(w))));
  if (set.size) return set;
  String(text)
    .split(/\s+/)
    .map(plain)
    .filter((w) => w.length >= 7 && !STOP.has(w))
    .sort((a, b) => b.length - a.length)
    .slice(0, 2)
    .forEach((w) => set.add(w));
  return set;
}

function paint(line, hl, accent) {
  const acc = accent || GOLD;
  return line
    .split(' ')
    .map((w) => (hl.has(plain(w)) && plain(w) ? `{\\c${acc}}${esc(w)}{\\c${WHITE}}` : esc(w)))
    .join(' ');
}

/**
 * The hero quote block (big serif lines revealing one by one + divider + author + source).
 * Text is SOLID (no opacity fades): lines slide up into place and stay until `end`.
 * o: {quote, authorName, source, cred, emphasis, start, end, reveal, authorAt, W, H, centerY, align:'center'|'left', accent}
 */
function heroEvents(o) {
  const W = o.W || 1080;
  const H = o.H || 1920;
  const acc = o.accent || GOLD;
  const left = o.align === 'left';
  const x = left ? 96 : W / 2;
  const an = left ? 4 : 5;
  const len = o.quote.length;
  const fsz = len <= 60 ? 80 : len <= 90 ? 70 : len <= 115 ? 62 : len <= 150 ? 54 : 48;
  const usable = W - (left ? 220 : 220);
  const lines = wrap(o.quote, Math.floor(usable / (fsz * 0.62)));
  const lh = Math.round(fsz * 1.3);
  const block = lines.length * lh;
  const top = Math.round((o.centerY || H * 0.47) - block / 2);
  const hl = highlightSet(o.quote, o.emphasis);
  const ev = [];
  const gap = Math.max(0.25, (o.reveal || 0.4 * lines.length) / lines.length);
  ev.push({ t0: o.start, t1: o.end, style: 'Q', text: `{\\an${an}\\pos(${x},${top - Math.round(fsz * 0.95)})\\fs${Math.round(fsz * 2.4)}\\c${acc}}“` });
  lines.forEach((l, i) => {
    const y = top + lh * i + Math.round(lh / 2);
    ev.push({ t0: o.start + 0.25 + i * gap, t1: o.end, style: 'Q', text: `{\\an${an}\\move(${x},${y + 34},${x},${y},0,320)\\fs${fsz}}${paint(l, hl, acc)}` });
  });
  const tAuth = Math.min(o.authorAt !== undefined ? o.authorAt : o.start + 0.25 + lines.length * gap + 0.15, o.end - 1.0);
  const dy = top + block + Math.round(fsz * 0.45);
  const dx0 = left ? x : x - 90;
  ev.push({ t0: tAuth, t1: o.end, style: 'Q', layer: 1, text: `{\\an7\\pos(0,0)\\p1\\bord0\\shad0\\c${acc}}m ${dx0} ${dy} l ${dx0 + 180} ${dy} l ${dx0 + 180} ${dy + 3} l ${dx0} ${dy + 3}` });
  ev.push({ t0: tAuth + 0.1, t1: o.end, style: 'A', text: `{\\an${an}\\pos(${x},${dy + 62})\\c${acc}}${esc(String(o.authorName).toUpperCase())}` });
  const sub = o.source || o.cred || '';
  if (sub) ev.push({ t0: tAuth + 0.25, t1: o.end, style: 'S', text: `{\\an${an}\\pos(${x},${dy + 112})}${esc(sub)}` });
  return ev;
}


/**
 * "Classic" quote block (the look of the channel that performed): bold white sans, centred, thick outline,
 * quote then "-Author". Fully solid for the whole duration: no reveal, no fade, no colour, no extras.
 * o: {quote, authorName, start, end, centerY, W, H}
 */
function classicEvents(o) {
  const W = o.W || 1080;
  const H = o.H || 1920;
  const len = o.quote.length;
  const fsz = len <= 60 ? 68 : len <= 90 ? 60 : len <= 120 ? 54 : len <= 160 ? 50 : 46;
  const lines = wrap(o.quote, Math.floor((W - 140) / (fsz * 0.64)));
  const lh = Math.round(fsz * 1.25);
  const block = lines.length * lh;
  const gap = Math.round(fsz * 0.9);
  const cy = o.centerY || Math.round(H * 0.52);
  const top = Math.round(cy - (block + gap + lh) / 2);
  const ev = lines.map((l, i) => ({ t0: o.start, t1: o.end, style: 'K', text: `{\\an5\\pos(${W / 2},${top + lh * i + Math.round(lh / 2)})\\fs${fsz}}${esc(l)}` }));
  ev.push({ t0: o.start, t1: o.end, style: 'K', text: `{\\an5\\pos(${W / 2},${top + block + gap + Math.round(lh / 2)})\\fs${Math.round(fsz * 0.92)}}-${esc(o.authorName)}` });
  return ev;
}

/** Spoken-caption chunks shown across [t0,t1], timed by text length. Font size auto-fits the width; no fades. */
function captionEvents(text, t0, t1, o) {
  o = o || {};
  const ws = String(text).split(/\s+/).filter(Boolean);
  const per = o.maxWords || 4;
  const maxChars = o.maxChars || 999;
  const chunks = [];
  let cur = [];
  ws.forEach((w) => {
    if (cur.length && (cur.length >= per || (cur.join(' ') + ' ' + w).length > maxChars)) {
      chunks.push(cur.join(' '));
      cur = [];
    }
    cur.push(w);
  });
  if (cur.length) chunks.push(cur.join(' '));
  const total = chunks.reduce((n, c) => n + c.length + 4, 0);
  let t = t0;
  const hl = o.plain ? new Set() : highlightSet(text, o.emphasis);
  const maxW = o.maxW || 940;
  return chunks.map((c) => {
    const shown = o.upper ? c.toUpperCase() : c;
    const k = o.upper ? 0.74 : 0.66;
    const fsz = Math.max(34, Math.min(o.fs || 66, Math.floor(maxW / (shown.length * k))));
    const dur = ((c.length + 4) / total) * (t1 - t0);
    const e = {
      t0: t,
      t1: t + dur,
      style: 'C',
      text: `{\\an${o.an || 2}\\pos(${o.x || 540},${o.y || 1400})\\fs${fsz}}${paint(shown, hl, o.accent)}`
    };
    t += dur;
    return e;
  });
}

/* ------------------------------ video building blocks ------------------------------ */

const GRADES = [
  'eq=contrast=1.1:saturation=0.9:brightness=0.03:gamma=1.15,colorbalance=rs=0.03:bs=-0.03',
  'hue=s=0,eq=contrast=1.25:brightness=0.03:gamma=1.2',
  'colorbalance=rs=-0.04:bs=0.08:gs=-0.02,eq=contrast=1.12:saturation=0.95:brightness=0.03:gamma=1.15',
  'eq=contrast=1.12:saturation=0.8:brightness=0.04:gamma=1.15,colorbalance=rs=0.05:gs=0.02:bs=-0.05'
];
const MOTIONS = ['push', 'pull', 'left', 'right'];

function kenBurns(w, h, frames, motion, grade, big) {
  const bw = Math.round(w * (big || 1.75));
  const bh = Math.round(h * (big || 1.75));
  let z = `1.0+0.13*on/${frames}`;
  let x = 'iw/2-(iw/zoom/2)';
  const y = '(ih-ih/zoom)*0.45';
  if (motion === 'pull') z = `1.13-0.13*on/${frames}`;
  if (motion === 'left') { z = '1.12'; x = `(iw-iw/zoom)*(1-on/${frames})`; }
  if (motion === 'right') { z = '1.12'; x = `(iw-iw/zoom)*(on/${frames})`; }
  return `crop=iw-16:ih-16,scale=${bw}:${bh}:force_original_aspect_ratio=increase,crop=${bw}:${bh},zoompan=z='${z}':x='${x}':y='${y}':d=${frames}:s=${w}x${h}:fps=30,${GRADES[Math.abs(grade || 0) % GRADES.length]},noise=alls=8:allf=t+u,format=yuv420p`;
}

const ENC = ['-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30'];

/** 5-second card (also used for any short single-scene video). */
function renderCard(o) {
  const frames = Math.round(o.dur * 30);
  const scrim = scrimPng(path.join(U.WORK_DIR, 'scrim_p.png'), 1920, o.centerFrac);
  const fc = [
    `[0:v]${kenBurns(1080, 1920, frames, o.motion, o.grade)}[bg]`,
    '[1:v]scale=1080:1920,format=rgba[sc]',
    `[bg][sc]overlay=0:0:format=auto,vignette=PI/3.5,fade=t=in:st=0:d=0.3,fade=t=out:st=${(o.dur - 0.4).toFixed(2)}:d=0.4,subtitles=filename='${U.filterPath(o.ass)}',format=yuv420p[v]`
  ].join(';');
  U.ffmpeg(['-i', o.img, '-loop', '1', '-framerate', '30', '-t', String(o.dur), '-i', scrim, '-i', o.bed, '-filter_complex', fc, '-map', '[v]', '-map', '2:a', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=7,aresample=44100']
    .concat(ENC, ['-crf', '19', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-t', String(o.dur), o.out]));
  return o.out;
}

/** Listicle short: N scenes (hook, quote, steps...), cross-faded, voice + bed. o.segs = padded scene lengths. */
function renderNarrated(o) {
  const T = 0.25;
  const P = o.segs;
  const N = P.length;
  const total = P.reduce((a, b) => a + b, 0);
  const clips = o.imgs.map((img, i) => {
    const out = path.join(U.WORK_DIR, `nar_clip_${i}.mp4`);
    const len = P[i] + (i < N - 1 ? T : 0);
    U.ffmpeg(['-i', img, '-vf', kenBurns(1080, 1920, Math.round(len * 30), o.motions[i % o.motions.length], o.grades[i % o.grades.length]), '-t', String(len), '-an']
      .concat(ENC, ['-crf', '17', out]));
    return out;
  });
  const scrim = scrimPng(path.join(U.WORK_DIR, 'scrim_p.png'), 1920);
  const parts = [];
  let prev = '[0:v]';
  let cum = 0;
  for (let i = 1; i < N; i++) {
    cum += P[i - 1];
    const lab = i === N - 1 ? '[xf]' : `[x${i}]`;
    parts.push(`${prev}[${i}:v]xfade=transition=${(o.transitions && o.transitions[i - 1]) || 'fade'}:duration=${T}:offset=${cum.toFixed(2)}${lab}`);
    prev = lab;
  }
  parts.push(`[${N}:v]scale=1080:1920,format=rgba[sc]`);
  parts.push(`${prev}[sc]overlay=0:0:format=auto,vignette=PI/3.5,fade=t=in:st=0:d=0.25,fade=t=out:st=${(total - 0.5).toFixed(2)}:d=0.5,subtitles=filename='${U.filterPath(o.ass)}',format=yuv420p[v]`);
  const inputs = [];
  clips.forEach((c) => inputs.push('-i', c));
  U.ffmpeg(inputs.concat(['-loop', '1', '-framerate', '30', '-t', String(total), '-i', scrim, '-i', o.audio, '-filter_complex', parts.join(';'), '-map', '[v]', '-map', `${N + 1}:a`, '-af', 'loudnorm=I=-14:TP=-1.5:LRA=7,aresample=44100'])
    .concat(ENC, ['-crf', '19', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-t', String(total), o.out]));
  return o.out;
}

/** One 1920x1080 long-form clip (no audio) with its own window of captions. */
function renderLongClip(o) {
  const frames = Math.round(o.dur * 30);
  const scrim = scrimPng(path.join(U.WORK_DIR, 'scrim_l.png'), 1080);
  const fc = [
    `[0:v]${kenBurns(1920, 1080, frames, o.motion, o.grade, 1.4)}[bg]`,
    '[1:v]scale=1920:1080,format=rgba[sc]',
    `[bg][sc]overlay=0:0:format=auto,vignette=PI/3.5,subtitles=filename='${U.filterPath(o.ass)}',format=yuv420p[v]`
  ].join(';');
  U.ffmpeg(['-i', o.img, '-loop', '1', '-framerate', '30', '-t', String(o.dur), '-i', scrim, '-filter_complex', fc, '-map', '[v]', '-t', String(o.dur), '-an']
    .concat(ENC, ['-crf', '20', o.out]));
  return o.out;
}

function concatClips(files, out) {
  const list = out.replace(/\.mp4$/, '_list.txt');
  fs.writeFileSync(list, files.map((f) => `file '${path.resolve(f).replace(/'/g, "'\\''")}'`).join('\n'));
  U.ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', out]);
  return out;
}

function muxLong(video, audio, out) {
  U.ffmpeg(['-i', video, '-i', audio, '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', out]);
  return out;
}

/* ------------------------------ thumbnail ------------------------------ */

function findFont() {
  const tryPaths = ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf', '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf'];
  try {
    const f = U.run('fc-match', ['-f', '%{file}', 'DejaVu Sans:bold']).trim();
    if (f && fs.existsSync(f)) return f;
  } catch (_) {}
  return tryPaths.find((p) => fs.existsSync(p)) || tryPaths[0];
}

/** 1280x720 thumbnail: AI image (Cloudflare first) + big hook text. Returns {path, source}. */
async function makeThumbnail(o) {
  const bg = path.join(U.WORK_DIR, 'thumb_bg.jpg');
  let source = 'gradient';
  try {
    const r = await AI.generateImage(o.prompt, bg, 'landscape', o.stockQuery || 'stoic statue dramatic');
    source = r.source;
  } catch (_) {
    AI.gradientImage(bg, 'landscape', 3);
  }
  const words = String(o.text || 'DO THIS TODAY').toUpperCase().replace(/[^A-Z0-9' ?!]/g, '').split(/\s+/).filter(Boolean).slice(0, 5);
  const mid = words.length <= 2 ? 1 : Math.ceil(words.length / 2);
  const l1 = words.slice(0, mid).join(' ');
  const l2 = words.slice(mid).join(' ');
  const longest = Math.max(l1.length, l2.length, 4);
  const fsz = Math.min(170, Math.floor(1000 / (longest * 0.66)));
  const t1 = path.join(U.WORK_DIR, 'thumb_l1.txt');
  const t2 = path.join(U.WORK_DIR, 'thumb_l2.txt');
  fs.writeFileSync(t1, l1);
  fs.writeFileSync(t2, l2 || ' ');
  const font = U.filterPath(findFont());
  const side = sideScrimPng(path.join(U.WORK_DIR, 'thumb_scrim.png'), 1280);
  const y1 = l2 ? 720 / 2 - fsz - 6 : 720 / 2 - fsz / 2;
  const fc = [
    '[0:v]scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,eq=contrast=1.18:saturation=1.1:brightness=-0.03[b]',
    '[1:v]scale=1280:720,format=rgba[s]',
    `[b][s]overlay=0:0:format=auto,drawtext=fontfile='${font}':textfile='${U.filterPath(t1)}':fontsize=${fsz}:fontcolor=white:borderw=9:bordercolor=black:shadowx=5:shadowy=5:x=64:y=${Math.round(y1)},` +
      `drawtext=fontfile='${font}':textfile='${U.filterPath(t2)}':fontsize=${fsz}:fontcolor=0xF5B942:borderw=9:bordercolor=black:shadowx=5:shadowy=5:x=64:y=${Math.round(y1 + fsz + 12)}[o]`
  ].join(';');
  U.ffmpeg(['-i', bg, '-loop', '1', '-framerate', '1', '-t', '1', '-i', side, '-filter_complex', fc, '-map', '[o]', '-frames:v', '1', '-q:v', '3', o.out]);
  return { path: o.out, source };
}

module.exports = {
  GRADES, MOTIONS, assDoc, heroEvents, classicEvents, captionEvents, wrap, highlightSet,
  renderCard, renderNarrated, renderLongClip, concatClips, muxLong, makeThumbnail
};
