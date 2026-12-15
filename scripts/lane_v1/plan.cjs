'use strict';
/**
 * AI script writer for the finance side-income stickman Shorts.
 * No templates and no fallback copy: the plan is written by the AI, checked by a strict validator and an LLM fact/safety judge,
 * and the run stops (nothing is posted) if two attempts fail.
 */
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');
const Topics = require('./topics.cjs');
const NewT = require('./newtypes.cjs');

const POSES = ['idle', 'point', 'point_up', 'present', 'shrug', 'worry', 'think', 'celebrate', 'hold', 'recoil', 'cross'];
const MOUTHS = ['smile', 'flat', 'frown', 'open'];
const PRIMARY = ['laptop', 'phone', 'box', 'card', 'bill', 'coin', 'chart'];
const ALERTS = ['warning', 'siren'];
const VERDICTS = ['legal', 'illegal', 'depends', 'risky', 'scam', 'none'];
const BAD_VERDICT = ['illegal', 'scam', 'risky'];

const HEDGE = /\b(roughly|around|about|approximately|often|typically|usually|varies|vary)\b/i;
const ILLEGAL_HEDGE = /\b(often|can|may|usually|typically|commonly|could|in many (places|countries))\b/i;
const BANNED = /\b(guarantee[sd]?|get rich|rich quick|risk[- ]free|never lose|secret method)\b|100\s?%/i;
const COUNTRY = /(countr|local (law|rule)|where you live|your (area|region|location|local))/i;
const VERDICT_WORDS = /(legal|illegal|fraud|scam|risk|depends|varies|fine|safe|allowed|against the law|crime)/i;

const HUSTLE_SCENE =
  'Each hustle scene narration has 4 short punchy sentences in this order: (1) WHAT IT IS in plain words for a total beginner, as if they never heard the term (what the person does and who pays them); (2) a concrete mini-example showing how the money moves; (3) the verdict and WHY it is legal or illegal (the actual reason, e.g. "you sell a product and pay tax on it" or "you move stolen money for someone else"); (4) ONE SHOCKING fact or consequence that makes the viewer say "wow" (a surprising mechanism or consequence, never an invented statistic or number you cannot support).';
// rotated per video so the hooks do not all sound alike (no extra AI call)
const HOOK_STYLES = ['a bold claim, e.g. "This side hustle can get you arrested."', 'a direct question to the viewer', 'a "most people get this wrong" line', 'a warning that starts with Stop or Careful', 'a "nobody tells beginners this" line', 'an either-or challenge about the subject, e.g. "Is this hustle legal or illegal? Guess."', 'a surprising contrast, e.g. "It looks safe. It is not."'];
HOOK_STYLES.push('a number hook, e.g. "3 side hustles that look legal but are not."', 'a how-to promise, e.g. "How people really earn from this, and the catch."');
/** Hook style rotates per video; styles that match this week's research (data/lane_playbook.json hook_patterns) get picked twice as often. */
const RES = { hook: '', topic: '' }; // what this week's research changed for the current video (logged and saved in plan.json)
function pickHook() {
  const pool = HOOK_STYLES.slice();
  RES.hook = '';
  try {
    const pb = U.readJson(path.join(U.DATA_DIR, 'lane_playbook.json'), null);
    const pats = ((pb && pb.insights && pb.insights.hook_patterns) || []).map((x) => String(x).split(/\s[\u2013\u2014-]\s*e\.g\./i)[0].replace(/\u2011/g, '-').trim()).filter((x) => x.length > 8);
    if (pats.length && Math.random() < 0.5) { // half of the hooks follow a pattern straight from the research
      RES.hook = pats[Math.floor(Math.random() * pats.length)];
      return 'built on this proven pattern from top Shorts: "' + RES.hook + '" (fill the blanks with THIS video\'s subject; keep it honest)';
    }
    const txt = ((pb && pb.insights && pb.insights.hook_patterns) || []).join(' ').toLowerCase();
    const add = (re, idx) => { if (re.test(txt) && HOOK_STYLES[idx]) pool.push(HOOK_STYLES[idx]); };
    add(/question/, 1); add(/secret|proven|wrong|nobody|truth/, 2); add(/number|list|\d/, 7); add(/how[- ]?to|promise/, 8); add(/warn|stop|careful/, 3); add(/contrast|vs|versus|but/, 6);
  } catch (_) { /* no playbook: plain rotation */ }
  return pool[Math.floor(Math.random() * pool.length)];
}
const FORMATS = {
  verdict_list:
    'Scene 1 = hook (question or surprising line, verdict "none"). Scenes 2-4 = EXACTLY three side hustles (num 1, 2, 3). ' + HUSTLE_SCENE + ' Each has a matching verdict stamp. Scene 5 = closing line (verdict "none"): rules differ by country, check local rules. Include at least one LEGAL one and at least one ILLEGAL / SCAM / RISKY / DEPENDS one; at least one should FEEL safe and legal but is not (or depends on the country).',
  looks_legal:
    'One side hustle that looks safe and legal but is not. Scene 1 = hook (verdict "none"). Scene 2 = what the offer is and the pitch people hear, explained for a beginner (a bubble with the pitch). Scene 3 = how it actually works behind the scenes. Scene 4 = why it is illegal or risky for the person doing it, plus ONE shocking consequence (verdict illegal/scam/risky). Scene 5 = a legal alternative that earns similar money, explained for a beginner with why it is legal (verdict "legal"), and a closing line that rules differ by country. Last scene verdict "none" or "legal".',
  legal_howto:
    'One LEGAL, mostly digital side hustle explained honestly for a total beginner. Scene 1 = hook (verdict "none"). Scene 2 = what it is in plain words, who pays you, and who it suits. Scene 3 = rough earnings (approximate wording, amount counter) and what affects it. Scene 4 = how to start this week and the main catch, plus ONE surprising fact. Scene 5 = verdict "legal": why it is legal, then a closing sentence that rules and taxes differ by country.'
};

Object.assign(FORMATS, NewT.FORMAT_TEXT); // money_quote, start_small, guru_lesson

/** Weekly research lessons (data/lane_playbook.json), if present. A short text, no AI call. */
function playbookHint() {
  try {
    const pb = U.readJson(path.join(U.DATA_DIR, 'lane_playbook.json'), null);
    if (!pb || !pb.insights) return '';
    const i = pb.insights, bits = [];
    if (Array.isArray(i.hook_patterns) && i.hook_patterns.length) bits.push('hook patterns that work: ' + i.hook_patterns.slice(0, 4).join(' / '));
    if (Array.isArray(i.topics) && i.topics.length) bits.push('topics getting views: ' + i.topics.slice(0, 5).join(', '));
    if (Array.isArray(i.avoid) && i.avoid.length) bits.push('avoid: ' + i.avoid.slice(0, 3).join(', '));
    if (Array.isArray(i.comment_themes) && i.comment_themes.length) bits.push('viewers ask about: ' + i.comment_themes.slice(0, 3).join(', '));
    if (i.style_notes) bits.push('what works visually: ' + String(i.style_notes).slice(0, 160));
    return bits.length ? ('Lessons from this week\'s top finance Shorts (inspiration only, never copy a video): ' + bits.join('; ') + '.').slice(0, 850) : '';
  } catch (_) { return ''; }
}

function lastSentence(n) {
  const m = String(n).trim().match(/[^.!?]+[.!?]+["”']?/g);
  return m ? m[m.length - 1].trim() : String(n).trim();
}

async function suggest(seed) {
  try {
    const r = await fetch('https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=' + encodeURIComponent(seed), { signal: AbortSignal.timeout(10000) });
    const j = await r.json();
    return (j[1] || []).slice(0, 8);
  } catch (_) {
    return [];
  }
}

async function research() {
  if (U.offline()) return [];
  const seeds = U.shuffle(['side hustle online', 'is it legal to make money', 'online jobs that', 'passive income ideas', 'work from home scams', 'side hustles that are illegal', 'make money online without']).slice(0, 4);
  const all = [];
  for (const s of seeds) (await suggest(s)).forEach((x) => all.includes(x) || all.push(x));
  return all.slice(0, 24);
}

function sanitizeProps(props, hasAmount) {
  const out = [];
  let prim = null, chart = false, bubble = null;
  const alerts = [];
  for (const p of props) {
    if (PRIMARY.includes(p.kind) && p.kind !== 'chart') { if (!prim) prim = p; }
    else if (p.kind === 'chart') chart = true;
    else if (p.kind === 'bubble') { if (!bubble && p.text) bubble = { kind: 'bubble', text: String(p.text).slice(0, 38) }; }
    else if (ALERTS.includes(p.kind)) { if (alerts.length < 2 && !alerts.some((a) => a.kind === p.kind)) alerts.push({ kind: p.kind }); }
  }
  if (chart && prim && prim.kind !== 'laptop') chart = false;
  if (chart && bubble) bubble = null;
  if (alerts.length && (prim || chart || hasAmount)) alerts.length = 0;
  if (prim) out.push({ kind: prim.kind });
  if (chart) out.push({ kind: 'chart' });
  if (bubble) out.push(bubble);
  alerts.forEach((a) => out.push(a));
  return out.slice(0, 3);
}

const wc = (t) => t.split(/\s+/).filter(Boolean).length;
const sentences = (t) => (t.match(/[^.!?]+[.!?]+["”']?\s*/g) || [t]).map((x) => x.trim()).filter(Boolean);
const VERDICT_SENT = /(legal|illegal|fraud|scam|risk|depends|varies|fine|safe|allowed|against the law|crime)/i;

/** Cut instead of rejecting: drop banned-phrase sentences, then trailing sentences (never the verdict one) until the scene fits. */
function fitScene(s, max) {
  let ss = sentences(s.narration);
  const clean = ss.filter((x) => !BANNED.test(x));
  if (clean.length) ss = clean;
  const droppable = () => { for (let i = ss.length - 1; i >= 1; i--) if (!(s.verdict !== 'none' && VERDICT_SENT.test(ss[i]))) return i; return -1; };
  while (wc(ss.join(' ')) > max && ss.length > 1) { const k = droppable(); if (k < 0) break; ss.splice(k, 1); }
  let out = ss.join(' ');
  if (wc(out) > max + 8) out = out.split(/\s+/).slice(0, max + 8).join(' ').replace(/[,;:\s]+$/, '') + '.';
  s.narration = out;
}


const WEAK_OPEN = /^(did you know|hey|hi|hello|today|in this video|welcome|so |let's|let us)/i;
/** Scores a hook line (no AI call): specific, curious, personal, short beats generic. */
function hookScore(h) {
  const t = String(h || '').trim();
  const n = wc(t);
  if (n < 4 || n > 16 || WEAK_OPEN.test(t) || BANNED.test(t)) return -99;
  let sc = 0;
  if (n >= 5 && n <= 11) sc += 2;
  if (/\byou(r)?\b/i.test(t)) sc += 2;
  if (/[?]/.test(t)) sc += 1;
  if (/\d/.test(t)) sc += 2;
  if (/\b(illegal|arrest|banned|scam|jail|lose|lost|trap|secret|nobody|never|wrong|but|not|stop|careful)\b/i.test(t)) sc += 2;
  if (/\b(side hustle|online jobs?|make money)\b/i.test(t)) sc -= 1;
  return sc + Math.random() * 0.5;
}

const STOPW = new Set('the a an of and or to for in on with how why what is are you your this that side hustle hustles lesson lessons online money make legal illegal about from into video'.split(' '));
function topicWords(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOPW.has(w)); }
function hitsTopic(h, topic) { const tw = topicWords(topic), hw = new Set(topicWords(h)); return tw.length === 0 || tw.some((w) => hw.has(w) || [...hw].some((x) => x.startsWith(w.slice(0, 5)) && w.length > 4)); }
const HOOK_TPL = (T) => [`${T}: the part nobody tells you.`, `Stop ignoring ${T}. Here is why.`, `${T}. Most people get this wrong.`, `What ${T} really means for you.`];
/** Scene 1 must be about THIS video's subject: pick a candidate that names it, else build one from the subject (no AI call). */
function fixHook(j) {
  const s0 = j.scenes && j.scenes[0];
  if (!s0 || !j.topic) return;
  if (hitsTopic(s0.narration, j.topic)) return;
  const alt = (j._hooks || []).map((h) => [hookScore(h), h]).filter(([sc, h]) => sc > -50 && hitsTopic(h, j.topic)).sort((a, b) => b[0] - a[0])[0];
  if (alt) { s0.narration = alt[1]; return; }
  const T = String(j.topic).replace(/\s+/g, ' ').trim().split(' ').slice(0, 6).join(' ');
  const tpl = HOOK_TPL(T.charAt(0).toUpperCase() + T.slice(1));
  s0.narration = tpl[Math.floor(Math.random() * tpl.length)];
  U.log('hook did not name the subject; replaced with a topic hook: ' + s0.narration);
}

function normalize(j, format) {
  if (!j || !Array.isArray(j.scenes)) return j;
  j.format = format;
  j.topic = String(j.topic || '').trim();
  j.ranked = j.ranked === true; // numbers on screen only for real rankings / countdowns
  j.hustles = (Array.isArray(j.hustles) ? j.hustles : []).map((h) => String(h).trim()).filter(Boolean).slice(0, 4);
  if (!j.hustles.length && j.topic) j.hustles = [j.topic];
  j.scenes = j.scenes.map((s) => {
    let verdict = String(s.verdict || 'none').toLowerCase().trim();
    if (!VERDICTS.includes(verdict)) verdict = 'none';
    const pick = (v, def) => (POSES.includes(String(v || '').trim()) ? String(v).trim() : def);
    const amount = s.amount && Number(s.amount.to) ? { to: Math.min(100000, Math.max(5, Math.round(Number(s.amount.to)))), prefix: '~' + String(s.amount.prefix || '$').replace(/^~/, ''), suffix: String(s.amount.suffix || '').slice(0, 8) } : null;
    const props = (Array.isArray(s.props) ? s.props : []).map((p) => ({ kind: String((p && p.kind) || '').toLowerCase().trim(), text: p && p.text ? String(p.text).trim() : undefined }));
    return {
      num: j.ranked && Number.isInteger(s.num) ? s.num : null,
      heading: String(s.heading || '').replace(/\s+/g, ' ').trim().slice(0, 44),
      narration: String(s.narration || '').replace(/\s+/g, ' ').trim(),
      verdict,
      pose_a: pick(s.pose_a, 'present'),
      pose_b: pick(s.pose_b, 'point'),
      mouth: MOUTHS.includes(String(s.mouth || '').trim()) ? String(s.mouth).trim() : 'smile',
      props: sanitizeProps(props, !!amount),
      amount
    };
  });
  // fixed things the model should not be rejected for: too long -> cut (never reject, rejecting wastes AI quota)
  // best of the hook candidates replaces scene 1 narration (no extra AI call)
  const cands = (Array.isArray(j.hooks) ? j.hooks : []).concat(j.scenes[0] ? [j.scenes[0].narration] : []).map((x) => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  j._hooks = cands;
  const best = cands.map((h) => [hookScore(h), h]).sort((a, b) => (b[0] + (hitsTopic(b[1], j.topic) ? 4 : 0)) - (a[0] + (hitsTopic(a[1], j.topic) ? 4 : 0)))[0];
  if (best && best[0] > -50 && j.scenes[0]) j.scenes[0].narration = best[1];
  j.scenes.forEach((s, i) => fitScene(s, i === 0 ? 16 : 46));
  let guard = 12;
  while (guard-- > 0 && j.scenes.reduce((a, s) => a + wc(s.narration), 0) > 180) {
    const idx = j.scenes.map((s, i) => [i, wc(s.narration)]).filter(([i]) => i > 0 && i < j.scenes.length - 1).sort((a, b) => b[1] - a[1])[0];
    if (!idx) break;
    const sc = j.scenes[idx[0]];
    const ss = sentences(sc.narration);
    let k = -1;
    for (let q = ss.length - 1; q >= 1; q--) if (!(sc.verdict !== 'none' && VERDICT_SENT.test(ss[q]))) { k = q; break; }
    if (k < 0 || ss.length <= 2) break;
    ss.splice(k, 1);
    sc.narration = ss.join(' ');
  }
  if (format === 'verdict_list' && j.ranked) j.scenes.forEach((s, i) => { s.num = i >= 1 && i <= 3 ? i : null; });
  else j.scenes.forEach((s) => { s.num = null; });
  const last = j.scenes[j.scenes.length - 1];
  if (last && format !== 'money_quote' && !COUNTRY.test(last.narration)) last.narration += ' Rules differ by country, so check your local rules.';
  return j;
}

function validate(j, format, recent) {
  if (!j || !Array.isArray(j.scenes)) return 'No scenes array.';
  const sc = j.scenes;
  const P = [];
  const want = format === 'looks_legal' ? [5, 6] : [5, 5];
  if (sc.length < want[0] || sc.length > want[1]) P.push(`Need ${want[0] === want[1] ? want[0] : want[0] + '-' + want[1]} scenes, got ${sc.length}.`);
  if (!j.topic || j.topic.length < 6) P.push('Missing topic.');
  let words = 0;
  sc.forEach((s, i) => {
    const n = s.narration.split(/\s+/).filter(Boolean).length;
    words += n;
    if (n < (i === 0 ? 3 : 4) || n > 70) P.push(`Scene ${i + 1} narration is ${n} words.`);
    if (s.heading.length < 3) P.push(`Scene ${i + 1} needs a heading.`);
    if (BANNED.test(s.narration) || BANNED.test(s.heading)) P.push(`Scene ${i + 1} uses a banned hype or guarantee phrase.`);
    if (/[<>]|https?:|\.com\b|#/.test(s.narration + s.heading)) P.push(`Scene ${i + 1} contains a URL, hashtag or angle bracket.`);
  });
  if (words < 30 || words > 200) P.push(`Total narration is ${words} words.`);
  const kinds = sc.map((s) => s.verdict);
  if (format === 'verdict_list') {
    if (kinds.slice(1, 4).some((k) => k === 'none')) P.push('verdict_list: scenes 2-4 each need a verdict.');
    if (!kinds.includes('legal')) P.push('verdict_list needs at least one "legal".');
    if (!kinds.some((k) => BAD_VERDICT.includes(k) || k === 'depends')) P.push('verdict_list needs at least one illegal/scam/risky/depends.');
  } else if (format === 'looks_legal') {
    if (!kinds.some((k) => BAD_VERDICT.includes(k))) P.push('looks_legal needs an illegal/scam/risky verdict scene.');
  } else if (format === 'legal_howto') {
    if (!kinds.includes('legal')) P.push('legal_howto needs a scene with verdict "legal".');
  }
  const topicText = (j.hustles || []).join(' ') + ' ' + j.topic;
  if (recent.some((r) => U.jaccard(r.t || '', topicText) > 0.6)) P.push('Topic is too similar to a recent video; choose different side hustles.');
  return P.join(' | ');
}

function pickFormat() {
  const forced = process.env.FORMAT && FORMATS[process.env.FORMAT] ? process.env.FORMAT : '';
  if (forced) return forced;
  const hist = U.readJson(path.join(U.DATA_DIR, 'lane_used.json'), { topics: [] }).topics;
  const last = hist.length ? hist[hist.length - 1].f : '';
  const pool = [['verdict_list', 4], ['looks_legal', 3], ['legal_howto', 2], ['money_quote', 3], ['start_small', 3], ['guru_lesson', 2]].filter(([f]) => f !== last);
  const total = pool.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [f, w] of pool) if ((r -= w) <= 0) return f;
  return pool[0][0];
}

/** The three newer video types (quote / start small / guru lesson). No judge call (the quote is supplied, facts are grounded), so it costs one AI call per attempt. */
async function makeNew(format, recent, sugg) {
  const sub = await NewT.prepare(format, recent);
  const system = 'You write 40-60 second YouTube Shorts scripts for a worldwide finance and small-business channel. Audience is global and mostly beginners with little money: never assume one country\'s laws, taxes or currency; dollar amounts are approximate USD. Calm, direct, plain English a teenager understands. You are not a financial adviser: never promise income, never invent statistics, quotes, studies or events, never say anything negative or unproven about a real person.';
  let hint = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const user = `Write the script plan for one Short.
FORMAT "${format}": ${FORMATS[format]}
SUBJECT: ${sub.subjectLine}${sub.facts ? '\nGrounding facts (use these for specifics, do not invent beyond them): ' + sub.facts : ''}

Allowed visuals per scene (the stickman is always on screen):
- pose_a then pose_b: ${POSES.join(', ')}
- mouth: ${MOUTHS.join(', ')}
- props (max 3): laptop, phone, box, card, bill, coin, chart, bubble (needs "text", max 38 chars: for a quote use the shortest key phrase of it), warning. At most one of laptop/phone/box/card/bill/coin.
- optional amount counter {"to": number, "prefix": "~$", "suffix": ""} ONLY approximate, narration must say roughly / around / about / varies.
- verdict is always "none" for this format.
Rules:
- Spoken by a lively cartoon-style presenter: plain English, no emojis, hashtags or URLs. Hook (scene 1) must be ${pickHook()} (5-12 words) and MUST name the video's subject in its first 8 words. A great hook is specific, opens a question the viewer must see answered, speaks to "you", and never starts with "Did you know", "Hey guys", "Today" or "In this video". Write 3 different hook candidates in "hooks"; the best is used.
- Each other scene: 3-5 SHORT punchy sentences, 28-44 words. Total about 120-160 words. Explain as if the viewer is a total beginner with little money; give a concrete mini example.
- "heading" is the on-screen title (4-44 characters). "ranked" is false. "hustles": 1-3 short names (the person or the business).
Avoid repeating these recent topics: ${recent.map((r) => r.t).slice(-12).join(' | ') || '(none yet)'}
Search ideas people type right now (use when they fit): ${sugg.join('; ') || '(unavailable)'}
${playbookHint()}
${hint}
Return JSON only:
{"topic": "short topic phrase", "hooks": ["hook 1", "hook 2", "hook 3"], "ranked": false, "hustles": ["name"], "scenes": [{"num": null, "heading": "...", "narration": "...", "verdict": "none", "pose_a": "idle", "pose_b": "think", "mouth": "smile", "props": [{"kind": "phone"}], "amount": null}]}`;
    const j = normalize(await AI.llmJson(system, user, { maxTokens: 2400, prefer: ['groq', 'cloudflare', 'gemini'] }), format);
    if (!j || !j.scenes) { hint = 'Previous attempt was not valid JSON. '; continue; }
    j.topic = sub.topic; j.hustles = sub.hustles;
    fixHook(j);
    if (sub.quote && j.scenes[1]) { // the quote is ours, never the AI's: make sure scene 2 says it word for word
      const key = (t) => String(t).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (!key(j.scenes[1].narration).includes(key(sub.quote.quote))) j.scenes[1].narration = `${sub.quote.person} said: ${sub.quote.quote}`;
      j.quote = sub.quote;
    }
    const problem = validate(j, format, recent);
    if (problem && attempt < 1) { hint = `Previous attempt was rejected: ${problem}\n`; U.log('plan rejected: ' + problem); continue; }
    return j;
  }
  throw new Error('Script writer failed after 2 attempts (new format). Nothing was posted.');
}

async function makePlan0(format) {
  const recent = U.readJson(path.join(U.DATA_DIR, 'lane_used.json'), { topics: [] }).topics.slice(-30);
  const sugg = await research();
  if (NewT.NEW_SHORT.includes(format)) return makeNew(format, recent, sugg);
  const ideas = Topics.pick(format === 'verdict_list' ? 3 : 1, recent);
  const facts = await Topics.getFacts(ideas[0] && ideas[0].topic);
  const subjectLine = (format === 'verdict_list' ? 'the three side hustles are: ' : 'build the video around: ') + ideas.map((x) => x.topic + (x.angle ? ' (angle: ' + x.angle + ')' : '')).join('; ') + '. Never use freelancing or generic "online jobs" as the subject.' + (facts ? '\nGrounding facts (use these for specifics, do not invent numbers or cases beyond them): ' + facts : '');
  const system =
    'You write 40-60 second YouTube Shorts scripts for a worldwide finance channel about side income, mostly digital. The channel separates LEGAL side hustles from ILLEGAL ones and from ones that LOOK safe and legal but are not, or depend on the country. ' +
    'Audience is global: never assume one country\'s laws, taxes or currency; dollar amounts are approximate USD ranges. Calm, direct, plain English a teenager understands. You are not a lawyer or financial adviser: describe patterns, never give personal advice, never promise income, never invent statistics or studies, never name real companies, apps or people as scams.';
  let hint = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const user = `Write the script plan for one Short.
FORMAT "${format}": ${FORMATS[format]}

Allowed visuals per scene (the stickman is always on screen):
- pose_a then pose_b (the stickman moves from one to the other): ${POSES.join(', ')}
- mouth: ${MOUTHS.join(', ')}
- props (max 3): laptop, phone, box, card, bill, coin, chart (chart only together with laptop or alone), bubble (needs "text", max 38 chars, a short quote of the pitch), warning, siren. At most one of laptop/phone/box/card/bill/coin. warning/siren only with bubble or alone.
- optional amount counter {"to": number, "prefix": "~$", "suffix": "/mo"} - ONLY approximate, narration must say roughly / around / often / typically / varies.
- verdict: ${VERDICTS.join(', ')}. When a scene has a verdict, one sentence states it in words ("That one is illegal in many places.") and the stamp lands there.

Rules:
- Narration is spoken aloud by a lively cartoon-style finance presenter: plain English, no emojis, hashtags or URLs. Hook (scene 1) for THIS video must be ${pickHook()} (5-12 words) and MUST name the video's subject in its first 8 words (never a generic line that could fit any video). A GREAT hook is specific (a concrete thing, person, amount or consequence, not "a side hustle"), opens a question the viewer must see answered, speaks to "you", and never starts with "Did you know", "Hey guys", "Today" or "In this video". Write 3 different hook candidates in the "hooks" field; the best one is used. Each hustle/explainer scene: 4-5 SHORT punchy sentences, 32-45 words. Total about 120-160 words (the video must stay about 45-60 seconds); longer text is cut automatically.
- SUBJECT: ${subjectLine}
- EXPLAIN IT PROPERLY: every hustle scene needs a concrete mini-example a beginner can picture ("Say someone buys a phone case for 2 dollars and lists it for 15..."), and says HOW the money actually moves: who pays whom, and for what. No vague filler like "it can be profitable".
- ALWAYS explain the hustle itself first as if the viewer has never heard the word (e.g. "Freelancing means doing a job for a client online, like writing or design, and they pay you per project."), then WHY it is legal or illegal (the real reason), then ONE shocking fact or consequence.
- Careful wording for wrongdoing (often, can, may, usually, in many countries); no brand or person names; describe how the pattern works and why the person doing it is at risk.
- Legal ones: realistic and honest about effort; earnings vary; mention a catch.
- Accuracy: freelancing, selling products online, investing in stocks or crypto, surveys, print-on-demand and tutoring are legal in most countries (they can still be risky or lose money; say risky, not illegal). Only call something illegal or a scam when the pattern itself is: reshipping or money-mule jobs, pyramid schemes, fake reviews for pay, unlicensed financial advice in many places, account selling that breaks platform rules, advance-fee job offers.
- Mostly digital hustles. Never claim guaranteed income. Never say "100%". Never give tax or legal advice for a specific person.
- The last scene says that rules differ by country and to check your local rules.
- "heading" is the on-screen title of the scene (4-44 characters, plain words).
- "ranked": true ONLY if the video is a real ranking or countdown (e.g. "worst to best", "top 3"); otherwise false. Numbers are shown on screen only when ranked is true, and then "num" is the scene's rank (3, 2, 1 or 1, 2, 3).
- "hustles": 1-4 short names of the side hustles covered (used to avoid repeating topics).
Avoid repeating these recent topics: ${recent.map((r) => r.t).slice(-15).join(' | ') || '(none yet)'}
What people type into YouTube search right now (use for ideas and wording when they fit): ${sugg.join('; ') || '(unavailable)'}
${playbookHint()}
${hint}
Return JSON only:
{"topic": "short topic phrase", "hooks": ["hook 1", "hook 2", "hook 3"], "ranked": false, "hustles": ["name"], "scenes": [{"num": null, "heading": "...", "narration": "...", "verdict": "none", "pose_a": "idle", "pose_b": "think", "mouth": "smile", "props": [{"kind": "phone"}], "amount": null}]}`;
    const j = normalize(await AI.llmJson(system, user, { maxTokens: 2600, prefer: ['gemini', 'groq'] }), format);
    if (!j || !j.scenes) { hint = 'Previous attempt was not valid JSON. '; continue; }
    const problem = validate(j, format, recent);
    if (problem && (attempt < 1 || j.scenes.length < 4)) { hint = `Previous attempt was rejected for these reasons - fix ALL of them: ${problem}\n`; U.log('plan rejected: ' + problem); continue; }
    if (attempt >= 1) return j;
    const judge = await AI.llmJson(
      'You are a careful fact-checker and YouTube policy reviewer for a finance channel.',
      `Review this Short script for a global audience.\n${j.scenes.map((s, i) => `${i + 1}. [${s.verdict}] ${s.narration}`).join('\n')}\n\nCheck: (1) every legal/illegal verdict is accurate for most countries as worded, or clearly says it depends; (2) no income promises, invented statistics, personal advice or real brand/person accusations; (3) the narration matches each scene's verdict; (4) it reads as natural, grammatical English with a clear point. JSON only: {"ok": true or false, "problem": "what to fix"}`,
      { maxTokens: 250, prefer: ['groq', 'gemini'] }
    );
    if (!judge || judge.ok !== true) { hint = `Previous attempt was rejected by the reviewer${judge && judge.problem ? ': ' + judge.problem : ''}. Rewrite it.\n`; U.log('plan judged unsafe/unclear: ' + (judge && judge.problem)); continue; }
    return j;
  }
  throw new Error('Script writer failed after 2 attempts (no valid, reviewed plan). Nothing was posted.');
}

/** Wrapper: keeps the first scene about the subject and records what the weekly research changed. */
async function makePlan(format) {
  RES.hook = ''; RES.topic = ''; Topics.state.topic = '';
  const j = await makePlan0(format);
  if (j && j.scenes) {
    fixHook(j);
    if (j.scenes[0]) fitScene(j.scenes[0], 16);
    delete j._hooks;
    if (Topics.state.topic) RES.topic = Topics.state.topic;
    else { try { const pb = U.readJson(path.join(U.DATA_DIR, 'lane_playbook.json'), null); const txt = ((pb && pb.insights && pb.insights.topics) || []).join(' ').toLowerCase(); const w = String(j.topic || '').toLowerCase().split(' ').filter((x) => x.length > 4).pop(); if (w && txt.includes(w)) RES.topic = 'subject named in research: ' + j.topic; } catch (_) { /* none */ } }
    j.research = { hook_pattern: RES.hook || '(none: normal hook rotation)', topic_from_research: RES.topic || '(none: normal topic list)', playbook_updated: (() => { try { return (U.readJson(path.join(U.DATA_DIR, 'lane_playbook.json'), {}) || {}).updated || ''; } catch (_) { return ''; } })() };
    U.log('RESEARCH EFFECT -> hook pattern: ' + j.research.hook_pattern + ' | topic: ' + j.research.topic_from_research + ' | playbook of ' + (j.research.playbook_updated || 'n/a'));
    U.log('HOOK: ' + (j.scenes[0] && j.scenes[0].narration));
  }
  return j;
}

module.exports = { fixHook, makePlan, validate, normalize, pickFormat, FORMATS, POSES, PRIMARY, ALERTS, lastSentence };
