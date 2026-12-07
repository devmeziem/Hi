'use strict';
/** AI-written title / description / tags for @only_lanecash. No templates, no fallback: throws if the AI cannot deliver. */
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');

const TITLES_PATH = path.join(U.DATA_DIR, 'lane_titles.json');
const EMOJI = /[\u{1F000}-\u{1FFFF}☀-➿⏩-⏿️‍]/gu;
const BANNED = /\b(guarantee[sd]?|get rich|rich quick|risk[- ]free|secret|hack|millionaire|\$\d+k)\b/i;
const DISCLAIMER = 'Figures are approximate and vary a lot by country. This is general information, not financial or legal advice - rules and taxes differ where you live, so check your local rules.';
const BRAND = ['#OnlyLaneCash'];
const FOLLOW = 'Follow @only_lanecash for more side income ideas, and which ones are legal, which are not, and which only look safe.';
const NICHE = ['#MakeMoneyOnline', '#SideIncome', '#OnlineJobs', '#FinanceTips', '#SideHustleIdeas', '#MoneyTips', '#WorkFromHome'];
const VERDICT_LABEL = { legal: 'LEGAL', illegal: 'ILLEGAL', scam: 'SCAM PATTERN', risky: 'RISKY', depends: 'DEPENDS ON THE COUNTRY' };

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

function hashtags(llm) {
  const seen = new Set();
  const out = [];
  const add = (t) => {
    const h = '#' + String(t || '').replace(/^#/, '').replace(/[^A-Za-z0-9_]/g, '');
    if (h.length < 4 || h.length > 31 || seen.has(h.toLowerCase())) return;
    seen.add(h.toLowerCase());
    out.push(h);
  };
  add('#SideHustle');
  BRAND.forEach(add);
  add('#Shorts');
  (llm || []).forEach(add);
  U.shuffle(NICHE).forEach(add);
  return out.slice(0, 9);
}

async function generateMeta(plan) {
  const recent = loadTitles().titles.slice(-12).map((x) => x.t);
  const steps = plan.scenes.filter((s) => s.verdict !== 'none');
  const facts = plan.scenes.map((s, i) => `${i + 1}. [${s.verdict}] ${s.heading}: ${s.narration}`).join('\n');
  const system = 'You write YouTube metadata for @only_lanecash, a global finance channel about side income that separates legal, illegal and "looks legal but is not" side hustles. Natural, grammatical English. No clickbait lies, no ALL CAPS titles, no emojis, no hashtags in the title, no angle brackets, no income promises. Never name real companies or people.';
  let hint = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    const user = `Write metadata for a 40-50 second Short (format: ${plan.format}, topic: ${plan.topic}).
Script (scene, verdict, text):
${facts}
Title rules: 35-68 characters, a complete natural phrase, reads like a real search or curiosity hook ("3 side hustles: which one is illegal?", "This side hustle looks legal but can get you charged"), a primary keyword in the first 5 words (side hustle / side income / online job), never promise earnings, must truthfully fit this script, not all caps. Do not reuse the shape of recent titles: ${recent.join(' | ') || '(none yet)'}
Description rules (50-90 words): sentence 1 states plainly what the video explains using the primary keyword; 2-3 sentences on why it matters to someone looking for side income; last line asks one specific question inviting a comment. Do NOT list the hustles or verdicts (added automatically), no hashtags, no emojis, no "In this video", no URLs.
Search phrases: 8 phrases a viewer would really type on YouTube to find this video (3-7 words each, lowercase).
${hint}Return JSON: {"title": "...", "description": "...", "searches": ["8 phrases"], "tags": ["8-10 lowercase tags, each <= 28 chars"], "hashtags": ["3-5 niche hashtags with # (no #Shorts, no brand tags)"]}`;
    const j = await AI.llmJson(system, user, { maxTokens: 1000 });
    if (!j || !j.title || !j.description) { U.log(`meta attempt ${attempt + 1}: AI returned unusable JSON`); hint = 'Previous attempt was unusable JSON. '; continue; }
    const title = clean(j.title).replace(/#\S+/g, '').replace(EMOJI, '').trim();
    const searches = (Array.isArray(j.searches) ? j.searches : []).map((s) => clean(s).toLowerCase().replace(/[^a-z0-9' ]/g, '').trim()).filter((s) => s.split(' ').length >= 3 && s.length <= 60).filter((s, i, a) => a.indexOf(s) === i);
    const problem =
      title.length < 30 || title.length > 70 ? 'Title must be 30-70 characters.' :
      title.split(' ').length < 4 ? 'Title needs at least 4 words.' :
      title === title.toUpperCase() ? 'Title must not be all caps.' :
      BANNED.test(title) || BANNED.test(j.description) ? 'Banned hype word (guarantee, get rich, secret, hack, risk-free...).' :
      /\b(profound|insight|worth considering)\b/i.test(j.description) ? 'Description used a banned word.' :
      recent.some((r) => U.jaccard(r, title) > 0.6) ? 'Title is too similar to a recent title.' :
      searches.length < 5 ? 'Need at least 5 valid search phrases (3-7 words).' : '';
    if (problem) { hint = `Previous attempt was rejected: ${problem} Fix it.\n`; U.log(`meta attempt ${attempt + 1} rejected: ${problem} (title: "${title}")`); continue; }
    const judge = await AI.llmJson('You are a strict YouTube editor.', `Title: "${title}"\nScript:\n${facts}\nIs the title natural, grammatical English that truthfully fits this script and makes no income promise? JSON only: {"ok": true or false, "problem": "..."}`, { maxTokens: 120 });
    if (!judge || judge.ok !== true) { U.log(`meta attempt ${attempt + 1} title judged bad: "${title}" ${judge && judge.problem ? '- ' + judge.problem : ''}`); hint = `Previous title "${title}" was rejected by the editor${judge && judge.problem ? ': ' + judge.problem : ''}. Write a clearer one.\n`; continue; }
    const tags = (Array.isArray(j.tags) ? j.tags : []).map((t) => clean(t).toLowerCase().replace(/^#/, '').slice(0, 28)).filter(Boolean).slice(0, 10);
    const hs = hashtags(Array.isArray(j.hashtags) ? j.hashtags : []);
    let description = clean(String(j.description).replace(/#\S+/g, '').replace(EMOJI, ''));
    description = description.replace(/([.!?]) /g, '$1 ');
    const verdictLines = steps.map((s, i) => `${plan.format === 'verdict_list' && s.num ? s.num : i + 1}. ${s.heading} - ${VERDICT_LABEL[s.verdict] || s.verdict.toUpperCase()}`).join('\n');
    const full = `${description}\n\nQuick verdicts:\n${verdictLines}\n\n${DISCLAIMER}\n\nRelated searches:\n${searches.slice(0, 5).join('\n')}\n\n${FOLLOW}\n\n${hs.join(' ')}`;
    const all = [];
    tags.concat(searches, ['side hustle', 'side income', 'legal or illegal', 'only lanecash']).forEach((t) => {
      const x = clean(t).toLowerCase().replace(/^#/, '').slice(0, 40);
      if (x && !all.includes(x)) all.push(x);
    });
    let n = 0;
    const kept = all.filter((t) => (n += t.length + 1) < 450).slice(0, 15);
    return { title, description: full.slice(0, 4800), tags: kept, hashtags: hs, searches };
  }
  throw new Error('Metadata generation failed after 3 attempts (no usable title/description). Nothing was posted.');
}

module.exports = { generateMeta, recordTitle, loadTitles };
