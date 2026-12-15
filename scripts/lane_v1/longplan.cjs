'use strict';
/**
 * Long-form script writer for the finance channel (10 minutes by default, 60 on request).
 * 1) one outline call (title, chapters, a Wikipedia search term per chapter)
 * 2) one call per chapter, grounded with Wikipedia/DuckDuckGo facts for that chapter (never invented stats)
 * Chapters that fail twice are dropped; the run fails (nothing posted) if too few chapters survive.
 */
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');
const Topics = require('./topics.cjs');
const NewT = require('./newtypes.cjs');

const POSES = ['present', 'point', 'think', 'shrug', 'worry', 'point_up', 'cross', 'celebrate'];
const VERDICTS = ['legal', 'illegal', 'depends', 'risky', 'scam', 'none'];
const BANNED = /\b(guarantee[sd]?|get rich|rich quick|risk[- ]free|never lose|secret method)\b|100\s?%/i;
const WPM = 150;

const FORMATS = {
  deep_dive: 'DEEP DIVE on ONE side hustle or money mechanism. Chapters (adapt names): what it is in plain words; who pays whom (money flow); what beginners really earn and spend; is it legal (and how that changes by country); the catch and the risks; how to start the legal way; common mistakes; verdict and recap.',
  roundup: 'ROUNDUP of distinct side hustles or scam patterns, one chapter each, every chapter ending with a clear verdict (legal / illegal / risky / depends) and the real reason. Mix legal ones, illegal ones, and ones that look legal but are not.',
  scam_anatomy: 'ANATOMY OF A SCAM PATTERN: the pitch people hear; how it really works behind the scenes; who gets paid and who loses; the warning signs; why the person doing it is at legal risk; what to do instead (a legal alternative); recap.'
};

Object.assign(FORMATS, NewT.LONG_TEXT); // start_small_guide, guru_lessons

function pickLongFormat() {
  if (process.env.LONG_FORMAT && FORMATS[process.env.LONG_FORMAT]) return process.env.LONG_FORMAT;
  const hist = U.readJson(path.join(U.DATA_DIR, 'lane_used.json'), { topics: [] }).topics.filter((t) => t.long);
  const last = hist.length ? hist[hist.length - 1].f : '';
  const pool = Object.keys(FORMATS).filter((f) => f !== last);
  pool.push(...pool.filter((f) => NewT.NEW_LONG.includes(f))); // the newer types count double
  return U.shuffle(pool)[0];
}

function clampStr(s, n) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, n); }
const wc = (t) => String(t).split(/\s+/).filter(Boolean).length;

const TRANS = ['whip', 'smear', 'fade', 'cut'];
// AI-drawn scene: a few shapes on a 0-100 grid. Anything invalid is dropped; fewer than 2 good shapes -> caller falls back to a normal visual.
function normDraw(v) {
  const n = (x, lo, hi) => { const f = Number(x); return Number.isFinite(f) ? Math.max(lo, Math.min(hi, f)) : null; };
  const out = [];
  for (const s of (Array.isArray(v.shapes) ? v.shapes : []).slice(0, 10)) {
    if (!s || typeof s !== 'object') continue;
    const k = String(s.k || '').toLowerCase();
    const x = n(s.x, 0, 100), y = n(s.y, 0, 100);
    if (x === null || y === null) continue;
    const t = clampStr(s.t, 26);
    if (k === 'circle') out.push({ k, x, y, r: n(s.r, 3, 24) || 9, t });
    else if (k === 'box') out.push({ k, x, y, w: n(s.w, 8, 60) || 24, h: n(s.h, 6, 40) || 14, t });
    else if (k === 'line' || k === 'arrow') { const x2 = n(s.x2, 0, 100), y2 = n(s.y2, 0, 100); if (x2 !== null && y2 !== null) out.push({ k, x, y, x2, y2, t }); }
    else if (k === 'text' && t) out.push({ k, x, y, t, s: n(s.s, 20, 64) || 40 });
    else if (k === 'icon') out.push({ k, x, y, n: clampStr(s.n, 12) || 'coin', r: n(s.r, 4, 24) || 10 });
  }
  return out.length >= 2 ? { type: 'draw', title: clampStr(v.title, 44), shapes: out } : null;
}

function normVis(v, beat, chTitle) {
  v = v && typeof v === 'object' ? v : {};
  const tr = TRANS.includes(String(v.trans || '').toLowerCase()) ? String(v.trans).toLowerCase() : null;
  const r = normVis0(v, beat, chTitle);
  if (tr) r.trans = tr;
  return r;
}

function normVis0(v, beat, chTitle) {
  v = v && typeof v === 'object' ? v : {};
  if (String(v.type || '').toLowerCase() === 'draw') { const dr = normDraw(v); if (dr) return dr; }
  const t = String(v.type || '').toLowerCase();
  const items = (a, n, m) => (Array.isArray(a) ? a : []).map((x) => clampStr(x, m)).filter(Boolean).slice(0, n);
  if (t === 'bullets' && items(v.items, 4, 34).length >= 2) return { type: 'bullets', heading: clampStr(v.heading || chTitle, 52), items: items(v.items, 4, 34) };
  if (t === 'stat' && Number.isFinite(Number(v.value))) return { type: 'stat', label: clampStr(v.label, 60), value: Number(v.value), prefix: clampStr(v.prefix, 3), suffix: clampStr(v.suffix, 8), note: clampStr(v.note || 'Example for illustration, not a promise.', 80) };
  if (t === 'compare' && v.left && v.right && items(v.left.items, 3, 36).length && items(v.right.items, 3, 36).length) return { type: 'compare', left: { title: clampStr(v.left.title, 20), items: items(v.left.items, 3, 36) }, right: { title: clampStr(v.right.title, 20), items: items(v.right.items, 3, 36) }, left_good: v.left_good !== false };
  if (t === 'flow' && items(v.nodes, 3, 22).length >= 2) return { type: 'flow', heading: clampStr(v.heading || 'How the money moves', 48), nodes: items(v.nodes, 3, 22), edges: items(v.edges, 2, 30), caption: clampStr(v.caption, 80) };
  if (t === 'quote' && v.text) return { type: 'quote', text: clampStr(v.text, 120), caption: clampStr(v.caption, 70) };
  return { type: 'icon', heading: clampStr(v.heading || v.title || chTitle, 56), caption: clampStr(v.caption, 90), kw: clampStr(v.icon_keywords || v.heading || chTitle, 60) };
}

function normBeats(j, chTitle) {
  const out = [];
  let prev = '';
  for (const b of (j && Array.isArray(j.beats) ? j.beats : [])) {
    let narr = clampStr(b.narration, 420);
    if (BANNED.test(narr)) narr = narr.split(/(?<=[.!?])\s+/).filter((s) => !BANNED.test(s)).join(' ');
    if (wc(narr) < 8) continue;
    if (wc(narr) > 70) narr = narr.split(/\s+/).slice(0, 62).join(' ').replace(/[,;:\s]+$/, '') + '.';
    const vis = normVis(b.vis, b, chTitle);
    if (vis.type === prev && (vis.type === 'icon' || vis.type === 'bullets')) vis.type = vis.type; // repeats are allowed but rare; the builder alternates icon style
    prev = vis.type;
    let verdict = String(b.verdict || 'none').toLowerCase();
    if (!VERDICTS.includes(verdict)) verdict = 'none';
    out.push({ narration: narr, vis, verdict, pose: POSES.includes(b.pose) ? b.pose : null });
  }
  return out;
}

async function makeLongPlan(minutes) {
  minutes = Math.max(3, Math.min(70, minutes || 10));
  const format = pickLongFormat();
  const recent = U.readJson(path.join(U.DATA_DIR, 'lane_used.json'), { topics: [] }).topics.slice(-40);
  let idea = (process.env.LONG_TOPIC ? [{ topic: process.env.LONG_TOPIC, angle: '' }] : Topics.pick(1, recent))[0] || { topic: 'side hustles that look legal', angle: '' };
  if (NewT.NEW_LONG.includes(format) && !process.env.LONG_TOPIC) { const sub = await NewT.prepare(format === 'guru_lessons' ? 'guru_lesson' : 'start_small', recent); idea = { topic: sub.topic, angle: '' }; }
  if (Topics.state && Topics.state.topic && idea.topic === Topics.state.topic) U.log('RESEARCH EFFECT -> topic taken from this week\'s research: ' + idea.topic);
  const nCh = minutes <= 12 ? 6 : Math.round(minutes / 4);
  const perCh = Math.round((minutes * WPM) / nCh);
  const mainFacts = await Topics.getFacts(idea.topic);
  U.log(`long plan: ${minutes} min, ${nCh} chapters, ~${perCh} words each, format=${format}, topic=${idea.topic}`);
  const system = 'You write long YouTube explainers for a worldwide finance and small-business channel for beginners with little money. The channel mostly separates LEGAL side hustles from ILLEGAL ones and from ones that LOOK legal but are not, or depend on the country. Global audience: never assume one country\'s laws, taxes or currency. Calm, direct, plain English a teenager understands. You are not a lawyer or financial adviser: describe patterns, never give personal advice, never promise income, never invent statistics, studies, cases or quotes, never name real companies, apps or people as scams.';
  let outline = null;
  for (let a = 0; a < 2 && !outline; a++) {
    const j = await AI.llmJson(system, `Plan ONE long video (${minutes} minutes, exactly ${nCh} chapters).
FORMAT: ${FORMATS[format]}
TOPIC: ${idea.topic}${idea.angle ? ' (angle: ' + idea.angle + ')' : ''}
${mainFacts ? 'Background facts: ' + mainFacts : ''}
Avoid these recent topics: ${recent.map((r) => r.t).slice(-12).join(' | ') || '(none)'}
Chapter 1 is the INTRO (hook, why this matters, what the viewer will learn). The last chapter is the RECAP with the main takeaways. EVERY chapter must teach something the others do not: no two chapters may make the same point, give the same example or explain the same money flow. Give each chapter its own distinct angle and its own 3 points.
"ranked": true ONLY if this is a real countdown or ranking (then chapters are numbered on screen); otherwise false.
Return JSON only: {"title":"YouTube title, max 85 chars, curiosity but honest, no clickbait lies","thumb_text":"2-4 big words","description":"2 sentences for the video description","tags":["8 short tags"],"ranked":false,"chapters":[{"title":"max 6 words","eyebrow":"2-3 word label","search":"2-4 word Wikipedia-style search term for this chapter's facts","brief":"one line: what this chapter covers","points":["3 short, DIFFERENT points that ONLY this chapter makes"]}]}`, { maxTokens: 1800, prefer: ['groq', 'gemini'] });
    if (j && Array.isArray(j.chapters) && j.chapters.length >= Math.min(4, nCh) && j.title) outline = j;
  }
  if (!outline) throw new Error('Long script: the outline could not be written. Nothing was posted.');
  outline.chapters = outline.chapters.slice(0, nCh);
  const chapters = [];
  let prevSummary = '';
  const covered = []; // short points already made, so later chapters never repeat them
  const seenNarr = [];
  for (let i = 0; i < outline.chapters.length; i++) {
    const ch = outline.chapters[i];
    const facts = (await Topics.getFacts(ch.search || ch.title)) || mainFacts;
    const beatsN = Math.max(4, Math.round(perCh / 36));
    let beats = [];
    for (let a = 0; a < 3 && beats.length < Math.max(3, beatsN - 3); a++) {
      if (a > 0) await new Promise((r) => setTimeout(r, 25000)); // free-tier rate limits (Groq 429) clear after about 20 s: wait, then try the better model again
      const j = await AI.llmJson(system, `Write chapter ${i + 1} of ${outline.chapters.length} of the video "${outline.title}".
CHAPTER: ${ch.title} - ${ch.brief || ''}
${i === 0 ? 'This is the INTRO. Beat 1 is the HOOK: 12-22 words, it MUST name the subject "' + idea.topic + '" and open a specific question, surprising fact or bold claim about it (never a generic opener like "have you ever wondered"). Then say what the viewer will learn.' : ''}${i === outline.chapters.length - 1 ? 'This is the RECAP: summarise the main takeaways, remind that rules differ by country and to check local rules. Do not say goodbye; a follow line is added automatically.' : ''}
Grounding facts (use for specifics; do not invent numbers, cases or studies beyond them): ${facts || '(none: stay general and explain the mechanism, no statistics)'}
This chapter covers ONLY these points: ${(Array.isArray(ch.points) && ch.points.length ? ch.points.map((x) => clampStr(x, 90)).join(' | ') : ch.brief || ch.title)}.
Already said earlier in this video (NEVER repeat, rephrase or give another example of these): ${covered.slice(-16).join(' | ') || '(nothing yet)'}.
Previous chapter was about: ${prevSummary || '(start of video)'}.
Write ${beatsN} BEATS (about ${perCh} words in total). Each beat = 28-42 words of spoken narration in short punchy sentences: explain for a total beginner. EVERY beat makes a NEW point that no earlier beat or chapter made. Use a concrete mini-example only when it adds something new. Do not restate whether it is legal, who pays whom, or the platform fee unless that is this chapter's own topic. ${NewT.NEW_LONG.includes(format) ? 'Include a practical tip only if it is new.' : ''} Vary the sentence openings.
Each beat has ONE visual, chosen to fit what is said; use a mix and never the same visual type three beats in a row:
- {"type":"icon","heading":"3-6 words","caption":"one short line","icon_keywords":"1-2 words"}
- {"type":"bullets","heading":"3-6 words","items":["2-4 items, each max 30 chars"]}
- {"type":"stat","label":"what the number is","value":number,"prefix":"$","suffix":"","note":"say it is an example"} ONLY with a number from the facts or a clearly labelled illustrative example
- {"type":"compare","left":{"title":"Legal","items":["max 3"]},"right":{"title":"Illegal","items":["max 3"]},"left_good":true}
- {"type":"flow","heading":"Who pays whom","nodes":["You","Platform","Client"],"edges":["what moves","what moves"],"caption":"one line"}
- {"type":"quote","text":"the pitch people hear, max 110 chars","caption":"The pitch"}
- {"type":"draw","title":"max 5 words","shapes":[...]} YOUR OWN DRAWING, use it for about 1 beat in 4 when a simple diagram explains better. Grid is 0-100 (x right, y down). Shapes: {"k":"circle","x":15,"y":45,"r":10,"t":"You"} {"k":"box","x":50,"y":45,"w":24,"h":14,"t":"Platform"} {"k":"arrow","x":25,"y":45,"x2":38,"y2":45,"t":"work"} {"k":"line",...same as arrow} {"k":"text","x":50,"y":90,"t":"max 25 chars","s":36} {"k":"icon","x":50,"y":80,"n":"coin|check|x|wallet|shield|lock|alert|trend|users|banknote","r":8}. 3-8 shapes, labels max 3 words, keep shapes apart so nothing overlaps.
Any visual may add "trans":"whip"|"smear"|"fade"|"cut" (how it enters; whip for a fast change of topic, smear for a movement, fade for calm; default fade).
"verdict": legal|illegal|risky|depends|scam|none (a stamp shows on screen; use it only on the beat that states the verdict, otherwise "none"). Careful wording for wrongdoing (often, can, may, in many countries). ${format === 'guru_lessons' ? 'You may name the person the video is about, using only the grounding facts for facts about them.' : 'No brand or person names.'} No emojis, URLs, hashtags. Never promise income. Never say 100 percent. Do not use numbered lists.
Return JSON only: {"summary":"6 words","covered":["3 very short points this chapter made"],"beats":[{"narration":"...","vis":{...},"verdict":"none"}]}`, { maxTokens: 3600, prefer: ['groq', 'gemini'] });
      beats = normBeats(j, ch.title).filter((b) => !seenNarr.some((s) => U.jaccard(s, b.narration) > 0.4)); // drop near-copies of earlier beats (no AI call)
      const avg = beats.reduce((x, b) => x + wc(b.narration), 0) / Math.max(1, beats.length);
      if (beats.length && avg < 18) beats = []; // thin fragments: try again
      if (j && j.summary) prevSummary = clampStr(j.summary, 60);
      if (beats.length && j && Array.isArray(j.covered)) j.covered.slice(0, 4).forEach((x) => covered.push(clampStr(x, 70)));
    }
    if (i === 0 && beats.length) { // the hook must be about THIS video's subject (no AI call)
      const tw = String(idea.topic).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 3 && !['side', 'hustle', 'hustles', 'lessons', 'lesson', 'money', 'online', 'legal', 'illegal'].includes(w));
      const hit = (s) => !tw.length || tw.some((w) => String(s).toLowerCase().includes(w.slice(0, 5)));
      if (!hit(beats[0].narration)) {
        const T = String(idea.topic).replace(/\s+/g, ' ').trim().split(' ').slice(0, 7).join(' ');
        beats[0].narration = `${T.charAt(0).toUpperCase() + T.slice(1)}: here is what most people get wrong, and what nobody tells you. ` + beats[0].narration;
        U.log('long hook did not name the subject; topic hook added');
      }
      U.log('HOOK: ' + beats[0].narration.slice(0, 140));
    }
    beats.forEach((b) => seenNarr.push(b.narration));
    if (beats.length >= 3) chapters.push({ title: clampStr(ch.title, 60), eyebrow: clampStr(ch.eyebrow, 30), beats });
    else U.log(`chapter ${i + 1} "${ch.title}" dropped (only ${beats.length} usable beats)`);
  }
  if (chapters.length < Math.max(4, Math.ceil(outline.chapters.length * 0.66))) throw new Error(`Long script: only ${chapters.length} of ${outline.chapters.length} chapters could be written. Nothing was posted.`);
  const words = chapters.reduce((a, c) => a + c.beats.reduce((x, b) => x + wc(b.narration), 0), 0);
  return {
    format, long: true, topic: idea.topic, title: clampStr(outline.title, 95), thumb_text: clampStr(outline.thumb_text || outline.title, 28),
    description: clampStr(outline.description, 400), tags: (Array.isArray(outline.tags) ? outline.tags : []).map((t) => clampStr(t, 30)).filter(Boolean).slice(0, 10),
    ranked: outline.ranked === true, chapters, words, minutes
  };
}

module.exports = { makeLongPlan, normBeats, normVis };
