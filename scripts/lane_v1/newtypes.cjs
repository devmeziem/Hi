'use strict';
/**
 * Extra video types for the finance channel, chosen from what the channel posted before (money quotes, start-small guides, business guru lessons).
 *  - money_quote: a REAL quote (fetched from Wikiquote, or a small built-in list of well known ones). The AI never invents the quote.
 *  - start_small: how to start a small business with little money and simple tools (digital or physical).
 *  - guru_lesson: what a well known investor / founder did and what a beginner can copy (grounded with Wikipedia facts).
 * Subject pools below are only seeds; the weekly playbook (data/lane_playbook.json) adds trending guru and money topics.
 */
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const Topics = require('./topics.cjs');

const NEW_SHORT = ['money_quote', 'start_small', 'guru_lesson'];
const NEW_LONG = ['start_small_guide', 'guru_lessons'];

const GURUS = ['Warren Buffett', 'Charlie Munger', 'Benjamin Graham', 'Ray Dalio', 'Peter Lynch', 'John Bogle', 'Sam Walton', 'Ingvar Kamprad', 'Henry Ford', 'Andrew Carnegie', 'John D. Rockefeller', 'Sara Blakely', 'Jack Ma', 'Aliko Dangote', 'Tony Elumelu', 'Jeff Bezos', 'Steve Jobs', 'Howard Schultz', 'Colonel Sanders', 'Ray Kroc', 'Madam C. J. Walker', 'Oprah Winfrey', 'Robert Kiyosaki', 'George Soros', 'Jim Simons'];

const SMALL = [
  { t: 'selling snacks or small food items from home', k: 'physical' }, { t: 'thrift flipping: buying cheap used items and reselling', k: 'physical' },
  { t: 'a phone accessories and repair stand', k: 'physical' }, { t: 'a laundry and ironing pickup service', k: 'physical' },
  { t: 'a mobile car wash with a bucket and a pressure sprayer', k: 'physical' }, { t: 'baking and selling cakes from a home kitchen', k: 'physical' },
  { t: 'a small poultry or egg business', k: 'physical' }, { t: 'a tailoring or clothing alteration service', k: 'physical' },
  { t: 'selling cold drinks or zobo and juice in a good spot', k: 'physical' }, { t: 'a small printing and lamination service', k: 'physical' },
  { t: 'print on demand t-shirt designs', k: 'digital' }, { t: 'freelance video editing with just a laptop', k: 'digital' },
  { t: 'managing social media pages for small shops', k: 'digital' }, { t: 'selling digital templates and planners', k: 'digital' },
  { t: 'online tutoring in a subject you know', k: 'digital' }, { t: 'a faceless YouTube or TikTok channel with free tools', k: 'digital' },
  { t: 'writing and design for small business owners', k: 'digital' }, { t: 'a small online reselling shop with no stock', k: 'digital' },
  { t: 'a newsletter or blog that earns from ads and affiliate links', k: 'digital' }, { t: 'selling stock photos or short video clips', k: 'digital' }
];

// well known quotes, used only when Wikiquote cannot be reached. [person, quote]
const FALLBACK_QUOTES = [
  ['Warren Buffett', 'Price is what you pay. Value is what you get.'],
  ['Warren Buffett', 'Be fearful when others are greedy, and greedy when others are fearful.'],
  ['Warren Buffett', 'Risk comes from not knowing what you are doing.'],
  ['Warren Buffett', 'Someone is sitting in the shade today because someone planted a tree a long time ago.'],
  ['Charlie Munger', 'Take a simple idea and take it seriously.'],
  ['Charlie Munger', 'Invert, always invert.'],
  ['Benjamin Graham', 'The investor\'s chief problem, and even his worst enemy, is likely to be himself.'],
  ['Ray Dalio', 'Pain plus reflection equals progress.']
];

const get = async (url) => { const r = await fetch(url, { headers: { 'User-Agent': 'lane-research/1.0 (YouTube explainer research)' }, signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };

function playbookTopics() {
  try { const pb = U.readJson(path.join(U.DATA_DIR, 'lane_playbook.json'), null); return (pb && pb.insights && Array.isArray(pb.insights.topics)) ? pb.insights.topics.map(String) : []; } catch (_) { return []; }
}
/** a guru named in this week's research, else from the seed list */
function pickGuru(recent) {
  const seen = (recent || []).map((r) => String(r.t || '').toLowerCase());
  const fromPlaybook = GURUS.filter((g) => playbookTopics().join(' ').toLowerCase().includes(g.toLowerCase().split(' ').pop()));
  const pool = U.shuffle(fromPlaybook.concat(fromPlaybook, GURUS)); // trending names count double
  return pool.find((g) => !seen.some((s) => s.includes(g.toLowerCase().split(' ').pop()))) || pool[0];
}
function pickSmall(recent) {
  const seen = (recent || []).map((r) => String(r.t || ''));
  const pool = U.shuffle(SMALL).filter((x) => !seen.some((s) => U.jaccard(s, x.t) > 0.3));
  return (pool[0] || U.shuffle(SMALL)[0]);
}

/** Real quotes of a person from Wikiquote (top level bullets only). [] when offline or not found. */
async function wikiquotes(person) {
  if (U.offline()) return [];
  try {
    const j = await get(`https://en.wikiquote.org/w/api.php?action=parse&page=${encodeURIComponent(person.replace(/ /g, '_'))}&prop=wikitext&format=json&formatversion=2`);
    const txt = (j.parse && j.parse.wikitext) || '';
    const out = [];
    for (const line of txt.split('\n')) {
      if (!/^\* (?!\*)/.test(line)) continue;
      let q = line.replace(/^\*\s*/, '').replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/<[^>]*>/g, '').replace(/'''?/g, '').replace(/\{\{[^}]*\}\}/g, '').replace(/\s+/g, ' ').trim();
      if (q.length >= 35 && q.length <= 130 && !/[\[\]{}|=]/.test(q) && !/http|www\./i.test(q)) out.push(q);
    }
    return out;
  } catch (_) { return []; }
}

/** one real quote not used recently: {person, quote} */
async function pickQuote(recent) {
  const seen = (recent || []).map((r) => String(r.t || '').toLowerCase()).join(' | ');
  const people = U.shuffle(['Warren Buffett', 'Charlie Munger', 'Benjamin Graham', 'Ray Dalio', 'Peter Lynch', 'Jim Rohn', 'Benjamin Franklin', 'Henry Ford', 'Andrew Carnegie', 'Napoleon Hill']).slice(0, 4);
  for (const p of people) {
    const list = U.shuffle(await wikiquotes(p)).filter((q) => !seen.includes(q.toLowerCase().slice(0, 30)));
    if (list.length) return { person: p, quote: list[0] };
  }
  const fb = U.shuffle(FALLBACK_QUOTES).filter(([, q]) => !seen.includes(q.toLowerCase().slice(0, 30)));
  const [person, quote] = (fb[0] || FALLBACK_QUOTES[0]);
  return { person, quote };
}

const FORMAT_TEXT = {
  money_quote: 'A MONEY QUOTE Short. Scene 1 = hook (verdict "none") that teases the quote without saying it. Scene 2 = the person (one line on who they are) then the quote spoken word for word. Scene 3 = what the quote really means in plain words, with a small everyday example. Scene 4 = how a beginner with little money can use it this week (one concrete action). Scene 5 = a short closing line that invites the viewer to think about it (verdict "none").',
  start_small: 'A START-SMALL Short about starting one small business with little money and simple tools. Scene 1 = hook (verdict "none"). Scene 2 = what the business is and who pays you, in plain words. Scene 3 = the tools and the rough start-up cost (approximate USD range, amount counter allowed) and where to find the first customers. Scene 4 = the first steps this week plus the main catch or mistake. Scene 5 = a closing line that costs and rules differ by country, with one question for the viewer (verdict "none").',
  guru_lesson: 'A GURU LESSON Short: ONE lesson from a well known investor or founder that a beginner can copy. Scene 1 = hook (verdict "none"). Scene 2 = who the person is and one documented fact from the grounding facts. Scene 3 = the lesson in plain words. Scene 4 = how a beginner with little money applies it this week (concrete, small). Scene 5 = a closing line, not personal financial advice (verdict "none").'
};
const LONG_TEXT = {
  start_small_guide: 'START-SMALL GUIDE on ONE small business a beginner can start with little money and simple tools (digital or physical, as the topic says). Chapters (adapt names): what it is and who pays you; the real start-up cost and the tools you need (cheap options first); finding the first customers; pricing and a simple example of income and costs (illustrative, never a promise); the common mistakes; legal basics and taxes (they differ by country); a 7-day starter plan; recap.',
  guru_lessons: 'GURU LESSONS: what a well known investor or founder did and what a beginner with little money can copy. Chapters (adapt names): who they are (documented facts only); the early years and first money; the core habits or rules; one famous decision explained simply; the mistakes and what they learned; how to apply each lesson with a small budget; what NOT to copy; recap. Use only the grounding facts for specifics about the person; keep everything else general. Neutral, respectful tone; no accusations.'
};

/** subject + facts for a new format. Returns {topic, subjectLine, facts, hustles, quote?} */
async function prepare(format, recent) {
  if (format === 'money_quote' ) {
    const q = await pickQuote(recent);
    const facts = await Topics.getFacts(q.person);
    return { topic: `${q.person} quote`, hustles: [q.person, q.quote.split(' ').slice(0, 5).join(' ')], quote: q, facts, subjectLine: `the quote is by ${q.person}: "${q.quote}". Say it EXACTLY word for word in scene 2, never change or invent quotes.` };
  }
  if (format === 'guru_lesson' || format === 'guru_lessons') {
    const g = pickGuru(recent);
    const facts = await Topics.getFacts(g);
    return { topic: `${g} lessons`, hustles: [g], facts, subjectLine: `the person is ${g}. Use only the grounding facts for facts about them; say nothing negative or unproven.` };
  }
  const s = pickSmall(recent);
  const facts = await Topics.getFacts(s.t.split(':')[0]);
  return { topic: `start small: ${s.t}`, hustles: [s.t], facts, subjectLine: `the small business is: ${s.t} (${s.k}). Give approximate USD costs and say they vary by country.` };
}

module.exports = { NEW_SHORT, NEW_LONG, FORMAT_TEXT, LONG_TEXT, prepare, pickGuru, pickSmall, pickQuote, wikiquotes, GURUS, SMALL };
