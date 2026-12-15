'use strict';
/**
 * Public-domain artwork for Driftreel scenes (no AI images, no stock photos of tourists).
 * Sources, all free and licence-clean: The Met Open Access (CC0), Art Institute of Chicago (CC0 flag), Wikimedia Commons (PD / CC0 files only).
 * Each used image is remembered in data/driftreel_images_used.json so pictures are not reused.
 * fetchArt(queries, outFile) -> { path, credit, query } or null (the caller then uses a dark textured frame).
 * queries = an ordered ladder (specific first, broader later); each one is tried on the Met, the Art Institute and Commons before moving on.
 */
const fs = require('fs');
const path = require('path');
const U = require('../stoic_v2/util.cjs');

const UA = 'DriftreelBot/1.0 (https://github.com/devmeziem)';
const USED = path.join(U.DATA_DIR, 'driftreel_images_used.json');
const T = (ms) => AbortSignal.timeout(ms);
const BAD = /\b(shunga|erotic|nude|naked|bikini|swimsuit|cigarette|advertis|poster|logo|map of|stamp|banknote)\b/i;
let metDown = false;

const loadUsed = () => { const d = U.readJson(USED, { ids: [] }); return new Set(Array.isArray(d.ids) ? d.ids : []); };
const markUsed = (id) => { const d = U.readJson(USED, { ids: [] }); d.ids = (d.ids || []).filter((x) => x !== id).concat(id).slice(-2500); U.writeJson(USED, d); };

async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: T(25000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function download(url, file) {
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: T(90000) });
  if (!r.ok) throw new Error('download HTTP ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 15000 || buf.length > 40 * 1024 * 1024) throw new Error('unusable size ' + buf.length);
  fs.writeFileSync(file, buf);
}
function probe(file) {
  try {
    const o = U.run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).trim().split(',');
    return { w: parseInt(o[0], 10) || 0, h: parseInt(o[1], 10) || 0 };
  } catch (_) { return { w: 0, h: 0 }; }
}
const sizeOk = (w, h) => Math.min(w, h) >= 700 && Math.max(w, h) / Math.min(w, h) < 3.2;
function finish(tmp, out) {
  U.ffmpeg(['-i', tmp, '-vf', "scale='min(2000,iw)':'min(2000,ih)':force_original_aspect_ratio=decrease", '-frames:v', '1', '-q:v', '2', out]);
  try { fs.unlinkSync(tmp); } catch (_) {}
  return U.fileOk(out, 15000);
}

async function fromMet(q, used, tmp) {
  if (metDown) return null;
  let s;
  try { s = await getJson(`https://collectionapi.metmuseum.org/public/collection/v1.1/search?hasImages=true&isPublicDomain=true&limit=100&q=${encodeURIComponent(q)}`); } catch (e) { metDown = true; throw e; }
  const raw = s.objectIDs || s.results || s.objects || s.items || [];
  const ids = U.shuffle(raw.map((x) => (typeof x === 'number' ? x : x && (x.objectID || x.id))).filter(Boolean).filter((id) => !used.has('met:' + id))).slice(0, 12);
  for (const id of ids) {
    let o; try { o = await getJson('https://collectionapi.metmuseum.org/public/collection/v1/objects/' + id); } catch (_) { continue; }
    if (!o || !o.isPublicDomain || !o.primaryImage || BAD.test(`${o.title} ${o.objectName} ${o.classification}`)) continue;
    try {
      await download(o.primaryImage, tmp);
      const d = probe(tmp);
      if (!sizeOk(d.w, d.h)) continue;
      return { id: 'met:' + id, credit: `${o.title || 'Untitled'}${o.artistDisplayName ? ', ' + o.artistDisplayName : ''}, The Met (CC0)` };
    } catch (_) { /* next */ }
  }
  return null;
}

async function fromAic(q, used, tmp) {
  const j = await getJson(`https://api.artic.edu/api/v1/artworks/search?q=${encodeURIComponent(q)}&query[term][is_public_domain]=true&limit=30&fields=id,title,image_id,artist_title`);
  const list = U.shuffle((j.data || []).filter((x) => x.image_id && !used.has('aic:' + x.id) && !BAD.test(x.title || '')));
  for (const x of list.slice(0, 8)) {
    try {
      await download(`https://www.artic.edu/iiif/2/${x.image_id}/full/843,/0/default.jpg`, tmp);
      const d = probe(tmp);
      if (!sizeOk(d.w, d.h)) continue;
      return { id: 'aic:' + x.id, credit: `${x.title}${x.artist_title ? ', ' + x.artist_title : ''}, Art Institute of Chicago (CC0)` };
    } catch (_) { /* next */ }
  }
  return null;
}

async function fromCommons(q, used, tmp) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q + ' filetype:bitmap')}&gsrnamespace=6&gsrlimit=30&prop=imageinfo&iiprop=url|size|mime|extmetadata&iiurlwidth=1600&format=json&formatversion=2`;
  const j = await getJson(url);
  for (const p of U.shuffle((j.query && j.query.pages) || [])) {
    const ii = p.imageinfo && p.imageinfo[0];
    if (!ii || !/^image\/(jpeg|png)$/.test(ii.mime || '')) continue;
    const lic = String((ii.extmetadata && ii.extmetadata.LicenseShortName && ii.extmetadata.LicenseShortName.value) || '');
    if (!/^(public domain|pd|cc0)/i.test(lic) || BAD.test(p.title || '') || /^File:(IMG|DSC|P\d|DSCN|Photo)/i.test(p.title || '')) continue;
    if (used.has('wc:' + p.pageid) || !sizeOk(ii.width, ii.height)) continue;
    try {
      await download(ii.thumburl || ii.url, tmp);
      return { id: 'wc:' + p.pageid, credit: `${String(p.title || '').replace(/^File:/, '').replace(/\.\w+$/, '')}, Wikimedia Commons (${lic})` };
    } catch (_) { /* next */ }
  }
  return null;
}

/** Walk the query ladder over Met, AIC and Commons. Accepts a string or an array. Never throws. */
async function fetchArt(queries, out) {
  if (U.offline()) return null;
  const used = loadUsed();
  const tmp = out + '.raw';
  const qs = [].concat(queries).filter(Boolean).filter((v, i, a) => a.indexOf(v) === i);
  for (const q of qs) {
    for (const src of U.shuffle([fromMet, fromAic, fromCommons])) {
      try {
        const r = await src(q, used, tmp);
        if (r && finish(tmp, out)) { markUsed(r.id); U.log(`art: ${r.credit} [query ${qs.indexOf(q) + 1}/${qs.length}: "${q}"]`); return { path: out, credit: r.credit, query: q }; }
      } catch (e) { U.log(`art source skipped (${q}): ${String(e.message).slice(0, 80)}`); }
    }
  }
  return null;
}

module.exports = { fetchArt, _sources: { fromMet, fromAic, fromCommons } };
