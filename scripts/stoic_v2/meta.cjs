'use strict';
/**
 * AI-written title / description / hashtags / search phrases for every video. No templates, no fallbacks:
 * if the AI cannot produce valid metadata after 3 tries, this throws and the run stops (nothing generic is posted).
 * Research inputs: YouTube autocomplete (what people type), our own channel's view counts and hashtags.
 */
const path = require('path');
const U = require('./util.cjs');
const AI = require('./ai.cjs');
const Perf = require('./perf.cjs');

const TITLES_PATH = path.join(U.DATA_DIR, 'stoic_titles.json');
const BRAND = ['#Deadset', '#mindwakers'];
const FOOTER = 'Follow Deadset (@mindwakers) for a daily dose of Stoic lessons you can use today.';
const EMOJI = new RegExp('[' + [[0x1F000, 0x1FFFF], [0x2600, 0x27BF], [0x23E9, 0x23FF]].map(([a, b]) => String.fromCodePoint(a) + '-' + String.fromCodePoint(b)).join('') + String.fromCodePoint(0xFE0F) + String.fromCodePoint(0x200D) + ']', 'gu');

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

// Stoic-only pool for padding the hashtag line. Our own best-performing tags are added first when known.
const NICHE_TAGS = ['#stoicism', '#stoic', '#marcusaurelius', '#mindset', '#discipline', '#selfimprovement', '#philosophy', '#innerpeace', '#mentalstrength', '#resilience', '#motivation', '#stoicquotes', '#dailystoic', '#selfcontrol'];

/** Ordered hashtags: the first three show above the title: #Stoicism, #Deadset, #Shorts. Always includes our name. */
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
  if (stats && stats.tagScore) {
    Object.keys(stats.tagScore).sort((a, b) => stats.tagScore[b] - stats.tagScore[a]).slice(0, 2).forEach((t) => /stoic|mindset|disciplin|philosoph|marcus|seneca|epictetus/i.test(t) && add(t));
  }
  (llmTags || []).forEach((t) => /^#?(stoic|stoicism)$/i.test(String(t)) || add(t));
  U.shuffle(NICHE_TAGS).forEach(add);
  return out.slice(0, o.kind === 'long' ? 8 : 9);
}

function compose(o, title, body, searches, hs, tags) {
  let description = String(body).replace(/[<>]/g, '').replace(EMOJI, '').replace(/#\S+/g, '').replace(/[ \t]+\n/g, '\n').trim();
  if (o.kind !== 'long' && o.quote) description = `“${o.quote}” — ${o.authorName}\n\n${description}`;
  if (o.steps && o.steps.length) {
    description += `\n\n${o.hook ? o.hook.replace(/[.!?]*$/, ':') : 'Steps:'}\n` + o.steps.map((s) => `${s.n}. ${s.line}`).join('\n');
  }
  if (o.kind === 'long' && o.chapters) description += `\n\n${o.chapters}`;
  description += `\n\nRelated searches:\n${searches.slice(0, 5).join('\n')}`;
  description += `\n\n${FOOTER}\n\n${hs.join(' ')}`;
  const all = [];
  tags.concat(searches, ['stoicism', 'stoic quotes', 'deadset', 'mindwakers']).forEach((t) => {
    const x = clean(t).toLowerCase().replace(/^#/, '').slice(0, 40);
    if (x && !all.includes(x)) all.push(x);
  });
  let n = 0;
  const kept = all.filter((t) => (n += t.length + 1) < 450).slice(0, 15);
  return { title, description: description.slice(0, 4800), tags: kept, hashtags: hs, searches };
}

/**
 * o: { kind:'card'|'narrated'|'long', quote, authorName, source, hook, steps:[{n,line}], situation, topic, summary, chapters }
 * Returns { title, description, tags[], hashtags[], searches[] }. Throws if the AI cannot deliver.
 */
async function generateMeta(o) {
  const recent = loadTitles().titles.slice(-12).map((x) => x.t);
  let research = { suggestions: [], stats: null };
  try {
    research = await Perf.research(o.topic ? [o.topic] : o.situation ? [o.situation] : o.authorName ? [String(o.authorName).toLowerCase()] : []);
  } catch (_) {}
  const stats = research.stats;
  const spec = {
    card: 'a 5-7 second Stoic quote Short. Title 40-62 characters.',
    narrated: `a 30-second Stoic list Short ("${o.steps ? o.steps.length : 3} ways..."). Title 40-62 characters and it MUST start with the digit ${o.steps ? o.steps.length : 3}.`,
    long: 'a 6-8 minute Stoic long-form video. Title 55-68 characters with a clear promise.'
  }[o.kind];
  const wantWords = o.kind === 'long' ? '90-140 words' : '60-100 words';
  const system = 'You write YouTube metadata for Deadset, a calm, direct Stoic mindset channel. Natural, grammatical English a real person would write. No clickbait lies, no ALL CAPS titles, no emojis, no hashtags in the title, no angle brackets. Never invent quotes or attributions. Never mention politics, governments, religion or news.';
  const perfLines = stats
    ? `Our own recent videos by views (learn from the best, do not copy):\n${stats.top.map((v) => `- ${v.views} views: ${v.title}`).join('\n')}\nWeakest: ${stats.bottom.map((v) => `${v.views} views: ${v.title}`).join(' | ')}\n`
    : '';
  let hint = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const user = `Write metadata for ${spec}
Facts:
- Quote: ${o.quote ? `"${o.quote}" — ${o.authorName}` : '(none)'}
${o.situation ? `- Situation the video is about: ${o.situation}\n` : ''}${o.hook ? `- Spoken hook: ${o.hook}\n` : ''}${o.steps ? `- Steps shown: ${o.steps.map((s) => s.line).join(' | ')}\n` : ''}${o.topic ? `- Topic: ${o.topic}\n` : ''}${o.summary ? `- Summary: ${o.summary}\n` : ''}
Research (use it):
- What people type into YouTube search in this niche right now: ${research.suggestions.length ? research.suggestions.join('; ') : '(unavailable)'}
${perfLines}- Patterns that work: situation-first titles ("When you keep overthinking everything"), list titles ("3 Stoic rules for a bad week"), concept names (memento mori, amor fati, dichotomy of control, premeditatio malorum), modern-life angles (social media, FOMO, burnout, comparison), "Stoic"/"Stoicism" within the first 5 words.
Title rules: reads like a real, complete English phrase (BAD examples: "Stoicism in Chaos Found", "Stoicism for Inner Strength"), one primary keyword in the first 5 words, never the pattern "<Author> on <Topic>", never starts with the author's name, no all caps, must truthfully fit the video. Do not reuse the shape of these recent titles: ${recent.join(' | ') || '(none yet)'}
Description rules (${wantWords}): do NOT repeat the quote or the list (they are added automatically). Sentence 1 states the idea in plain words using the primary keyword; 2-3 sentences on how it plays out in everyday life; last line asks one specific question that invites a comment. Plain text, no hashtags, no emojis, no "In this video". Banned words: profound, insight, worth considering, timeless, wisdom.
Search phrases: 8 phrases a viewer would really type on YouTube to find this exact video (3-7 words each, lowercase, use the autocomplete phrases above when they fit, include "stoic" in most).
${hint}Return JSON: {"title": "...", "description": "...", "searches": ["8 search phrases"], "tags": ["8-10 lowercase tags, each <= 28 chars"], "hashtags": ["3-5 niche hashtags with # (no #Shorts, no brand tags)"]}`;
    const j = await AI.llmJson(system, user, { maxTokens: 1200, prefer: ['gemini', 'groq'] });
    if (!j || !j.title || !j.description) { U.log(`meta attempt ${attempt + 1}: AI returned unusable JSON`); hint = 'Previous attempt was unusable JSON. '; continue; }
    let title = clean(j.title).replace(/#\S+/g, '').replace(EMOJI, '').trim();
    title = title.charAt(0).toUpperCase() + title.slice(1);
    const searches = (Array.isArray(j.searches) ? j.searches : []).map((s) => clean(s).toLowerCase().replace(/[^a-z0-9' ]/g, '').trim()).filter((s) => s.split(' ').length >= 2 && s.split(' ').length <= 9 && s.length <= 70).filter((s, i, a) => a.indexOf(s) === i);
    const problem =
      title.length < 18 || title.length > 70 ? 'Title must be 18-70 characters (40-62 is ideal).' :
      title.split(' ').length < 3 ? 'Title needs at least 3 words.' :
      title === title.toUpperCase() ? 'Title must not be all caps.' :
      /^(marcus aurelius|marcus|seneca|epictetus|musonius rufus|musonius|zeno|cleanthes|cato)\s+(on|about|says|said|explains)\b/i.test(title) ? 'Do not use "<Author> on <Topic>".' :
      (o.kind === 'narrated' && o.steps && !new RegExp('^' + o.steps.length + '\\b').test(title)) ? `Title must start with the digit ${o.steps.length}.` :
      /\b(profound|insight|worth considering)\b/i.test(j.description) ? 'Description used a banned word.' :
      (o.quote && String(j.description).toLowerCase().includes(o.quote.toLowerCase().slice(0, 28))) ? 'Description repeated the quote.' :
      recent.some((r) => U.jaccard(r, title) > 0.6) ? 'Title is too similar to a recent title.' :
      searches.length < 3 ? 'Need at least 3 search phrases (2-8 words each).' : '';
    if (problem) { hint = `Previous attempt was rejected: ${problem} Fix it.\n`; U.log(`meta attempt ${attempt + 1} rejected: ${problem} (title: "${title}")`); continue; }
    const judge = attempt >= 2 ? { ok: true } : await AI.llmJson('You are a YouTube editor. Reject only titles that are ungrammatical, nonsensical, misleading or about something else. Paraphrases and synonyms of the hook are fine; do not ask for exact wording.', `Title: "${title}"\nVideo: ${o.quote ? `quote "${o.quote}"` : o.topic}${o.hook ? `; hook "${o.hook}"` : ''}.\nIs the title natural, grammatical English that truthfully fits this video? JSON only: {"ok": true or false, "problem": "..."}`, { maxTokens: 120, prefer: ['gemini', 'groq'] });
    if (!judge || judge.ok !== true) { U.log(`meta attempt ${attempt + 1} title judged bad: "${title}" ${judge && judge.problem ? '- ' + judge.problem : ''}`); hint = `Previous title "${title}" was rejected by the editor${judge && judge.problem ? ': ' + judge.problem : ''}. Write a clearer one.\n`; continue; }
    const tags = (Array.isArray(j.tags) ? j.tags : []).map((t) => clean(t).toLowerCase().replace(/^#/, '').slice(0, 28)).filter(Boolean).slice(0, 10);
    const hs = buildHashtags(o, Array.isArray(j.hashtags) ? j.hashtags : [], stats);
    return compose(o, title, j.description, searches, hs, tags);
  }
  throw new Error('Metadata generation failed after 3 attempts (no usable title/description). Nothing was posted.');
}

module.exports = { generateMeta, recordTitle, loadTitles, buildHashtags };
