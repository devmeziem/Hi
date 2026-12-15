'use strict';
/**
 * Self-updating topic ideas for the finance channel. Nothing here is a fixed list: once a week (inside the research job)
 * raw ideas are collected from Google autocomplete, Wikipedia (search + scam/fraud categories) and DuckDuckGo, then ONE AI call
 * curates them into specific beginner-friendly side-income topics saved in data/lane_topics.json.
 * plan.cjs and the long-form planner draw from that file and ground scripts with Wikipedia facts (getFacts).
 * A small built-in list is only the seed and the offline fallback.
 */
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');

const FILE = () => path.join(U.DATA_DIR, 'lane_topics.json');
const SEED = ['dropshipping', 'print on demand', 'reselling thrift finds', 'paid survey sites', 'affiliate marketing', 'crypto airdrops', 'faceless YouTube channels', 'selling AI art', 'flipping domain names', 'online tutoring', 'AI data labeling jobs', 'virtual assistant work', 'cashback and reward apps', 'refund scams', 'fake check overpayment scams', 'reshipping jobs', 'money mule offers', 'paid fake reviews', 'clipping creators for pay', 'selling ebooks on Kindle', 'app and website testing', 'bank sign-up bonuses', 'selling stock photos', 'dividend investing for beginners', 'rental arbitrage', 'ticket reselling', 'gift card scams', 'pump and dump groups', 'online arbitrage', 'selling templates on Etsy', 'pyramid schemes', 'Ponzi schemes', 'romance scams', 'task scams', 'advance-fee fraud', 'signal groups and fake trading coaches'];
const SEEDS_Q = ['side hustle', 'make money online', 'passive income', 'work from home', 'earn money app', 'online scam', 'is it legal to make money', 'get paid to'];
const WIKI_CATS = ['Confidence_tricks', 'Internet_fraud', 'Types_of_fraud', 'Pyramid_and_Ponzi_schemes', 'Online_marketplaces', 'Gig_economy'];

const get = async (url, ms) => { const r = await fetch(url, { headers: { 'User-Agent': 'lane-research/1.0 (YouTube explainer research)' }, signal: AbortSignal.timeout(ms || 12000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
const safe = async (fn) => { try { return await fn(); } catch (_) { return []; } };

async function googleIdeas(seed) {
  const out = [];
  for (const q of [seed, `${seed} legal`, `${seed} scam or real`]) {
    const j = await safe(() => get('https://suggestqueries.google.com/complete/search?client=firefox&q=' + encodeURIComponent(q)));
    (j[1] || []).forEach((x) => out.push(String(x)));
  }
  return out;
}
async function wikiSearch(q) {
  const j = await safe(() => get('https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=8&srsearch=' + encodeURIComponent(q)));
  return ((j.query && j.query.search) || []).map((x) => x.title);
}
async function wikiCategory(cat) {
  const j = await safe(() => get('https://en.wikipedia.org/w/api.php?action=query&list=categorymembers&format=json&cmlimit=40&cmtype=page&cmtitle=' + encodeURIComponent('Category:' + cat)));
  return ((j.query && j.query.categorymembers) || []).map((x) => x.title);
}
async function ddgIdeas(q) {
  const j = await safe(() => get('https://api.duckduckgo.com/?format=json&no_html=1&skip_disambig=1&q=' + encodeURIComponent(q)));
  const out = [];
  (j.RelatedTopics || []).forEach((t) => { if (t.Text) out.push(t.Text.slice(0, 90)); (t.Topics || []).forEach((s) => s.Text && out.push(s.Text.slice(0, 90))); });
  return out.slice(0, 10);
}

function load() { const d = U.readJson(FILE(), { ideas: [] }); return Array.isArray(d.ideas) ? d : { ideas: [] }; }

/** Collect raw ideas from the web, curate with one AI call, merge into data/lane_topics.json. Never throws. */
async function refresh(say) {
  say = say || (() => {});
  if (U.offline()) { say('Topic refresh skipped (offline).'); return null; }
  const raw = [];
  const seeds = U.shuffle(SEEDS_Q).slice(0, 5);
  for (const s of seeds) { raw.push(...await googleIdeas(s)); raw.push(...await ddgIdeas(s)); }
  for (const s of U.shuffle(SEEDS_Q).slice(0, 3)) raw.push(...await wikiSearch(s));
  for (const c of U.shuffle(WIKI_CATS).slice(0, 4)) raw.push(...await wikiCategory(c));
  let pb = null; try { pb = U.readJson(path.join(U.DATA_DIR, 'lane_playbook.json'), null); } catch (_) {}
  if (pb && pb.insights && Array.isArray(pb.insights.topics)) pb.insights.topics.forEach((t) => raw.push(String(t)));
  const uniq = [...new Set(raw.map((x) => String(x).replace(/\s+/g, ' ').trim()).filter((x) => x.length >= 4 && x.length <= 90))].slice(0, 140);
  say(`Topic sources gave ${uniq.length} raw candidates.`);
  if (uniq.length < 10) { say('Too few candidates; topic list unchanged.'); return null; }
  const j = await AI.llmJson(
    'You curate video topics for a YouTube Shorts and long-form channel that explains side hustles for beginners and separates legal ones from illegal ones and from ones that only look legal.',
    `Raw search suggestions, Wikipedia titles and related topics:\n${uniq.join('\n')}\n\nPick or compose up to 25 SPECIFIC topics a beginner can understand in one video (a named side hustle, a scam pattern, or a money mechanism). Digital and global first. Skip people, places, companies, politics and generic words. Mix legal hustles, scams and "looks legal but is not" ones. Do not name real companies.\nReturn JSON only: {"ideas":[{"topic":"3-7 words","angle":"one line: the surprising or useful angle","kind":"legal|scam|depends"}]}`,
    { maxTokens: 1800, prefer: ['groq', 'gemini'] }
  );
  const fresh = ((j && j.ideas) || []).filter((x) => x && x.topic && String(x.topic).length >= 4).map((x) => ({ topic: String(x.topic).trim().slice(0, 60), angle: String(x.angle || '').trim().slice(0, 140), kind: ['legal', 'scam', 'depends'].includes(x.kind) ? x.kind : 'depends', at: new Date().toISOString() }));
  if (!fresh.length) { say('AI could not curate topics; list unchanged.'); return null; }
  const d = load();
  fresh.forEach((f) => { if (!d.ideas.some((o) => U.jaccard(o.topic, f.topic) > 0.6)) d.ideas.push(f); });
  d.ideas = d.ideas.slice(-150);
  d.updated = new Date().toISOString();
  U.writeJson(FILE(), d);
  say(`Topic list now has ${d.ideas.length} ideas (+${fresh.length} curated this week).`);
  return d;
}

/** n topic ideas not used recently: curated file first (newest first), then the seed list. Returns [{topic, angle, kind}]. */
const state = { topic: '' }; // set when a topic from the weekly research was used
const PB_SKIP = /astrolog|fortune|ritual|prosperity|glitch|gta|salary reveal|hand-?wash|soap|mantra|lucky/i;
function playbookIdea(recent) {
  try {
    const pb = U.readJson(path.join(U.DATA_DIR, 'lane_playbook.json'), null);
    const list = ((pb && pb.insights && pb.insights.topics) || []).map((x) => String(x).replace(/\u2011/g, '-').replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim()).filter((x) => x.length >= 8 && x.length <= 80 && !PB_SKIP.test(x));
    const seen = (recent || []).map((r) => String(r.t || r || ''));
    return U.shuffle(list).find((x) => !seen.some((s) => U.jaccard(s, x) > 0.34)) || null;
  } catch (_) { return null; }
}
function pick(n, recent) {
  const out = pick0(n, recent);
  state.topic = '';
  if (Math.random() < 0.4) { // 2 videos in 5 start from a topic found by the weekly research
    const t = playbookIdea(recent);
    if (t) { out.unshift({ topic: t, angle: 'trending in this week\'s research of top finance Shorts', kind: 'depends' }); state.topic = t; return out.slice(0, n); }
  }
  return out;
}
function pick0(n, recent) {
  const seen = (recent || []).map((r) => String(r.t || r || ''));
  const isUsed = (t) => seen.some((s) => U.jaccard(s, t) > 0.34 || s.toLowerCase().includes(String(t).toLowerCase().split(' ')[0]));
  const curated = U.shuffle(load().ideas.slice(-60)).filter((x) => !isUsed(x.topic));
  const seed = U.shuffle(SEED).filter((t) => !isUsed(t)).map((t) => ({ topic: t, angle: '', kind: 'depends' }));
  return curated.concat(seed).slice(0, n);
}

/** Short grounding text for a topic from Wikipedia (then DuckDuckGo). '' when offline or nothing found. */
async function getFacts(topic) {
  if (U.offline() || !topic) return '';
  try {
    const s = await get('https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=' + encodeURIComponent(topic));
    const title = s.query && s.query.search && s.query.search[0] && s.query.search[0].title;
    if (title) {
      const j = await get('https://en.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title.replace(/ /g, '_')));
      if (j && j.extract && j.extract.length > 80) return `${title}: ${j.extract}`.slice(0, 900);
    }
  } catch (_) { /* fall through */ }
  try {
    const j = await get('https://api.duckduckgo.com/?format=json&no_html=1&skip_disambig=1&q=' + encodeURIComponent(topic));
    if (j && j.AbstractText) return String(j.AbstractText).slice(0, 700);
  } catch (_) { /* none */ }
  return '';
}

module.exports = { refresh, pick, state, getFacts, load, SEED };
