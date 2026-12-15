'use strict';
/** AI-written title / description / tags for a finance channel. Soft rules: a weak title is trimmed or accepted, and if the AI fails three times a plain title is built from the script, so a finished video is never lost to metadata. */
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');

const TITLES_PATH = path.join(U.DATA_DIR, 'lane_titles.json');
const EMOJI = new RegExp('[' + [[0x1F000, 0x1FFFF], [0x2600, 0x27BF], [0x23E9, 0x23FF]].map(([a, b]) => String.fromCodePoint(a) + '-' + String.fromCodePoint(b)).join('') + String.fromCodePoint(0xFE0F) + String.fromCodePoint(0x200D) + ']', 'gu');
const BANNED = /\b(guarantee[sd]?|get rich|rich quick|risk[- ]free|secret|hack|millionaire|\$\d+k)\b/i;
const DISCLAIMER = 'Figures are approximate and vary a lot by country. This is general information, not financial or legal advice - rules and taxes differ where you live, so check your local rules.';
const followLine = (ch) => `Follow ${(ch && (ch.handle || ch.title)) || 'us'} for more side income ideas, and which ones are legal, which are not, and which only look safe.\nXenvest x LaneCash: one channel, one team. More at https://lanecash.name.ng`;
const NICHE = ['#MakeMoneyOnline', '#SideIncome', '#OnlineJobs', '#FinanceTips', '#SideHustleIdeas', '#MoneyTips', '#WorkFromHome'];
const NEWF = { money_quote: ['#MoneyQuotes', '#Investing'], start_small: ['#SmallBusiness', '#StartABusiness', '#LowCapital'], guru_lesson: ['#MoneyLessons', '#Investing', '#BusinessTips'] };
const VERDICT_LABEL = { legal: 'LEGAL', illegal: 'ILLEGAL', scam: 'SCAM PATTERN', risky: 'RISKY', depends: 'DEPENDS ON THE COUNTRY' };

/** Google autocomplete = what people really type into Google. Free, no key, never throws. */
async function googleSuggest(q) {
  if (U.offline()) return [];
  try {
    const r = await fetch('https://suggestqueries.google.com/complete/search?client=firefox&q=' + encodeURIComponent(q), { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    return (j[1] || []).map((x) => String(x).toLowerCase().trim()).filter((x) => x.length >= 8 && x.length <= 70 && !/[.:\/@]/.test(x));
  } catch (_) { return []; }
}

const clean = (s) => String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();

function loadTitles() {
  const d = U.readJson(TITLES_PATH, { titles: [] });
  return Array.isArray(d.titles) ? d : { titles: [] };
}
function recordTitle(title, kind) {
  const d = loadTitles();
  d.titles.push({ t: title, k: kind, at: new Date().toISOString() });
  d.titles = d.titles.slice(-300);
  U.writeJson(TITLES_PATH, d);
}

function hashtags(llm, channel, base) {
  const seen = new Set();
  const out = [];
  const add = (t) => {
    const h = '#' + String(t || '').replace(/^#/, '').replace(/[^A-Za-z0-9_]/g, '');
    if (h.length < 4 || h.length > 31 || seen.has(h.toLowerCase())) return;
    seen.add(h.toLowerCase());
    out.push(h);
  };
  (base && base.length ? base : ['#SideHustle']).forEach(add);
  add(String((channel && channel.title) || '').replace(/[^A-Za-z0-9]/g, '')); // brand tag follows the auto-detected channel name
  add('#Xenvest');
  add('#LaneCash');
  add('#Shorts');
  (llm || []).forEach(add);
  U.shuffle(NICHE).forEach(add);
  return out.slice(0, 10);
}

async function generateMeta(plan, channel) {
  const recent = loadTitles().titles.slice(-12).map((x) => x.t);
  const isNew = !!NEWF[plan.format];
  const steps = isNew ? [] : plan.scenes.filter((s) => s.verdict !== 'none');
  const facts = plan.scenes.map((s, i) => `${i + 1}. [${s.verdict}] ${s.heading}: ${s.narration}`).join('\n');
  const system = isNew ? 'You write YouTube metadata for a global finance and small-business channel for beginners with little money. Natural, grammatical English. No clickbait lies, no ALL CAPS titles, no emojis, no hashtags in the title, no angle brackets, no income promises. You may name the famous person the video is about, but never invent claims about them.' : 'You write YouTube metadata for a global finance channel about side income that separates legal, illegal and "looks legal but is not" side hustles. Natural, grammatical English. No clickbait lies, no ALL CAPS titles, no emojis, no hashtags in the title, no angle brackets, no income promises. Never name real companies or people.';
  const NEWHINT = { money_quote: 'This is a money quote video: put the person and the idea in the title ("Warren Buffett on price vs value").', start_small: 'This is a start-a-small-business video: the title says the business and low startup cost.', guru_lesson: 'This is a lesson-from-a-famous-investor-or-founder video: the title names the person and the lesson.' }[plan.format] || '';
  let hint = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const user = `Write metadata for a 30-45 second Short (format: ${plan.format}, topic: ${plan.topic}).
Script (scene, verdict, text):
${facts}
Title rules: 35-68 characters, a complete natural phrase, reads like a real search or curiosity hook ("3 side hustles: which one is illegal?", "This side hustle looks legal but can get you charged"), a primary keyword in the first 5 words (${isNew ? 'the person or the business idea' : 'side hustle / side income / online job'}), never promise earnings, must truthfully fit this script, not all caps. ${NEWHINT} Do not reuse the shape of recent titles: ${recent.join(' | ') || '(none yet)'}
Description rules (50-90 words): sentence 1 states plainly what the video explains using the primary keyword; 2-3 sentences on why it matters to a beginner with little money; last line asks one specific question inviting a comment. ${isNew ? '' : 'Do NOT list the hustles or verdicts (added automatically). '}No hashtags, no emojis, no "In this video", no URLs.
Search phrases: 8 phrases a viewer would really type on YouTube to find this video (3-7 words each, lowercase).
${hint}Return JSON: {"title": "...", "description": "...", "searches": ["8 phrases"], "tags": ["8-10 lowercase tags, each <= 28 chars"], "hashtags": ["3-5 niche hashtags with # (no #Shorts, no brand tags)"]}`;
    const j = await AI.llmJson(system, user, { maxTokens: 1500, prefer: ['gemini', 'groq', 'cloudflare'] });
    if (!j || !j.title || !j.description) { U.log(`meta attempt ${attempt + 1}: AI returned unusable JSON`); hint = 'Previous attempt was unusable JSON. '; continue; }
    let title = clean(j.title).replace(/#\S+/g, '').replace(EMOJI, '').trim();
    title = title.charAt(0).toUpperCase() + title.slice(1);
    const searches = (Array.isArray(j.searches) ? j.searches : []).map((s) => clean(s).toLowerCase().replace(/[^a-z0-9' ]/g, '').trim()).filter((s) => s.split(' ').length >= 2 && s.split(' ').length <= 9 && s.length <= 70).filter((s, i, a) => a.indexOf(s) === i);
    if (title.length > 70) title = title.slice(0, 70).replace(/\s+\S*$/, '').replace(/[,:;\-\s]+$/, '');
    const problem =
      title.length < 20 ? 'Title must be 20-70 characters (35-65 is ideal).' :
      title.split(' ').length < 3 ? 'Title needs at least 3 words.' :
      title === title.toUpperCase() ? 'Title must not be all caps.' :
      BANNED.test(title) || BANNED.test(j.description) ? 'Banned hype word (guarantee, get rich, secret, hack, risk-free...).' :
      /\b(profound|insight|worth considering)\b/i.test(j.description) ? 'Description used a banned word.' :
      attempt < 1 && recent.some((r) => U.jaccard(r, title) > 0.6) ? 'Title is too similar to a recent title.' : '';
    if (problem) { hint = `Previous attempt was rejected: ${problem} Fix it.\n`; U.log(`meta attempt ${attempt + 1} rejected: ${problem} (title: "${title}")`); continue; }
    const judge = attempt >= 1 ? { ok: true } : await AI.llmJson('You are a YouTube editor. Reject only titles that are ungrammatical, misleading, promise income, or do not fit the script.', `Title: "${title}"\nScript:\n${facts}\nIs the title natural, grammatical English that truthfully fits this script and makes no income promise? JSON only: {"ok": true or false, "problem": "..."}`, { maxTokens: 120, prefer: ['gemini', 'groq'] });
    if (!judge || judge.ok !== true) { U.log(`meta attempt ${attempt + 1} title judged bad: "${title}" ${judge && judge.problem ? '- ' + judge.problem : ''}`); hint = `Previous title "${title}" was rejected by the editor${judge && judge.problem ? ': ' + judge.problem : ''}. Write a clearer one.\n`; continue; }
    const tags = (Array.isArray(j.tags) ? j.tags : []).map((t) => clean(t).toLowerCase().replace(/^#/, '').slice(0, 28)).filter(Boolean).slice(0, 10);
    const hs = hashtags(Array.isArray(j.hashtags) ? j.hashtags : [], channel, NEWF[plan.format]);
    let description = clean(String(j.description).replace(/#\S+/g, '').replace(EMOJI, ''));
    description = description.replace(/([.!?]) /g, '$1 ');
    const verdictLines = steps.map((s, i) => `${plan.format === 'verdict_list' && s.num ? s.num : i + 1}. ${s.heading} - ${VERDICT_LABEL[s.verdict] || s.verdict.toUpperCase()}`).join('\n');
    const gq = [];
    for (const q of (isNew ? [plan.topic] : [plan.topic, (plan.hustles || [])[0] ? `${plan.hustles[0]} legal` : '', 'side hustle ' + ((plan.hustles || [])[0] || '')]).filter((x) => x && x.trim().length > 5)) {
      (await googleSuggest(q)).forEach((x) => { if (!gq.includes(x) && !searches.includes(x)) gq.push(x); });
    }
    const googleLines = gq.slice(0, 6);
    const full = `${description}\n\n${isNew ? '' : 'Quick verdicts:\n' + verdictLines + '\n\n'}${DISCLAIMER}\n\nRelated searches:\n${searches.slice(0, 5).join('\n')}${googleLines.length ? '\n\nPeople also search on Google:\n' + googleLines.join('\n') : ''}\n\n${followLine(channel)}\n\n${hs.join(' ')}`;
    const all = [];
    tags.concat(searches, googleLines, (isNew ? ['money', 'small business ideas', 'investing for beginners'] : ['side hustle', 'side income', 'legal or illegal']).concat([(channel && channel.title) ? String(channel.title).toLowerCase() : 'side hustle ideas'])).forEach((t) => {
      const x = clean(t).toLowerCase().replace(/^#/, '').slice(0, 40);
      if (x && !all.includes(x)) all.push(x);
    });
    let n = 0;
    const kept = all.filter((t) => (n += t.length + 1) < 450).slice(0, 15);
    return { title, description: full.slice(0, 4800), tags: kept, hashtags: hs, searches };
  }
  // soft fallback: never lose a finished video to metadata
  const h0 = ((plan.hustles || [])[0] || plan.topic || 'this side hustle').replace(/^./, (c) => c.toUpperCase());
  const person = ((plan.hustles || [])[0] || '').replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  const title = plan.format === 'money_quote' ? `${person || 'A famous investor'} on money: a quote worth keeping`.slice(0, 70) : plan.format === 'guru_lesson' ? `${person || 'A famous investor'}: one lesson you can copy`.slice(0, 70) : plan.format === 'start_small' ? `Start small: ${h0.toLowerCase()}`.slice(0, 70) : (plan.format === 'looks_legal' ? `${h0}: looks legal, but is it?` : plan.format === 'legal_howto' ? `${h0}: how it works and the catch` : `${h0} and more: legal or illegal?`).slice(0, 70);
  const intro = plan.scenes.slice(0, 3).map((s) => s.narration).join(' ');
  const description = clean(intro).slice(0, 380);
  const verdictLines = steps.map((s, i) => `${i + 1}. ${s.heading} - ${VERDICT_LABEL[s.verdict] || s.verdict.toUpperCase()}`).join('\n');
  const hs = hashtags([], channel, NEWF[plan.format]);
  const gq = (await googleSuggest(plan.topic || h0)).slice(0, 6);
  const full = `${description}\n\n${isNew ? '' : 'Quick verdicts:\n' + verdictLines + '\n\n'}${DISCLAIMER}${gq.length ? '\n\nPeople also search on Google:\n' + gq.join('\n') : ''}\n\n${followLine(channel)}\n\n${hs.join(' ')}`;
  U.log('meta: AI failed, used plain fallback title: ' + title);
  return { title, description: full.slice(0, 4800), tags: ['side hustle', 'side income', 'legal or illegal'].concat(gq).slice(0, 12), hashtags: hs, searches: gq };
}

module.exports = { generateMeta, recordTitle, loadTitles };
