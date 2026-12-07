'use strict';
/**
 * Public-domain classical art for backgrounds (paintings, busts, statues) instead of AI images.
 * Sources (no API key needed):
 *   1. The Metropolitan Museum of Art Open Access API (CC0 / public domain)
 *   2. Wikimedia Commons (only files whose licence is public domain or CC0)
 * Every image id is remembered in data/stoic_images_used.json so the same picture is not reused soon.
 * If nothing usable is found the caller falls back to AI images.
 */
const fs = require('fs');
const path = require('path');
const U = require('./util.cjs');

const UA = 'DeadsetStoicBot/2.0 (YouTube Shorts; https://github.com/devmeziem)';
const USED_PATH = path.join(U.DATA_DIR, 'stoic_images_used.json');
const T = (ms) => AbortSignal.timeout(ms);

// Moods that match the Stoic look: dark classical paintings, marble busts, solitary figures, storms, skulls.
const QUERIES = [
  'philosopher', 'Seneca', 'Marcus Aurelius', 'Socrates', 'Roman emperor bust', 'Roman portrait marble head',
  'Saint Jerome', 'old man meditating', 'penitent', 'melancholy', 'hourglass skull', 'vanitas',
  'warrior', 'gladiator', 'Hercules', 'soldier', 'lone traveler', 'wanderer mountains', 'storm at sea',
  'ruins temple', 'Greek statue', 'thinker', 'monk reading', 'scholar candle', 'night landscape moonlight', 'mourning'
];
// Words the copywriter may pick for a scene; each is searched in the museum/Commons collections.
const VOCAB = ['storm', 'sea', 'ship', 'mountain', 'road', 'soldier', 'warrior', 'philosopher', 'old man', 'ruins', 'night', 'sunrise', 'tree', 'fire', 'hourglass', 'skull', 'candle', 'book', 'king', 'chains', 'bridge', 'river', 'horse', 'battle', 'clouds', 'forest', 'light', 'lion', 'eagle', 'tower', 'harbor', 'winter', 'rain', 'crowd', 'hands', 'shadow', 'door', 'garden', 'wolf', 'bull'];
// Only classical museum material from these Met departments (no coins, armour, furniture, textiles...).
const MET_DEPT = /european paintings|greek and roman|european sculpture|american wing|drawings and prints|robert lehman|modern and contemporary/i;
const BAD = /\b(shunga|handscroll|scroll|screen|dance|dancer|dancers|bugaku|ukiyo|woodblock|japanese|chinese|madame|mrs|miss|woman|women|female|maiden|bride|wedding|ballet|opera|bathers|odalisque|harem|map|plan|diagram|coat of arms|logo|flag|stamp|coin|medal|manuscript|page|title page|book|cover|poster|ceramic|vase|jar|bowl|cup|plate|textile|costume|dress|armor|armour|sword|dagger|gun|pistol|clock|watch|furniture|chair|table|bed|ring|jewel|brooch|necklace|pendant|print after|album|folio|sheet|nude|naked|erotic|venus|bath|bathing|cupid|satyr|fan|snuff|miniature|cameo|intaglio|tile|fragment|plaque|monument|memorial|street|building|church|cathedral|museum|photograph|portrait of a lady|lady|girl|child|infant|flower|still life|fruit)\b/i;

function loadUsed() {
  const d = U.readJson(USED_PATH, { ids: [] });
  return Array.isArray(d.ids) ? d : { ids: [] };
}
function markImage(id) {
  const d = loadUsed();
  d.ids = d.ids.filter((x) => x !== id).concat(id).slice(-3000);
  U.writeJson(USED_PATH, d);
}

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: T(25000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

async function download(url, file) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: T(90000) });
  if (!r.ok) throw new Error('download HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 20000 || buf.length > 40 * 1024 * 1024) throw new Error('unusable image size ' + buf.length);
  fs.writeFileSync(file, buf);
}

function probe(file) {
  const out = U.run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).trim().split(',');
  return { w: parseInt(out[0], 10) || 0, h: parseInt(out[1], 10) || 0 };
}

function shapeOk(w, h, portrait) {
  if (Math.min(w, h) < 800) return false;
  return portrait ? h / w >= 0.95 : w / h >= 1.25;
}

/** Re-encode to a sane-size JPEG (some museum scans are 8000px). */
function normalize(src, out) {
  U.ffmpeg(['-i', src, '-vf', "scale='min(2400,iw)':'min(2400,ih)':force_original_aspect_ratio=decrease", '-frames:v', '1', '-q:v', '2', out]);
}

/* ------------------------------ The Met (CC0) ------------------------------ */

let metDown = false; // the Met retired /v1/search (HTTP 410) on 2026-10-01; /v1.1/search is used and a hard failure disables the Met for the rest of the run

async function fromMet(query, portrait, used, tmp) {
  let s;
  try {
    s = await getJson(`https://collectionapi.metmuseum.org/public/collection/v1.1/search?hasImages=true&isPublicDomain=true&limit=100&q=${encodeURIComponent(query)}`);
  } catch (e) {
    metDown = true;
    throw e;
  }
  const raw = s.objectIDs || s.results || s.objects || s.items || [];
  const all = raw.map((x) => (typeof x === 'number' ? x : x && (x.objectID || x.id))).filter(Boolean);
  const ids = U.shuffle(all.filter((id) => !used.has('met:' + id))).slice(0, 14);
  for (const id of ids) {
    let o;
    try {
      o = await getJson(`https://collectionapi.metmuseum.org/public/collection/v1/objects/${id}`);
    } catch (_) {
      continue;
    }
    if (!o || !o.isPublicDomain || !o.primaryImage) continue;
    if (!MET_DEPT.test(o.department || '')) continue;
    const label = `${o.title || ''} ${o.objectName || ''} ${o.classification || ''}`;
    if (BAD.test(label)) continue;
    if (!/paint|sculpt|drawing|bust|statue|relief|stone|marble|bronze|oil/i.test(`${o.classification} ${o.objectName} ${o.medium}`)) continue;
    try {
      await download(o.primaryImageSmall && /web-large/.test(o.primaryImage) ? o.primaryImage : o.primaryImage, tmp);
      const d = probe(tmp);
      if (!shapeOk(d.w, d.h, portrait)) continue;
      return { id: 'met:' + id, source: `met:${id}`, title: o.title || '' };
    } catch (_) {
      continue;
    }
  }
  return null;
}

/* ------------------------------ Wikimedia Commons (PD / CC0 only) ------------------------------ */

async function fromCommons(query, portrait, used, tmp) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query + ' haswbstatement:P31=Q3305213')}&gsrnamespace=6&gsrlimit=30&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=${portrait ? 1600 : 2200}&format=json&formatversion=2`;
  const j = await getJson(url);
  const pages = U.shuffle((j.query && j.query.pages) || []);
  for (const p of pages) {
    const ii = p.imageinfo && p.imageinfo[0];
    if (!ii || !/^image\/(jpeg|png)$/.test(ii.mime || '')) continue;
    const meta = ii.extmetadata || {};
    const lic = String((meta.LicenseShortName && meta.LicenseShortName.value) || '');
    if (!/^(public domain|pd|cc0)/i.test(lic)) continue;
    if (/[^\x00-\xff]/.test(p.title || '')) continue; // non-Latin file names are almost never Western classical art
    if (BAD.test(p.title || '') || /^File:(IMG|DSC|P\d|DSCN|Photo)/i.test(p.title || '')) continue;
    if (used.has('wc:' + p.pageid)) continue;
    if (!shapeOk(ii.width, ii.height, portrait)) continue;
    try {
      await download(ii.thumburl || ii.url, tmp);
      const d = probe(tmp);
      if (!shapeOk(d.w, d.h, portrait)) continue;
      return { id: 'wc:' + p.pageid, source: `commons:${p.pageid}`, title: p.title || '' };
    } catch (_) {
      continue;
    }
  }
  return null;
}

/**
 * Fetch one public-domain artwork. opts: { out, orientation:'portrait'|'landscape', query }
 * Returns { path, source, title }. Throws if nothing usable (caller falls back to AI).
 */
async function fetchArt(opts) {
  if (U.offline() || process.env.IMAGE_MODE === 'ai') throw new Error('stock art disabled');
  const portrait = opts.orientation !== 'landscape';
  const used = new Set(loadUsed().ids);
  const tmp = opts.out.replace(/\.jpg$/i, '') + '_raw.bin';
  const queries = (opts.query ? [opts.query, opts.query] : []).concat(U.shuffle(QUERIES).slice(0, 6));
  let lastErr;
  for (const q of queries) {
    for (const src of [fromMet, fromCommons]) {
      if (src === fromMet && metDown) continue;
      try {
        const r = await src(q, portrait, used, tmp);
        if (r) {
          normalize(tmp, opts.out);
          try { fs.unlinkSync(tmp); } catch (_) {}
          if (!U.fileOk(opts.out, 20000)) continue;
          markImage(r.id);
          U.log(`art: ${r.title || r.id} (${r.source}, query "${q}")`);
          return { path: opts.out, source: r.source, title: r.title };
        }
      } catch (e) {
        lastErr = e;
        U.log(`art source skipped (${q}): ${String(e.message).slice(0, 100)}`);
      }
    }
  }
  throw lastErr || new Error('no public-domain art matched');
}

module.exports = { fetchArt, QUERIES, VOCAB };
