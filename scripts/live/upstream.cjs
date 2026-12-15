'use strict';
/**
 * Small client for the upstream.so API (https://studio.upstream.so/docs/api).
 * Auth: UPSTREAM_API_KEY (GitHub secret). Rate limit 60 requests/min: 429 is retried after Retry-After.
 * Uploads use the TUS protocol (resumable, chunked); an alternative is POST /media/imports with public https links.
 */
const fs = require('fs');
const path = require('path');

const BASE = process.env.UPSTREAM_BASE || 'https://studio.upstream.so/api/v1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log('[live]', ...a);

function key() {
  const k = process.env.UPSTREAM_API_KEY;
  if (!k) throw new Error('UPSTREAM_API_KEY is not set. Add it in GitHub: Settings > Secrets and variables > Actions > New repository secret.');
  return k.trim();
}

async function api(method, p, body, tries) {
  tries = tries || 4;
  for (let i = 0; i < tries; i++) {
    const r = await fetch(BASE + p, { method, headers: Object.assign({ Authorization: 'Bearer ' + key(), Accept: 'application/json' }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60000) });
    if (r.status === 429) { const w = parseInt(r.headers.get('retry-after') || '10', 10); log(`rate limited, waiting ${w}s`); await sleep((w + 1) * 1000); continue; }
    if (r.status === 204) return null;
    const txt = await r.text();
    let j = null; try { j = JSON.parse(txt); } catch (_) {}
    if (!r.ok) {
      if (r.status >= 500 && i < tries - 1) { await sleep(3000 * (i + 1)); continue; }
      throw new Error(`${method} ${p} -> HTTP ${r.status}: ${(j && (j.message || JSON.stringify(j.errors || j))) || txt.slice(0, 200)}`);
    }
    return j && j.data !== undefined ? j.data : j;
  }
  throw new Error(`${method} ${p}: too many rate-limit retries`);
}

const me = () => api('GET', '/user');
const youtubeConnections = () => api('GET', '/youtube-connections');
const listStreams = () => api('GET', '/streams?per_page=100');
const getStream = (id) => api('GET', `/streams/${id}`);
const createStream = (b) => api('POST', '/streams', b);
const patchStream = (id, b) => api('PATCH', `/streams/${id}`, b);
const deleteStream = (id) => api('DELETE', `/streams/${id}`);
const startStream = (id, resume) => api('POST', `/streams/${id}/start`, resume ? { resume: true } : {});
const stopStream = (id) => api('POST', `/streams/${id}/stop`, {});
const listQueue = (id, type) => api('GET', `/streams/${id}/queues/${type || 'video'}?per_page=100`);
const addToQueue = (id, mediaIds, type) => api('POST', `/streams/${id}/queues/${type || 'video'}`, { items: mediaIds });
const removeFromQueue = (id, mediaId, type) => api('DELETE', `/streams/${id}/queues/${type || 'video'}/${mediaId}`);
const getMedia = (id) => api('GET', `/media/${id}`);
const listMedia = (search) => api('GET', `/media?per_page=100${search ? '&search=' + encodeURIComponent(search) : ''}`);
const deleteMedia = (id) => api('DELETE', `/media/${id}`);

/** Upload one file with TUS. Returns the media id. */
async function uploadFile(file, opts) {
  opts = opts || {};
  const size = fs.statSync(file).size;
  const name = opts.name || path.basename(file);
  const ticket = await api('POST', '/media/uploads', opts.folderId ? { folder_id: opts.folderId } : {});
  const auth = { Authorization: 'Bearer ' + ticket.token, 'Tus-Resumable': '1.0.0' };
  const meta = 'name ' + Buffer.from(name).toString('base64');
  const c = await fetch(ticket.upload_url, { method: 'POST', headers: Object.assign({ 'Upload-Length': String(size), 'Upload-Metadata': meta }, auth), signal: AbortSignal.timeout(60000) });
  if (c.status !== 201) throw new Error(`TUS create failed: HTTP ${c.status} ${(await c.text()).slice(0, 160)}`);
  let loc = c.headers.get('location');
  loc = new URL(loc, ticket.upload_url).toString();
  const fd = fs.openSync(file, 'r');
  const CH = 8 * 1024 * 1024;
  let off = 0, storageId = c.headers.get('storage-id') || null;
  try {
    while (off < size) {
      const n = Math.min(CH, size - off);
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, off);
      let ok = false;
      for (let a = 0; a < 4 && !ok; a++) {
        try {
          const r = await fetch(loc, { method: 'PATCH', headers: Object.assign({ 'Upload-Offset': String(off), 'Content-Type': 'application/offset+octet-stream' }, auth), body: buf, signal: AbortSignal.timeout(5 * 60000) });
          if (r.status !== 204 && r.status !== 200) throw new Error('HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120));
          storageId = r.headers.get('storage-id') || storageId;
          off = parseInt(r.headers.get('upload-offset') || String(off + n), 10);
          ok = true;
        } catch (e) {
          if (a === 3) throw new Error('TUS upload failed at ' + off + ': ' + e.message);
          await sleep(3000 * (a + 1));
          const h = await fetch(loc, { method: 'HEAD', headers: auth }).catch(() => null); // resume from what the server has
          if (h && h.ok) off = parseInt(h.headers.get('upload-offset') || String(off), 10);
        }
      }
      if (off % (64 * 1024 * 1024) < CH) log(`uploaded ${(off / 1048576).toFixed(0)} of ${(size / 1048576).toFixed(0)} MB`);
    }
  } finally { fs.closeSync(fd); }
  if (!storageId) { // fall back to a search by name
    await sleep(3000);
    const l = await listMedia(name);
    const m = (Array.isArray(l) ? l : (l && l.data) || []).find((x) => x.name === name || x.name === path.parse(name).name);
    storageId = m && m.id;
  }
  if (!storageId) throw new Error('Upload finished but no media id came back.');
  return storageId;
}

async function waitProcessed(id, maxMin) {
  const end = Date.now() + (maxMin || 20) * 60000;
  while (Date.now() < end) {
    const m = await getMedia(id);
    if (m && m.is_processing === false) return m;
    await sleep(10000);
  }
  throw new Error('Media is still processing after ' + (maxMin || 20) + ' minutes.');
}

module.exports = { api, me, youtubeConnections, listStreams, getStream, createStream, patchStream, deleteStream, startStream, stopStream, listQueue, addToQueue, removeFromQueue, getMedia, listMedia, deleteMedia, uploadFile, waitProcessed, log };
