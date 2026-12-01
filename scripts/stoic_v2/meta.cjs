'use strict';
/**
 * AI-written, never-fixed title / description / hashtags for every video.
 * Falls back to randomized templates when no LLM is reachable. Past titles are remembered
 * (data/stoic_titles.json) so the same pattern is not reused back to back.
 */
const path = require('path');
const U = require('./util.cjs');
const AI = require('./ai.cjs');

const TITLES_PATH = path.join(U.DATA_DIR, 'stoic_titles.json');

function loadTitles() {
  const d = U.readJson(TITLES_PATH, { titles: [] });
  return Array.isArray(d.titles) ? d : { titles: [] };
}
function recordTitle(title, kind) {
  const d = loadTitles();
  d.titles.push({ t: title, k: kind, at: new Date().toISOString() });
  d.titles = d.titles.slice(-400);
  U.writeJson(TITLES_PATH, d);
}

const clean = (s) => String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();

const CORE_TAGS = ['#stoicism', '#mindset', '#discipline', '#selfimprovement', '#motivation', '#philosophy', '#wisdom', '#innerpeace', '#mentalstrength', '#stoic', '#selfcontrol', '#resilience'];

function hashtags(kind, authorName, n, stoic) {
  const tags = stoic === false ? CORE_TAGS.filter((x) => !/stoic/.test(x)) : CORE_TAGS;
  const pool = U.shuffle(tags).slice(0, n || 3);
  if (authorName && Math.random() < 0.5) pool.push('#' + authorName.replace(/[^A-Za-z]/g, ''));
  if (kind !== 'long') pool.push('#Shorts');
  return pool;
}

function keyWord(text) {
  const ws = String(text || '').toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter((w) => w.length >= 6);
  return ws.sort((a, b) => b.length - a.length)[0] || 'mind';
}

function fallback(o) {
  const a = o.authorName || 'the Stoics';
  const kw = keyWord(o.quote || o.topic);
  const titles = {
    card: [`The ${kw} rule most people ignore`, `Read this before you react`, `Say this when your mind spirals`, `One line for a heavy day`, `This ends overthinking fast`, `You are allowed to slow down`],
    narrated: [`Stop doing this to yourself`, `The answer to a hard day`, `The ${kw} lesson nobody teaches`, `You're tired because of this`, `Do this when life feels heavy`],
    long: [`${o.topic || 'The Stoic Reset'}: a practical guide`, `How the Stoics handled ${kw} (and how you can)`, `The Stoic method for ${kw}`]
  };
  const title = U.pick(titles[o.kind] || titles.card);
  const tags = hashtags(o.kind, o.authorName, 3, o.stoic);
  const body = o.kind === 'long'
    ? `${o.topic || 'A Stoic reset'}: what the Stoics taught, the exact practice, and a 7-day challenge.\n\n${o.chapters || ''}`
    : `“${o.quote}” ${a ? '— ' + a : ''}${o.source ? ' (' + o.source + ')' : ''}\n\nWhat will you do with this today? Tell me below.`;
  return { title, description: `${body}\n\n${tags.join(' ')}`, tags: tags.map((t) => t.replace('#', '').toLowerCase()), hashtags: tags };
}

/**
 * o: { kind:'card'|'narrated'|'long', quote, authorName, source, hook, take, topic, summary, chapters }
 * Returns { title, description, tags[], hashtags[] }.
 */
async function generateMeta(o) {
  const recent = loadTitles().titles.slice(-12).map((x) => x.t);
  const spec = {
    card: 'a 5-second quote Short. Title <= 58 chars. Description 3-4 short lines (<= 300 chars) before hashtags.',
    narrated: 'a 25-second voice-over Short. Title <= 58 chars. Description 3-4 short lines (<= 380 chars) before hashtags.',
    long: 'a 6-8 minute long-form video. Title <= 68 chars with a clear promise. Description: 2-3 sentence summary, then one line per verified quote used, then a natural one-line invitation to subscribe (<= 900 chars before the chapters and hashtags).'
  }[o.kind];
  const system = 'You write YouTube metadata for Deadset, a calm, direct Stoic and mindset channel. No clickbait lies, no ALL CAPS titles, no emoji spam (max one), no hashtags in the title, no angle brackets. Never invent quotes or attributions; only use the quote given. Never mention politics, governments, religion or news.';
  const user = `Write metadata for ${spec}
Facts:
- Quote: ${o.quote ? `"${o.quote}" — ${o.authorName}${o.source ? ' (' + o.source + ')' : ''}` : '(none)'}
${o.hook ? `- Hook line: ${o.hook}\n` : ''}${o.take ? `- Practical take: ${o.take}\n` : ''}${o.topic ? `- Topic: ${o.topic}\n` : ''}${o.summary ? `- Summary: ${o.summary}\n` : ''}
Do not reuse the shape of these recent titles: ${recent.join(' | ') || '(none yet)'}
Return JSON: {"title": "...", "description": "...", "tags": ["8-12 lowercase search tags, each <= 28 chars"], "hashtags": ["3-5 relevant hashtags incl. the # sign${o.kind === 'long' ? '' : ', include #Shorts'}"]}
Title rules: never the pattern "<Author> on <Topic>", never start with the author's name, lead with the viewer's situation or a concrete promise (e.g. "When everything feels like too much", "Do this before you answer that message").
Description rules: sentence 1 states the idea in plain words, sentence 2 gives one concrete thing to do today, last line asks a specific question that invites a comment. Banned words: profound, insight, worth considering, timeless, wisdom.
Author is a Stoic: ${o.stoic ? 'yes' : 'no'}. Use #Stoicism or #Stoic only if yes.
Vary the description opening; do not start with "In this video".`;
  let out = null;
  for (let attempt = 0; attempt < 2 && !out; attempt++) {
    const j = await AI.llmJson(system, user, { maxTokens: 900 });
    if (!j || !j.title || !j.description) continue;
    const title = clean(j.title).replace(/#\S+/g, '').trim().slice(0, 95);
    if (title.length < 12) continue;
    if (/^[A-Z][\w.' -]+ (on|about|says|said|explains) /i.test(title)) continue;
    if (/\b(profound|insight|worth considering)\b/i.test(j.description)) continue;
    if (recent.some((r) => U.jaccard(r, title) > 0.6)) continue;
    const tags = (Array.isArray(j.tags) ? j.tags : []).map((t) => clean(t).toLowerCase().replace(/^#/, '').slice(0, 28)).filter(Boolean).slice(0, 12);
    let hs = (Array.isArray(j.hashtags) ? j.hashtags : []).map((h) => '#' + clean(h).replace(/^#/, '').replace(/\s+/g, '')).filter((h) => h.length > 2).slice(0, 5);
    if (o.kind !== 'long' && !hs.some((h) => h.toLowerCase() === '#shorts')) hs.push('#Shorts');
    if (!o.stoic && o.kind !== 'long') hs = hs.filter((h) => !/^#stoic/i.test(h));
    if (!hs.length) hs = hashtags(o.kind, o.authorName, 3, o.stoic);
    let description = String(j.description).replace(/[<>]/g, '').replace(/#\S+/g, '').replace(/[ \t]+\n/g, '\n').trim();
    if (o.kind === 'long' && o.chapters) description += `\n\n${o.chapters}`;
    description += `\n\n${hs.join(' ')}`;
    out = { title, description: description.slice(0, 4800), tags: tags.length ? tags : hs.map((h) => h.slice(1).toLowerCase()), hashtags: hs };
  }
  return out || fallback(o);
}

module.exports = { generateMeta, recordTitle, loadTitles };
