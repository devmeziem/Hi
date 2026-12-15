#!/usr/bin/env node
'use strict';
/**
 * Livestream control for both channels through upstream.so.
 *   node scripts/live/live.cjs check
 *   node scripts/live/live.cjs setup  fin|stoic [--repeat daily|weekly] [--start HH:MM] [--hours 1.5] [--privacy public|unlisted]
 *   node scripts/live/live.cjs test   fin|stoic [--minutes 8] [--file video.mp4]   (makes a 50 s test video, goes live UNLISTED, stops, cleans up)
 *   node scripts/live/live.cjs push   fin|stoic --file video.mp4                    (adds a finished video to that channel's live queue)
 *   node scripts/live/live.cjs status | start fin|stoic | stop fin|stoic
 * Needs the secret UPSTREAM_API_KEY. The YouTube channel is picked from the channels you connected inside upstream.so.
 * Free plan: 24 streaming hours a month and one stream, so keep the schedule small (the script prints the monthly hours it will use).
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const Up = require('./upstream.cjs');

const CH = {
  fin: { brand: 'Xenvest', name: 'Xenvest Live', match: process.env.UPSTREAM_YT_FIN || 'xenvest', start: '17:00', kind: 'fin_long',
    desc: 'Xenvest x LaneCash: clear guides on legal side hustles, small business and money lessons. New videos every week. lanecash.name.ng' },
  stoic: { brand: 'Mindwakers', name: 'Mindwakers Live', match: process.env.UPSTREAM_YT_STOIC || 'mindwakers', start: '19:30', kind: 'stoic_long',
    desc: 'Mindwakers: Stoic wisdom for a calmer, stronger mind. Calm, direct lessons from Marcus Aurelius, Seneca and Epictetus.' }
};

function arg(name, dflt) { const i = process.argv.indexOf('--' + name); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dflt; }
function chan() { const c = CH[process.argv[3]]; if (!c) throw new Error('Say which channel: fin or stoic'); return c; }
const short = (o) => JSON.stringify(o).slice(0, 400);

async function pickConnection(c) {
  const list = await Up.youtubeConnections();
  const arr = Array.isArray(list) ? list : (list && list.data) || [];
  if (!arr.length) throw new Error('No YouTube channel is connected in upstream.so yet. In upstream.so: Destinations > YouTube > Connect, then run again.');
  const hit = arr.find((x) => JSON.stringify(x).toLowerCase().includes(String(c.match).toLowerCase())) || (arr.length === 1 ? arr[0] : null);
  if (!hit) throw new Error(`Could not tell which connected channel is ${c.brand}. Connected: ${arr.map(short).join(' | ')}. Set the secret/variable UPSTREAM_YT_${process.argv[3] === 'fin' ? 'FIN' : 'STOIC'} to part of its name.`);
  return hit;
}

async function findStream(name) {
  const l = await Up.listStreams();
  const arr = Array.isArray(l) ? l : (l && l.data) || [];
  return arr.find((s) => s.name === name) || null;
}

function nextStart(hhmm, minAheadMin) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(); d.setUTCHours(h, m || 0, 0, 0);
  while (d.getTime() < Date.now() + (minAheadMin || 20) * 60000) d.setUTCDate(d.getUTCDate() + 1);
  return d;
}

function baseBody(c, conn, extra) {
  return Object.assign({
    name: c.name, platform: 'youtube', type: 'video', description: c.desc,
    youtube_connection_id: conn.id || conn.connection_id, youtube_privacy_status: 'public',
    encoding: { resolution: '1920x1080', frame_rate: 30, bitrate: 6000 },
    playback: { mode: 'loop', video_order: 'shuffle' },
    tags: ['finance', 'side hustle', 'stoicism', 'motivation'].slice(0, 4)
  }, extra || {});
}

async function cmdCheck() {
  const u = await Up.me(); console.log('account:', short(u));
  const yc = await Up.youtubeConnections(); console.log('youtube channels:', short(yc));
  const s = await Up.listStreams(); console.log('streams:', short((Array.isArray(s) ? s : (s && s.data) || []).map((x) => ({ id: x.id, name: x.name, status: x.status }))));
}

async function cmdSetup() {
  const c = chan(), conn = await pickConnection(c);
  const hours = parseFloat(arg('hours', '1.5')), repeat = arg('repeat', 'weekly'), when = nextStart(arg('start', c.start));
  const end = new Date(when.getTime() + hours * 3600000);
  const perMonth = hours * (repeat === 'daily' ? 30 : 4.3);
  Up.log(`${c.name}: ${hours} h ${repeat} from ${when.toISOString()} = about ${perMonth.toFixed(1)} streaming hours a month (free plan: 24)`);
  const sched = { is_scheduled: true, scheduled_at: when.toISOString(), is_scheduled_end: true, scheduled_end_at: end.toISOString(), repeat_schedule: true, repeat_frequency: repeat };
  const body = baseBody(c, conn, { youtube_privacy_status: arg('privacy', 'public'), schedule: sched });
  const ex = await findStream(c.name);
  if (ex) { const r = await Up.patchStream(ex.id, { description: c.desc, schedule: sched }); Up.log('schedule updated on the existing stream ' + ex.id); return r; }
  const r = await Up.createStream(body);
  Up.log(`stream created: ${r.id} status=${r.status}`); if (r.youtube) Up.log('YouTube: ' + short(r.youtube));
}

function makeTest() {
  const f = path.join(process.cwd(), 'live_test_video.mp4');
  const r = cp.spawnSync('python3', [path.join(__dirname, 'test_video.py'), f, '--look', 'mono'], { stdio: 'inherit' });
  if (r.status !== 0 || !fs.existsSync(f)) throw new Error('Could not make the test video.');
  return f;
}

async function cmdTest() {
  const c = chan(), conn = await pickConnection(c);
  const minutes = parseFloat(arg('minutes', '8'));
  const file = arg('file') || makeTest();
  const mid = await Up.uploadFile(file, { name: `${c.brand}_live_test_${Date.now()}.mp4` });
  Up.log('uploaded, waiting for processing: ' + mid); await Up.waitProcessed(mid, 15);
  const name = `${c.brand} TEST (delete me)`;
  let s = await findStream(name);
  if (!s) s = await Up.createStream(baseBody(c, conn, { name, youtube_privacy_status: 'unlisted', description: 'Pipeline test. Unlisted.', playback: { mode: 'loop' } }));
  Up.log('test stream: ' + s.id); await Up.addToQueue(s.id, [mid], 'video');
  await Up.startStream(s.id);
  let watch = null;
  for (let i = 0; i < 18; i++) { await new Promise((r) => setTimeout(r, 10000)); const st = await Up.getStream(s.id); watch = (st.youtube && st.youtube.watch_url) || watch; Up.log(`status=${st.status} ${watch || ''}`); if (st.status === 'active') break; }
  console.log('TEST STREAM LINK: ' + (watch || '(not shown by the API yet: open YouTube Studio > Content > Live)'));
  Up.log(`staying live ${minutes} min (about ${(minutes / 60).toFixed(2)} streaming hours)`);
  await new Promise((r) => setTimeout(r, minutes * 60000));
  await Up.stopStream(s.id); Up.log('stopped');
  if (arg('keep') !== '1') { await Up.deleteStream(s.id).catch((e) => Up.log('stream delete: ' + e.message)); await Up.deleteMedia(mid).catch((e) => Up.log('media delete: ' + e.message)); Up.log('test stream and test file removed'); }
}

async function cmdPush() {
  const c = chan(); const file = arg('file'); if (!file || !fs.existsSync(file)) throw new Error('--file video.mp4 is missing');
  const s = await findStream(c.name); if (!s) throw new Error(`No stream called "${c.name}". Run setup ${process.argv[3]} first.`);
  const mid = await Up.uploadFile(file, { name: path.basename(file) }); await Up.waitProcessed(mid, 20);
  await Up.addToQueue(s.id, [mid], 'video'); Up.log('added to the queue: ' + mid);
  const keep = parseInt(arg('max', '24'), 10);
  const q = await Up.listQueue(s.id, 'video'); const items = Array.isArray(q) ? q : (q && q.data) || [];
  if (items.length > keep) for (const it of items.slice(0, items.length - keep)) { await Up.removeFromQueue(s.id, it.id || it.media_id, 'video').catch(() => {}); await Up.deleteMedia(it.id || it.media_id).catch(() => {}); }
}

async function cmdStatus() {
  for (const k of Object.keys(CH)) { const s = await findStream(CH[k].name); console.log(k, s ? short({ id: s.id, status: s.status, schedule: s.schedule }) : '(no stream yet)'); }
}

(async () => {
  const cmd = process.argv[2];
  try {
    if (cmd === 'check') await cmdCheck();
    else if (cmd === 'setup') await cmdSetup();
    else if (cmd === 'test') await cmdTest();
    else if (cmd === 'push') await cmdPush();
    else if (cmd === 'status') await cmdStatus();
    else if (cmd === 'start' || cmd === 'stop') { const s = await findStream(chan().name); if (!s) throw new Error('no stream yet'); await (cmd === 'start' ? Up.startStream(s.id) : Up.stopStream(s.id)); Up.log(cmd + ' sent'); }
    else console.log(fs.readFileSync(__filename, 'utf8').split('*/')[0]);
  } catch (e) { console.error('[live] FAILED:', e.message); process.exit(1); }
})();
