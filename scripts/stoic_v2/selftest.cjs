#!/usr/bin/env node
'use strict';
/**
 * Offline self-test (no API keys, no network): renders a card, a narrated short and a thumbnail
 * with stand-in images/voice to prove ffmpeg, fonts and the filter graphs work on this machine.
 *   node scripts/stoic_v2/selftest.cjs
 */
process.env.STOIC_OFFLINE = '1';
const U = require('./util.cjs');
const S = require('./run_short.cjs');
const R = require('./render.cjs');

(async () => {
  U.ensureDir(U.WORK_DIR);
  U.ensureDir(U.OUT_DIR);
  const q = { quote: 'The happiness of your life depends upon the quality of your thoughts; therefore, guard accordingly.', authorName: 'Marcus Aurelius', source: 'Meditations', cred: 'Roman Emperor · Stoic' };
  const card = await S.makeCard(q);
  const nar = await S.makeNarrated(q);
  const th = await R.makeThumbnail({ prompt: 'x', text: 'STOP OVERTHINKING', out: U.WORK_DIR + '/selftest_thumb.jpg' });
  const dc = U.duration(card.file);
  const dn = U.duration(nar.file);
  console.log(`card ${dc.toFixed(2)}s, narrated ${dn.toFixed(2)}s, thumbnail ${U.fileOk(th.path, 5000) ? 'ok' : 'MISSING'}`);
  if (Math.abs(dc - 5) > 0.2 || dn < 8 || !U.fileOk(th.path, 5000)) {
    console.error('SELFTEST FAILED');
    process.exit(1);
  }
  console.log('SELFTEST OK');
})().catch((e) => { console.error('SELFTEST FAILED:', e.message); process.exit(1); });
