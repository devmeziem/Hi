'use strict';
/**
 * Quote engine (no hand-written list).
 *  - Quotes come live from Wikiquote's SOURCED sections only (Disputed / Misattributed / "Attributed" /
 *    "Quotes about" sections are skipped, which fixes the wrong-attribution problem).
 *  - Each quote keeps its source line (e.g. "Meditations, Book 4") so the video can show it.
 *  - data/stoic_used.json is a PERMANENT registry: nothing is ever purged, so a quote can never repeat.
 *    The first run also imports every old hand-written / previously posted quote into it.
 */
const fs = require('fs');
const path = require('path');
const U = require('./util.cjs');

const USED_PATH = path.join(U.DATA_DIR, 'stoic_used.json');
const UA = 'DeadsetStoicBot/2.0 (YouTube Shorts; https://github.com/devmeziem)';

// page = Wikiquote title, name = on-screen name, cred = small line under the name, w = pick weight
const AUTHORS = [
  { page: 'Marcus_Aurelius', name: 'Marcus Aurelius', cred: 'Roman Emperor · Stoic', w: 6, stoic: true },
  { page: 'Seneca_the_Younger', name: 'Seneca', cred: 'Stoic Philosopher · Rome', w: 6, stoic: true },
  { page: 'Epictetus', name: 'Epictetus', cred: 'Stoic Philosopher · Former Slave', w: 6, stoic: true },
  { page: 'Musonius_Rufus', name: 'Musonius Rufus', cred: 'Stoic Teacher · Rome', w: 2, stoic: true },
  { page: 'Zeno_of_Citium', name: 'Zeno of Citium', cred: 'Founder of Stoicism', w: 1, stoic: true },
  { page: 'Cleanthes', name: 'Cleanthes', cred: 'Stoic Philosopher', w: 1, stoic: true },
  { page: 'Cato_the_Younger', name: 'Cato the Younger', cred: 'Roman Statesman · Stoic', w: 1, stoic: true },
  { page: 'Epicurus', name: 'Epicurus', cred: 'Greek Philosopher', w: 1 },
  { page: 'Heraclitus', name: 'Heraclitus', cred: 'Greek Philosopher', w: 1 },
  { page: 'Socrates', name: 'Socrates', cred: 'Greek Philosopher', w: 1 },
  { page: 'Aristotle', name: 'Aristotle', cred: 'Greek Philosopher', w: 1 },
  { page: 'Plutarch', name: 'Plutarch', cred: 'Greek Historian & Essayist', w: 1 },
  { page: 'Cicero', name: 'Cicero', cred: 'Roman Statesman & Orator', w: 1 },
  { page: 'Michel_de_Montaigne', name: 'Montaigne', cred: 'French Essayist', w: 1 },
  { page: 'Ralph_Waldo_Emerson', name: 'Ralph Waldo Emerson', cred: 'American Essayist', w: 1 },
  { page: 'Henry_David_Thoreau', name: 'Henry David Thoreau', cred: 'American Philosopher', w: 1 }
];
const CORE_PAGES = ['Marcus_Aurelius', 'Seneca_the_Younger', 'Epictetus', 'Musonius_Rufus'];

/* ------------------------------ Wikiquote fetch ------------------------------ */

const SKIP_HEADING = /(disputed|misattributed|attributed|unsourced|quotes? about|\babout\b|external links|see also|references|notes|further reading|bibliography|citations?)/i;

function strip(t) {
  return String(t)
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\[\[(?:File|Image):[^\]]+\]\]/gi, '')
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\[https?:[^\s\]]+\s*([^\]]*)\]/g, '$1')
    .replace(/'''?/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanQuote(raw) {
  let q = strip(raw);
  q = q.replace(/^[\s"“”'‘’*]+|[\s"“”'‘’]+$/g, '').trim();
  return q;
}

// Plain-English, on-brand filter: no foreign-language lines, no archaic wording, no politics/religion/sex/gender topics.
const EN_WORDS = new Set('the a an and or but of to in on at for with without is are was were be been being it its this that these those you your yours i me my we our they their he she his her him not no do does did have has had as if than then so what which who when where why how all any each every one more most much many can could will would shall should may might must from by about into over under out up down only just own same such too very there here nothing something anything everything never always often way time life mind man good things thing people world now today whatever others other yourself himself itself themselves because through between against before after also even like make makes made take get let see how then'.split(' '));
const ARCHAIC = /\b(lieth|saith|hath|doth|dost|thou|thee|thy|thine|ye|unto|wherefore|whilst|shalt|wilt|thereof|whence|hither|verily|methinks|ere|nay|yea|hast|didst|wouldst|couldst)\b/i;
const OFFBRAND = /\b(state|states|government|governments|politic\w*|propaganda|tax\w*|vote\w*|election\w*|nation\w*|party|parties|church|priests?|sex\w*|lust|whore\w*|christ\w*|islam\w*|muslim\w*|jew\w*|bible|prayer|woman|women|wife|wives)\b/i;

function goodQuote(q) {
  if (!q || q.length < 35 || q.length > 230) return false;
  if (/https?:|www\.|\.com|isbn|doi:|\bquoted in\b|\binterview\b/i.test(q)) return false;
  if (/[Ͱ-ϿЀ-ӿ一-鿿]/.test(q)) return false; // original-language lines
  if (/[À-ɏ]/.test(q)) return false; // accented letters: not plain English
  if (ARCHAIC.test(q) || OFFBRAND.test(q)) return false;
  const wsl = q.toLowerCase().match(/[a-z']+/g) || [];
  if (wsl.length < 6 || wsl.filter((w) => EN_WORDS.has(w)).length / wsl.length < 0.28) return false;
  const letters = (q.match(/[a-zA-Z]/g) || []).length;
  if (letters / q.length < 0.6) return false;
  if ((q.match(/\s+/g) || []).length < 5) return false;
  if (!/[.!?…]$|[.!?…]["”’']$/.test(q)) return false;
  if (/^(see|cf\.|compare|also)\b/i.test(q)) return false;
  return true;
}

function cleanSource(raw) {
  let s = strip(raw);
  s = s.replace(/^[\s*:–—-]+/, '').replace(/\(\s*(c\.|ca\.)?\s*\d{1,4}[^)]*\)/gi, '').replace(/\(\s*(tr\.|trans\.|translated)[^)]*\)/gi, '').replace(/\s{2,}/g, ' ').trim();
  s = s.replace(/[,;:\s]+$/, '');
  if (!s || s.length > 60 || /^(as|quoted|tr\.|translated|originally)\b/i.test(s)) return '';
  return s;
}

/** Parse Wikiquote wikitext into [{quote, source}], skipping unsourced/disputed sections. */
function extract(wikitext) {
  const lines = String(wikitext || '').split('\n');
  const out = [];
  let skipLevel = 0; // 0 = not skipping
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const h = line.match(/^(={2,6})\s*(.*?)\s*\1\s*$/);
    if (h) {
      const level = h[1].length;
      if (skipLevel && level <= skipLevel) skipLevel = 0;
      if (!skipLevel && SKIP_HEADING.test(strip(h[2]))) skipLevel = level;
      continue;
    }
    if (skipLevel) continue;
    if (!/^\*(?!\*)/.test(line)) continue;
    const q = cleanQuote(line.replace(/^\*\s*/, ''));
    if (!goodQuote(q)) continue;
    let source = '';
    for (let j = i + 1; j < lines.length && j < i + 4; j++) {
      if (/^\*\*(?!\*)/.test(lines[j])) {
        source = cleanSource(lines[j].replace(/^\*\*\s*/, ''));
        break;
      }
      if (/^\*(?!\*)/.test(lines[j]) || /^=/.test(lines[j])) break;
    }
    out.push({ quote: q, source });
  }
  const seen = new Set();
  return out.filter((x) => {
    const k = U.sha(x.quote);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function fetchPage(page) {
  if (U.offline()) return [];
  const url = `https://en.wikiquote.org/w/api.php?action=parse&page=${encodeURIComponent(page)}&prop=wikitext&format=json&formatversion=2`;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const j = await res.json();
      if (j.error) throw new Error(j.error.info || 'wikiquote error');
      return extract(j.parse && j.parse.wikitext);
    } catch (e) {
      if (attempt === 2) throw e;
      await U.sleep(1500 * (attempt + 1));
    }
  }
  return [];
}

/* ------------------------------ permanent registry ------------------------------ */

function legacyQuotes() {
  const found = [];
  const add = (q, a) => {
    if (q && typeof q === 'string' && q.trim().length > 15) found.push({ q: q.trim(), a: a || '' });
  };
  // 1) the old hand-written list(s)
  try {
    const v = require('../stoic_psychology_vault.cjs');
    (v.CURATED_PSYCHOLOGY_QUOTES || []).forEach((x) => add(x.quote, x.author));
  } catch (_) {}
  try {
    const v = require('../stoic_philosophers_vault.cjs');
    const walk = (o, depth) => {
      if (!o || depth > 4) return;
      if (Array.isArray(o)) return o.forEach((x) => (typeof x === 'string' ? add(x, '') : walk(x, depth + 1)));
      if (typeof o === 'object') {
        if (typeof o.quote === 'string') add(o.quote, o.author || o.name);
        Object.keys(o).forEach((k) => {
          if (/quote/i.test(k) && Array.isArray(o[k])) o[k].forEach((x) => add(typeof x === 'string' ? x : x && x.quote, o.name || o.author));
          else walk(o[k], depth + 1);
        });
      }
    };
    walk(v, 0);
  } catch (_) {}
  // 2) everything the old engine ever logged
  const files = ['stoic_quote_history.json', 'daily_stoic_history_cache.json', path.join('test_artifacts', 'stoic_history_cache.json')];
  files.forEach((f) => {
    const arr = U.readJson(path.join(U.ROOT, f), []);
    if (Array.isArray(arr)) arr.forEach((x) => add(typeof x === 'string' ? x : x.quote || x.topic, x.author));
  });
  const log = U.readJson(path.join(U.DATA_DIR, 'topic_dedup_log.json'), { entries: [] });
  (log.entries || []).filter((e) => !e.channel || /stoic/i.test(e.channel)).forEach((e) => add(e.topic, ''));
  return found;
}

function loadUsed() {
  const d = U.readJson(USED_PATH, null) || { version: 1, legacySeeded: false, items: [] };
  if (!Array.isArray(d.items)) d.items = [];
  if (!d.legacySeeded) {
    const have = new Set(d.items.map((x) => x.h));
    let n = 0;
    legacyQuotes().forEach((x) => {
      const h = U.sha(x.q);
      if (!have.has(h)) {
        have.add(h);
        d.items.push({ h, q: x.q, a: x.a, t: 'legacy' });
        n++;
      }
    });
    d.legacySeeded = true;
    U.log(`seeded permanent registry with ${n} legacy quotes`);
    U.writeJson(USED_PATH, d);
  }
  return d;
}

function isUsed(d, quote) {
  const h = U.sha(quote);
  if (d.items.some((x) => x.h === h)) return true;
  // near-duplicates (different translation of the same line) count as used
  return d.items.some((x) => x.q && U.jaccard(x.q, quote) >= 0.6);
}

function markUsed(rec) {
  const d = loadUsed();
  if (!isUsed(d, rec.quote)) {
    d.items.push({ h: U.sha(rec.quote), q: rec.quote, a: rec.authorName || '', t: new Date().toISOString() });
    if (d.items.length > 30000) d.items = d.items.slice(-30000);
    U.writeJson(USED_PATH, d);
  }
}

/* ------------------------------ picking ------------------------------ */

const session = new Set();

function weightedAuthors(pages) {
  const pool = AUTHORS.filter((a) => !pages || pages.includes(a.page));
  const bag = [];
  pool.forEach((a) => {
    for (let i = 0; i < a.w; i++) bag.push(a);
  });
  const order = [];
  U.shuffle(bag).forEach((a) => {
    if (!order.includes(a)) order.push(a);
  });
  return order;
}

/**
 * Pick one unused sourced quote.
 * opts: { minLen, maxLen, pages }  (pages = restrict to these Wikiquote pages)
 */
async function pickQuote(opts) {
  opts = opts || {};
  const minLen = opts.minLen || 35;
  const maxLen = opts.maxLen || 125;
  const used = loadUsed();
  const authors = weightedAuthors(opts.pages);
  let tried = 0;
  for (const a of authors) {
    if (tried++ >= 10) break;
    let list;
    try {
      list = await fetchPage(a.page);
    } catch (e) {
      U.log(`wikiquote ${a.page} skipped: ${e.message}`);
      continue;
    }
    const fresh = U.shuffle(list.filter((x) => x.quote.length >= minLen && x.quote.length <= maxLen && !isUsed(used, x.quote) && !session.has(U.sha(x.quote))));
    U.log(`${a.name}: ${list.length} sourced quotes, ${fresh.length} unused in range`);
    if (fresh.length) {
      const c = fresh[0];
      session.add(U.sha(c.quote));
      return { quote: c.quote, source: c.source, authorName: a.name, cred: a.cred, page: a.page, stoic: !!a.stoic };
    }
  }
  throw new Error('No unused sourced quote found (Wikiquote unreachable or pool exhausted)');
}

/** Verified quotes for a long-form topic: [{quote, source, authorName}] ranked by keyword fit. */
async function quotesForTopic(pages, keywords, count) {
  const used = loadUsed();
  const all = [];
  for (const p of pages) {
    const a = AUTHORS.find((x) => x.page === p);
    if (!a) continue;
    try {
      (await fetchPage(p)).forEach((x) => all.push(Object.assign({ authorName: a.name, page: p, stoic: !!a.stoic }, x)));
    } catch (e) {
      U.log(`wikiquote ${p} skipped: ${e.message}`);
    }
  }
  const kw = (keywords || []).map((k) => k.toLowerCase());
  const scored = all
    .filter((x) => x.quote.length <= 220 && !isUsed(used, x.quote))
    .map((x) => ({ x, s: kw.reduce((n, k) => n + (x.quote.toLowerCase().includes(k) ? 1 : 0), 0) + Math.random() * 0.5 }))
    .sort((a, b) => b.s - a.s);
  return scored.slice(0, count || 6).map((s) => s.x);
}

module.exports = { AUTHORS, CORE_PAGES, extract, fetchPage, loadUsed, isUsed, markUsed, pickQuote, quotesForTopic, USED_PATH };
