'use strict';
/**
 * AI-written, never-fixed title / description / hashtags for every video, informed by research:
 *  - YouTube autocomplete (what people actually search for in the Stoic niche)
 *  - our own channel's real view counts / hashtags (which of our videos worked)
 *  - niche patterns (situation-first hooks, concept names, contrast hooks, modern-life angles)
 * Falls back to randomized templates when no LLM is reachable. Past titles are remembered
 * (data/stoic_titles.json) so the same pattern is not reused back to back.
 */
const path = require('path');
const U = require('./util.cjs');
const AI = require('./ai.cjs');
const Perf = require('./perf.cjs');

const TITLES_PATH = path.join(U.DATA_DIR, 'stoic_titles.json');
const BRAND = ['#Deadset', '#mindwakers'];
const FOOTER = 'Follow Deadset (@mindwakers) for a daily dose of Stoic lessons you can use today.';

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

// Niche hashtag pool (Stoic only). Trend-researched extras come from our own best-performing videos.
const NICHE_TAGS = ['#stoicism', '#stoic', '#marcusaurelius', '#mindset', '#discipline', '#selfimprovement', '#philosophy', '#innerpeace', '#mentalstrength', '#resilience', '#motivation', '#stoicquotes', '#dailystoic', '#selfcontrol'];

/**
 * Final ordered hashtag list. YouTube shows the first three above the title, so: niche, brand, #Shorts.
 * Always includes our name (#Deadset, #mindwakers). Max 9 (YouTube ignores all hashtags past 15).
 */
function buildHashtags(o, llmTags, stats) {
  const seen = new Set();
  const out = [];
  const add = (t) => {
    const h = '#' + String(t || '').replace(/^#/, '').replace(/[^A-Za-z0-9_]/g, '');
    if (h.length < 4 || h.length > 31 || seen.has(h.toLowerCase())) return;
    seen.add(h.toLowerCase());
    out.push(h);
  };
  add('#Stoicism');
  add(BRAND[0]);
  if (o.kind !== 'long') add('#Shorts');
  add(BRAND[1]);
  // our own tags that correlated with higher views
  if (stats && stats.tagScore) {
    Object.keys(stats.tagScore).sort((a, b) => stats.tagScore[b] - stats.tagScore[a]).slice(0, 2).forEach((t) => /stoic|mindset|disciplin|philosoph|marcus|seneca|epictetus/i.test(t) && add(t));
  }
  (llmTags || []).forEach((t) => /^#?(stoic|stoicism)$/i.test(String(t)) || add(t));
  U.shuffle(NICHE_TAGS).forEach(add);
  return out.slice(0, o.kind === 'long' ? 8 : 9);
}

function fallback(o, hs) {
  const titles = {
    card: ['Stoic advice for when your mind is loud', 'Stoicism in one line: read this before you react', 'A Stoic reminder for a heavy day', 'The Stoic rule most people skip', 'Say this when your mind spirals (Stoic)', 'Stoic advice for when you feel stuck'],
    narrated: ['Stoicism says stop doing this to yourself', 'The Stoic answer to a hard day', 'A Stoic lesson nobody teaches you', 'Why you feel tired (the Stoic reason)', 'Do this when life feels heavy (Stoic)'],
    long: [`${o.topic || 'The Stoic Reset'}: a practical Stoicism guide`, `${o.topic || 'The Stoic Reset'}: how to use it today`]
  };
  const title = U.pick(titles[o.kind] || titles.card);
  return finish(o, title, o.kind === 'long' ? `${o.topic || 'A Stoic reset'}: what the Stoics taught, the exact practice, and a 7-day challenge.` : 'Read it slowly, then pick one small thing to do with it today. What will you do with this? Tell me below.', hs, []);
}

function finish(o, title, body, hs, tags) {
  let description = String(body).replace(/[<>]/g, '').replace(/#\S+/g, '').replace(/[ \t]+\n/g, '\n').trim();
  if (o.kind !== 'long' && o.quote) description = `“${o.quote}” — ${o.authorName}\n\n${description}`;
  if (o.kind === 'long' && o.chapters) description += `\n\n${o.chapters}`;
  description += `\n\n${FOOTER}\n\n${hs.join(' ')}`;
  const base = hs.map((h) => h.slice(1).toLowerCase());
  const all = [];
  tags.concat(['stoicism', 'stoic quotes', 'deadset', 'mindwakers', 'stoic mindset'], base).forEach((t) => {
    const x = clean(t).toLowerCase().replace(/^#/, '').slice(0, 28);
    if (x && !all.includes(x)) all.push(x);
  });
  let n = 0;
  const kept = all.filter((t) => (n += t.length + 1) < 440).slice(0, 15);
  return { title, description: description.slice(0, 4800), tags: kept, hashtags: hs };
}

/**
 * o: { kind:'card'|'narrated'|'long', quote, authorName, source, hook, take, topic, summary, chapters }
 * Returns { title, description, tags[], hashtags[] }.
 */
async function generateMeta(o) {
  const recent = loadTitles().titles.slice(-12).map((x) => x.t);
  let research = { suggestions: [], stats: null };
  try {
    research = await Perf.research(o.topic ? [o.topic] : o.authorName ? [String(o.authorName).toLowerCase()] : []);
  } catch (_) {}
  const stats = research.stats;
  const hsDefault = buildHashtags(o, [], stats);
  const spec = {
    card: 'a 5-7 second Stoic quote Short. Title 45-65 chars.',
    narrated: 'a 25-second voice-over Stoic Short. Title 45-65 chars.',
    long: 'a 6-8 minute Stoic long-form video. Title 55-68 chars with a clear promise.'
  }[o.kind];
  const wantWords = o.kind === 'long' ? '90-140 words (before chapters)' : '70-110 words';
  const system = 'You write YouTube metadata for Deadset, a calm, direct Stoic mindset channel. No clickbait lies, no ALL CAPS titles, no emoji spam (max one in the description, none in the title), no hashtags in the title, no angle brackets. Never invent quotes or attributions; only use the quote given. Never mention politics, governments, religion or news.';
  const perfLines = stats
    ? `Our own recent videos by views (learn from the best, do not copy):\n${stats.top.map((v) => `- ${v.views} views: ${v.title}`).join('\n')}\nWeakest: ${stats.bottom.map((v) => `${v.views} views: ${v.title}`).join(' | ')}\n`
    : '';
  const user = `Write metadata for ${spec}
Facts:
- Quote: ${o.quote ? `"${o.quote}" — ${o.authorName}${o.source ? ' (' + o.source + ')' : ''}` : '(none)'}
${o.hook ? `- Hook line: ${o.hook}\n` : ''}${o.take ? `- Practical take: ${o.take}\n` : ''}${o.topic ? `- Topic: ${o.topic}\n` : ''}${o.summary ? `- Summary: ${o.summary}\n` : ''}
Research (use it):
- What people type into YouTube search in this niche right now: ${research.suggestions.length ? research.suggestions.join('; ') : '(unavailable)'}
${perfLines}- Niche patterns that work: situation-first titles ("When you keep overthinking everything"), concept names (memento mori, amor fati, dichotomy of control, premeditatio malorum), contrast hooks ("what a former slave teaches about..."), modern-life angles (social media, FOMO, burnout, comparison), "Stoic"/"Stoicism" within the first 5 words.
Title rules: one primary keyword in the first 5 words (pick the best match from the search phrases above that fits THIS quote), never the pattern "<Author> on <Topic>", never start with the author's name, no all caps, must truthfully fit the quote. Do not reuse the shape of these recent titles: ${recent.join(' | ') || '(none yet)'}
Description rules (${wantWords}): sentence 1 states the idea in plain words using the primary keyword, 2-3 sentences explaining it in everyday life, one concrete thing to do today, last line asks a specific question that invites a comment. Plain text only, no hashtags, no "In this video". Banned words: profound, insight, worth considering, timeless, wisdom.
Return JSON: {"title": "...", "description": "...", "tags": ["10-14 lowercase search tags taken from the search phrases and topic, each <= 28 chars"], "hashtags": ["3-5 niche hashtags with # (no #Shorts, no brand tags)"]}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const j = await AI.llmJson(system, user, { maxTokens: 1100 });
    if (!j || !j.title || !j.description) continue;
    const title = clean(j.title).replace(/#\S+/g, '').trim().slice(0, 95);
    if (title.length < 12) continue;
    if (title === title.toUpperCase()) continue;
    if (/^[A-Z][\w.' -]+ (on|about|says|said|explains) /i.test(title)) continue;
    if (/\b(profound|insight|worth considering)\b/i.test(j.description)) continue;
    if (recent.some((r) => U.jaccard(r, title) > 0.6)) continue;
    const tags = (Array.isArray(j.tags) ? j.tags : []).map((t) => clean(t).toLowerCase().replace(/^#/, '').slice(0, 28)).filter(Boolean).slice(0, 14);
    const hs = buildHashtags(o, Array.isArray(j.hashtags) ? j.hashtags : [], stats);
    return finish(o, title, j.description, hs, tags);
  }
  return fallback(o, hsDefault);
}

module.exports = { generateMeta, recordTitle, loadTitles, buildHashtags };
