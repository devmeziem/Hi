'use strict';
/**
 * AI script writer for @only_lanecash stickman Shorts.
 * No templates and no fallback copy: the plan is written by the AI, checked by a strict validator and an LLM fact/safety judge,
 * and the run stops (nothing is posted) if three attempts fail.
 */
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');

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

const FORMATS = {
  verdict_list:
    'Scene 1 = hook (question or a surprising number, verdict "none"). Scenes 2-4 = EXACTLY three side hustles (num 1, 2, 3), each ending with its verdict sentence and a matching verdict stamp. Scene 5 = closing line (verdict "none") that tells the viewer the rules differ by country and to check local rules. Include at least one LEGAL one and at least one ILLEGAL / SCAM / RISKY / DEPENDS one; at least one of them must be something that FEELS safe and legal but is not (or depends on the country).',
  looks_legal:
    'One side hustle that looks safe and legal but is not. Scene 1 = hook (verdict "none"). Scene 2 = the lure (what the offer sounds like, a bubble with the pitch). Scene 3 = how it actually works. Scene 4 = why it is illegal or risky for the person doing it (verdict stamp illegal/scam/risky). Scene 5 (and optionally 6) = a legal alternative that earns similar money (verdict "legal" on one) and a closing line about rules differing by country. Last scene verdict "none".',
  legal_howto:
    'One LEGAL, mostly digital side hustle explained honestly. Scene 1 = hook (verdict "none"). Scene 2 = what it is and who it suits. Scene 3 = rough earnings range (use approximate wording and an amount counter) and what affects it. Scene 4 = first step and the main catch or risk. Scene 5 = verdict "legal": one sentence that says it is legal, then a final closing sentence that rules and taxes differ by country. The last scene verdict may be "legal" or "none".'
};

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

function normalize(j, format) {
  if (!j || !Array.isArray(j.scenes)) return j;
  j.format = format;
  j.topic = String(j.topic || '').trim();
  j.hustles = (Array.isArray(j.hustles) ? j.hustles : []).map((h) => String(h).trim()).filter(Boolean);
  j.scenes = j.scenes.map((s) => ({
    num: Number.isInteger(s.num) ? s.num : null,
    heading: String(s.heading || '').replace(/\s+/g, ' ').trim(),
    narration: String(s.narration || '').replace(/\s+/g, ' ').trim(),
    verdict: String(s.verdict || 'none').toLowerCase().trim(),
    pose_a: String(s.pose_a || '').trim(),
    pose_b: String(s.pose_b || '').trim(),
    mouth: String(s.mouth || 'smile').trim(),
    props: (Array.isArray(s.props) ? s.props : []).map((p) => ({ kind: String((p && p.kind) || '').toLowerCase().trim(), text: p && p.text ? String(p.text).trim() : undefined })).filter((p) => p.kind && (p.kind !== 'bubble' || p.text)),
    amount: s.amount && Number(s.amount.to) ? { to: Math.round(Number(s.amount.to)), prefix: String(s.amount.prefix || '~$'), suffix: String(s.amount.suffix || '') } : null
  }));
  return j;
}

function validate(j, format, recent) {
  if (!j || !Array.isArray(j.scenes)) return 'No scenes array.';
  const sc = j.scenes;
  if (!sc.length) return 'No scenes.';
  const P = [];
  const want = format === 'looks_legal' ? [5, 6] : [5, 5];
  if (sc.length < want[0] || sc.length > want[1]) { P.push(`Need ${want[0] === want[1] ? want[0] : want[0] + '-' + want[1]} scenes, got ${sc.length}.`); }
  if (!j.topic || j.topic.length < 6) { P.push('Missing topic.'); }
  if (!j.hustles.length || j.hustles.length > 4) { P.push('"hustles" must list 1-4 short names of the side hustles covered.'); }
  let words = 0;
  for (let i = 0; i < sc.length; i++) {
    const s = sc[i];
    const n = s.narration.split(/\s+/).filter(Boolean).length;
    words += n;
    const minW = i === 0 ? 3 : 6;
    if (n < minW || n > 35) { P.push(`Scene ${i + 1} narration must be ${minW}-35 words (it has ${n}).`); continue; }
    if (s.heading.length < 4 || s.heading.length > 44) { P.push(`Scene ${i + 1} heading must be 4-44 characters.`); continue; }
    if (!POSES.includes(s.pose_a) || !POSES.includes(s.pose_b)) { P.push(`Scene ${i + 1}: pose_a and pose_b must each be one of: ${POSES.join(', ')}.`); continue; }
    if (!MOUTHS.includes(s.mouth)) { P.push(`Scene ${i + 1}: mouth must be one of ${MOUTHS.join(', ')}.`); continue; }
    if (!VERDICTS.includes(s.verdict)) { P.push(`Scene ${i + 1}: verdict must be one of ${VERDICTS.join(', ')}.`); continue; }
    if (BANNED.test(s.narration) || BANNED.test(s.heading)) { P.push(`Scene ${i + 1} uses a banned hype or guarantee phrase.`); continue; }
    if (/[<>]|https?:|\.com\b|#/.test(s.narration + s.heading)) { P.push(`Scene ${i + 1} contains a URL, hashtag or angle bracket.`); continue; }
    if (s.props.length > 3) { P.push(`Scene ${i + 1}: at most 3 props.`); continue; }
    for (const p of s.props) {
      if (![...PRIMARY, ...ALERTS, 'bubble'].includes(p.kind)) { P.push(`Scene ${i + 1}: prop "${p.kind}" is not allowed (use ${[...PRIMARY, ...ALERTS, 'bubble'].join(', ')}).`); continue; }
      if (p.kind === 'bubble' && (!p.text || p.text.length > 38)) { P.push(`Scene ${i + 1}: bubble needs "text" of at most 38 characters.`); continue; }
    }
    const prim = s.props.filter((p) => PRIMARY.includes(p.kind) && p.kind !== 'chart');
    const chart = s.props.some((p) => p.kind === 'chart');
    const bubble = s.props.filter((p) => p.kind === 'bubble').length;
    const alerts = s.props.filter((p) => ALERTS.includes(p.kind));
    if (prim.length > 1) { P.push(`Scene ${i + 1}: at most one main prop (laptop, phone, box, card, bill or coin).`); continue; }
    if (bubble > 1) { P.push(`Scene ${i + 1}: at most one bubble.`); continue; }
    if (chart && bubble) { P.push(`Scene ${i + 1}: chart and bubble cannot share a scene.`); continue; }
    if (chart && prim[0] && prim[0].kind !== 'laptop') { P.push(`Scene ${i + 1}: a chart can only be paired with a laptop.`); continue; }
    if (alerts.length && (prim.length || chart)) { P.push(`Scene ${i + 1}: warning/siren cannot share a scene with another main prop or chart.`); continue; }
    if (alerts.length && s.amount) { P.push(`Scene ${i + 1}: warning/siren cannot share a scene with an amount counter.`); continue; }
    if (alerts.length > 2) { P.push(`Scene ${i + 1}: at most 2 alerts.`); continue; }
    if (s.amount) {
      if (s.amount.to < 5 || s.amount.to > 100000) { P.push(`Scene ${i + 1}: amount.to must be 5-100000.`); continue; }
      if (!/^~/.test(s.amount.prefix)) { P.push(`Scene ${i + 1}: amount.prefix must start with "~" (approximate), e.g. "~$".`); continue; }
      if (s.amount.suffix.length > 8) { P.push(`Scene ${i + 1}: amount.suffix too long.`); continue; }
      if (!HEDGE.test(s.narration)) { P.push(`Scene ${i + 1}: a scene with an amount must use approximate wording (roughly, around, about, often, typically, varies).`); continue; }
    }
    if (s.verdict !== 'none') {
      if (!VERDICT_WORDS.test(i === sc.length - 1 ? s.narration : lastSentence(s.narration))) { P.push(`Scene ${i + 1}: the LAST sentence must state the verdict in words (legal, illegal, scam, risky, depends...).`); continue; }
      if (BAD_VERDICT.includes(s.verdict)) {
        if (!ILLEGAL_HEDGE.test(s.narration)) { P.push(`Scene ${i + 1}: describe wrongdoing with careful wording (often, can, may, usually, in many countries), not flat accusations.`); continue; }
        if (/[a-z,] [A-Z][a-z]+/.test(s.narration.replace(/\bI\b/g, ''))) { P.push(`Scene ${i + 1}: do not name companies, brands or people in an illegal/scam/risky scene (describe the pattern only).`); continue; }
      }
    }
  }
  if (words < 45 || words > 135) { P.push(`Total narration must be 45-135 words (it has ${words}).`); }
  if (sc[0].verdict !== 'none') { P.push('Scene 1 (hook) must have verdict "none".'); }
  if (sc[0].heading.length > 44) { P.push('Hook heading too long.'); }
  if (!COUNTRY.test(sc[sc.length - 1].narration)) { P.push('The last scene must say rules differ by country / check local rules.'); }
  const kinds = sc.map((s) => s.verdict);
  if (format === 'verdict_list') {
    if (kinds.slice(1, 4).some((k) => k === 'none') || kinds[4] !== 'none') { P.push('verdict_list: scenes 2-4 need a verdict, scene 5 must be "none".'); }
    if (!kinds.includes('legal')) { P.push('verdict_list needs at least one "legal".'); }
    if (!kinds.some((k) => BAD_VERDICT.includes(k) || k === 'depends')) { P.push('verdict_list needs at least one illegal/scam/risky/depends.'); }
    if (sc.slice(1, 4).some((s, i) => s.num !== i + 1)) { P.push('verdict_list: scenes 2-4 must have num 1, 2, 3.'); }
  } else if (format === 'looks_legal') {
    if (!kinds.some((k) => BAD_VERDICT.includes(k))) { P.push('looks_legal needs an illegal/scam/risky verdict scene.'); }
    if (!kinds.includes('legal')) { P.push('looks_legal needs a legal alternative scene with verdict "legal".'); }
  } else if (format === 'legal_howto') {
    if (!kinds.includes('legal')) { P.push('legal_howto needs a scene with verdict "legal".'); }
    if (!sc.some((s) => s.amount)) { P.push('legal_howto needs one scene with an approximate amount counter.'); }
  }
  const topicText = j.hustles.join(' ') + ' ' + j.topic;
  if (recent.some((r) => U.jaccard(r.t || '', topicText) > 0.5)) { P.push('Topic is too similar to a recent video; choose different side hustles.'); }
  return P.join(' | ');
}

function pickFormat() {
  const forced = process.env.FORMAT && FORMATS[process.env.FORMAT] ? process.env.FORMAT : '';
  if (forced) return forced;
  const hist = U.readJson(path.join(U.DATA_DIR, 'lane_used.json'), { topics: [] }).topics;
  const last = hist.length ? hist[hist.length - 1].f : '';
  const pool = [['verdict_list', 4], ['looks_legal', 3], ['legal_howto', 2]].filter(([f]) => f !== last);
  const total = pool.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [f, w] of pool) if ((r -= w) <= 0) return f;
  return pool[0][0];
}

async function makePlan(format) {
  const recent = U.readJson(path.join(U.DATA_DIR, 'lane_used.json'), { topics: [] }).topics.slice(-30);
  const sugg = await research();
  const system =
    'You write 30-45 second YouTube Shorts scripts for @only_lanecash, a worldwide finance channel about side income, mostly digital. The channel separates LEGAL side hustles from ILLEGAL ones and from ones that LOOK safe and legal but are not, or depend on the country. ' +
    'Audience is global: never assume one country\'s laws, taxes or currency; dollar amounts are approximate USD ranges. Calm, direct, plain English a teenager understands. You are not a lawyer or financial adviser: describe patterns, never give personal advice, never promise income, never invent statistics or studies, never name real companies, apps or people as scams.';
  let hint = '';
  for (let attempt = 0; attempt < 4; attempt++) {
    const user = `Write the script plan for one Short.
FORMAT "${format}": ${FORMATS[format]}

Allowed visuals per scene (the stickman is always on screen):
- pose_a then pose_b (the stickman moves from one to the other): ${POSES.join(', ')}
- mouth: ${MOUTHS.join(', ')}
- props (max 3): laptop, phone, box, card, bill, coin, chart (chart only together with laptop or alone), bubble (needs "text", max 38 chars, a short quote of the pitch), warning, siren. At most one of laptop/phone/box/card/bill/coin. warning/siren only with bubble or alone.
- optional amount counter {"to": number, "prefix": "~$", "suffix": "/mo"} - ONLY approximate, narration must say roughly / around / often / typically / varies.
- verdict: ${VERDICTS.join(', ')}. When a scene has a verdict, its LAST sentence states it in words ("That one is illegal in many places.", "Selling templates is legal."), because the stamp lands as that sentence starts.

Rules:
- Narration: every scene after the hook is 2-3 short sentences (about 14-26 words); the hook is one short question or surprising line (4-14 words); total 55-120 words; spoken aloud, no emojis, no hashtags, no URLs. Length example for ONE scene about a different topic (copy only the length, never the words): "Reselling thrifted clothes online is allowed almost everywhere. Sellers often earn around a hundred dollars a month, and returns eat some of it. So this one is legal."
- Scenes about wrongdoing: careful wording (often, can, may, usually, in many countries), no brand or person names. Describe how the pattern works and why the person doing it is the one at risk.
- Legal ones: realistic and honest about effort, earnings vary, mention a catch.
- Accuracy: freelancing, selling products online, investing in stocks or crypto, surveys, print-on-demand and tutoring are legal in most countries (they can still be risky or lose money; say risky, not illegal). Only call something illegal or a scam when the pattern itself is: reshipping or money-mule jobs, pyramid schemes, fake reviews for pay, unlicensed financial advice in many places, account selling that breaks platform rules, advance-fee job offers.
- Mostly digital hustles. Never claim guaranteed income. Never say "100%". Never give tax or legal advice for a specific person.
- The last scene says that rules differ by country and to check your local rules.
- "heading" is the on-screen title of the scene (4-44 characters, plain words).
- "hustles": 1-4 short names of the side hustles covered (used to avoid repeating topics).
Avoid repeating these recent topics: ${recent.map((r) => r.t).slice(-15).join(' | ') || '(none yet)'}
What people type into YouTube search right now (use for ideas and wording when they fit): ${sugg.join('; ') || '(unavailable)'}
${hint}
Return JSON only:
{"topic": "short topic phrase", "hustles": ["name"], "scenes": [{"num": null, "heading": "...", "narration": "...", "verdict": "none", "pose_a": "idle", "pose_b": "think", "mouth": "smile", "props": [{"kind": "phone"}], "amount": null}]}`;
    const j = normalize(await AI.llmJson(system, user, { maxTokens: 2600, prefer: ['gemini', 'groq'] }), format);
    if (!j || !j.scenes) { hint = 'Previous attempt was not valid JSON. '; continue; }
    const problem = validate(j, format, recent);
    if (problem) { hint = `Previous attempt was rejected for these reasons - fix ALL of them: ${problem}\n`; U.log('plan rejected: ' + problem); continue; }
    const judge = await AI.llmJson(
      'You are a careful fact-checker and YouTube policy reviewer for a finance channel.',
      `Review this Short script for a global audience.\n${j.scenes.map((s, i) => `${i + 1}. [${s.verdict}] ${s.narration}`).join('\n')}\n\nCheck: (1) every legal/illegal verdict is accurate for most countries as worded, or clearly says it depends; (2) no income promises, invented statistics, personal advice or real brand/person accusations; (3) the narration matches each scene's verdict; (4) it reads as natural, grammatical English with a clear point. JSON only: {"ok": true or false, "problem": "what to fix"}`,
      { maxTokens: 250, prefer: ['groq', 'gemini'] }
    );
    if (!judge || judge.ok !== true) { hint = `Previous attempt was rejected by the reviewer${judge && judge.problem ? ': ' + judge.problem : ''}. Rewrite it.\n`; U.log('plan judged unsafe/unclear: ' + (judge && judge.problem)); continue; }
    return j;
  }
  throw new Error('Script writer failed after 4 attempts (no valid, reviewed plan). Nothing was posted.');
}

module.exports = { makePlan, validate, normalize, pickFormat, FORMATS, POSES, PRIMARY, ALERTS, lastSentence };
