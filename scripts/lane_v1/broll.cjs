'use strict';
/** Optional B-roll: one free Pexels photo for a keyword (needs PEXELS_API_KEY). Never throws; returns a file path or ''. */
const fs = require('fs');
const U = require('../stoic_v2/util.cjs');

async function fetchPhoto(query, outPath) {
  if (process.env.LANE_BROLL_FILE && fs.existsSync(process.env.LANE_BROLL_FILE)) return process.env.LANE_BROLL_FILE; // test hook
  const key = process.env.PEXELS_API_KEY;
  if (!key || U.offline() || process.env.LANE_BROLL === '0') return '';
  try {
    const r = await fetch('https://api.pexels.com/v1/search?per_page=8&orientation=portrait&query=' + encodeURIComponent(query), { headers: { Authorization: key }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const ph = ((await r.json()).photos || []);
    if (!ph.length) return '';
    const pick = ph[Math.floor(Math.random() * ph.length)];
    const img = await fetch(pick.src.large || pick.src.medium, { signal: AbortSignal.timeout(30000) });
    if (!img.ok) throw new Error('image HTTP ' + img.status);
    fs.writeFileSync(outPath, Buffer.from(await img.arrayBuffer()));
    return outPath;
  } catch (e) {
    U.log('b-roll skipped: ' + e.message);
    return '';
  }
}

module.exports = { fetchPhoto };
