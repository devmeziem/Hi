'use strict';
/**
 * Driftreel story engine v2. The LENGTH of the video follows the story:
 *   1. One AI call proposes fresh subjects (nothing is seeded). The first unused subject with a real Wikipedia article wins.
 *   2. The size of the source article decides how many chapters the story has (2..8). Thin article = short video, rich article = long video.
 *      7-8 chapters = TWO PARTS made in the same run (part 1 ends on a cliffhanger and points to part 2).
 *   3. One AI call plans the story (hooks, chapters, climax, ending question). Then small AI calls write the chapters in spoken English,
 *      2 chapters per call, each beat with museum search words. Too-short chapters get ONE expansion retry, nothing is ever rejected.
 *   4. Openings, endings, outro lines are rotated (not templated): the structure ids are saved in the history so they do not repeat back to back.
 * Own words only (retelling), legends are labelled as legends, the description carries a disclaimer and the Wikipedia source.
 */
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');

const HIST = path.join(U.DATA_DIR, 'driftreel_history.json');
const UA = { 'User-Agent': 'DriftreelBot/1.0 (https://github.com/devmeziem)', Accept: 'application/json' };
const HANDLE = '@driftreel.tv';

const WORDS_PER_CHAPTER = 135;     // target; the real voice speaks about 2.4 words a second
const CHAPTER_MIN = 2, CHAPTER_MAX = 8;

function loadHist() { const h = U.readJson(HIST, { items: [] }); return Array.isArray(h.items) ? h : { items: [] }; }
function saveHist(story) {
  const h = loadHist();
  h.items.push({ title: story.title, subject: story.subject, region: story.region, kind: story.kind, wiki: story.wiki, opening: story.opening, ending: story.ending, outro: story.outroId, parts: story.parts.length, at: new Date().toISOString().slice(0, 10) });
  h.items = h.items.slice(-250);
  U.writeJson(HIST, h);
}
async function getJson(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(25000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

/** Wikipedia article text (up to 12000 chars) for grounding. Returns { title, text, fullLength } or null. */
async function wikiFacts(name) {
  try {
    const s = await getJson('https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=' + encodeURIComponent(name));
    const title = s.query && s.query.search && s.query.search[0] && s.query.search[0].title;
    if (!title) return null;
    // no exchars: the API caps it for long extracts, so the full plain text is fetched and cut here
    const j = await getJson('https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exsectionformat=plain&redirects=1&format=json&titles=' + encodeURIComponent(title));
    const pg = j.query && Object.values(j.query.pages || {})[0];
    let text = pg && String(pg.extract || '').replace(/\n{2,}/g, '\n').replace(/==+[^=\n]+==+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!text) return null;
    const cut = text.search(/\s(See also|References|External links|Further reading|Bibliography)\s/);
    if (cut > text.length * 0.5) text = text.slice(0, cut);
    return text.length > 400 ? { title: pg.title, text: text.slice(0, 12000), fullLength: text.length } : null;
  } catch (_) { return null; }
}

const STOP = new Set('the a an of and or to in on at for with from by is are was were story tale legend myth history ancient the'.split(' '));
const sig = (s) => U.norm(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w));
function tooSimilar(a, b) { const x = sig(a), y = new Set(sig(b)); if (!x.length || !y.size) return false; const hit = x.filter((w) => y.has(w)).length; return hit / Math.min(x.length, y.size) >= 0.6; }
function clean(s) { return String(s || '').replace(/<think>[\s\S]*?<\/think>/gi, ' ').replace(/[#*_`]/g, '').replace(/\s+/g, ' ').trim(); }
function cap(s, n) { s = clean(s); if (s.length <= n) return s; const c = s.slice(0, n); return c.slice(0, Math.max(c.lastIndexOf(' '), n - 12)).replace(/[,;:\- ]+$/, ''); }
const wc = (s) => clean(s).split(/\s+/).filter(Boolean).length;

/* ------------------------------------------------------------------ length follows the story */
/** How many chapters the source can carry: about 1100 characters of article per chapter, 2 at the least, 8 at the most. */
function chaptersFor(textLength) {
  const forced = parseInt(process.env.DRIFT_CHAPTERS || '', 10);
  if (forced >= CHAPTER_MIN && forced <= CHAPTER_MAX) return forced;
  return Math.max(CHAPTER_MIN, Math.min(CHAPTER_MAX, Math.floor(textLength / 1100)));
}
/** 7+ chapters = two parts (4+3 or 4+4). DRIFT_MODE=single|two|auto overrides. */
function partsFor(n) {
  const mode = (process.env.DRIFT_MODE || 'auto').toLowerCase();
  if (mode === 'two' && n >= 4) return [Math.ceil(n / 2), Math.floor(n / 2)];
  if (mode === 'single') return [n];
  return n >= 7 ? [Math.ceil(n / 2), Math.floor(n / 2)] : [n];
}

/* ------------------------------------------------------------------ variety (not templated) */
const OPENINGS = [
  { id: 'cold_open', brief: 'Open INSIDE the most dramatic moment of the story (one vivid sentence), then rewind ("but to see how it came to this, go back") and tell it in order.' },
  { id: 'object', brief: 'Open on one strange object or place from the story and the secret it carried, then widen out to the people.' },
  { id: 'question', brief: 'Open with the single question the whole story answers, then promise the answer at the end.' },
  { id: 'consequence', brief: 'Open with what happened to the main person at the very end (the consequence first), then go back to how it began.' },
  { id: 'contradiction', brief: 'Open with a contradiction ("the ruler who ... yet ...") and let the story resolve it.' },
  { id: 'picture', brief: 'Open by putting the viewer inside the scene ("Picture a ... at dawn ...") for two sentences, then the first twist.' }
];
const ENDINGS = [
  { id: 'irony', brief: 'End on the final irony: the detail that flips the meaning of everything before it.' },
  { id: 'echo', brief: 'End by echoing the first line of the story, now with a new meaning.' },
  { id: 'today', brief: 'End with what remains of it today (a place, a custom, a saying, an object) in one concrete image.' },
  { id: 'debate', brief: 'End by laying out the two honest readings of what happened, so viewers argue in the comments.' },
  { id: 'quiet', brief: 'End quietly on a human detail, no moral, a single plain sentence.' }
];
function rotate(list, hist, key) {
  const recent = hist.items.slice(-4).map((x) => x[key]);
  const fresh = list.filter((x) => !recent.includes(x.id));
  return U.pick(fresh.length ? fresh : list);
}

/** Spoken outro lines (code, no AI call). {q} = the comment question. The words like / comment / save / share / follow trigger the on-screen icons. */
const OUTROS_FINAL = [
  { id: 'f1', t: 'If this story held you till the end, like the video. Save it so you can tell it again. Share it with someone who loves strange history. And follow this account for more. {q}' },
  { id: 'f2', t: 'That is the story. Now your turn. {q} Comment your answer below, save this one for later, and follow this account for the next story.' },
  { id: 'f3', t: 'Three things before you go. Like this video. Comment this: {q} And follow this account, because a new story is coming soon.' },
  { id: 'f4', t: 'Not many people know this one. If you enjoyed it, share it with a friend, save it, and follow this account for more tales from the past. {q}' },
  { id: 'f5', t: 'If you made it this far, hit like, then save it and share it. Follow this account for more history, myths and legends. {q}' }
];
const OUTROS_CLIFF = [
  { id: 'c1', t: 'And that is where it stops, for now. Part two is coming on this account today. Follow so you do not miss it, and like this video if you want the ending.' },
  { id: 'c2', t: 'You need part two, I know. Follow this account and it is yours. Save this part so you can watch both back to back.' },
  { id: 'c3', t: 'The next part answers everything. Follow this account, part two lands later today. Like this one if you cannot wait.' }
];
const RECAPS = [(r) => `Part two. Last time: ${r}`, (r) => `Welcome back to part two. Quickly, where we stopped: ${r}`, (r) => `This is part two. So far: ${r}`];

/* ------------------------------------------------------------------ AI calls */
async function proposeSubjects(hist) {
  const recent = hist.items.slice(-40);
  const recentTitles = recent.map((x) => x.subject || x.title).filter(Boolean);
  const recentRegions = [...new Set(recent.slice(-6).map((x) => x.region).filter(Boolean))];
  const sys = 'You pick story subjects for a vertical-video channel about ancient and medieval history, myths, folk tales and legends from every part of the world. Return JSON only.';
  const user = `Propose 8 different subjects, each a SPECIFIC story (an event, a person's lesser-known moment, a myth episode, a folk tale or a legend), set before 1500 CE.
Choose stories that are RICH: they have a beginning, a turn, a climax and an aftermath, with enough real detail for 3 to 8 minutes of storytelling (a famous siege, a long journey, a rise and fall, a betrayal, an expedition, a trial, a myth cycle episode). Avoid one-line trivia.
Spread them across different cultures and continents (Africa, the Middle East, South Asia, East Asia, Europe, the Americas, Oceania). Prefer stories with a twist, a mystery, a betrayal or a strange object.
Do NOT repeat or paraphrase these recent subjects:
${recentTitles.join(' | ') || '(none yet)'}
${recentRegions.length ? 'Avoid these regions this time: ' + recentRegions.join(', ') : ''}
For each give "wiki": the exact title of an English Wikipedia article that covers it in depth.
JSON: {"subjects":[{"subject":"short name of the story","wiki":"Wikipedia article title","region":"e.g. West Africa","kind":"history|myth|folk_tale|legend"}]}`;
  const j = await AI.llmJson(sys, user, { maxTokens: 1000 });
  return (j && Array.isArray(j.subjects) ? j.subjects : []).filter((x) => x && x.subject && x.wiki);
}

const KIND_LABEL = { history: 'a true historical episode', myth: 'a myth', folk_tale: 'a folk tale', legend: 'a legend' };
const SYS_WRITER = 'You are the narrator-writer of Driftreel, a vertical-video storytelling channel. You retell ancient history, myths and folk tales as gripping spoken stories in plain, vivid English that a 12 year old follows. Return JSON only.';

async function planStory(subject, facts, n, parts, opening, ending) {
  const split = parts.length > 1 ? `The story is told in TWO PARTS: part one = chapters 1-${parts[0]}, part two = chapters ${parts[0] + 1}-${n}. Part one must end on a CLIFFHANGER (the decisive moment is about to happen but is not shown).` : 'The story is told in one video.';
  const user = `Plan a spoken story (${KIND_LABEL[subject.kind] || 'a story'}) with exactly ${n} chapters.
SUBJECT: ${subject.subject}
SOURCE TEXT (your only facts; retell in your OWN words, never copy sentences):
${facts.text}

${split}
Opening style: ${opening.brief}
Ending style: ${ending.brief}
Give the story ONE climax chapter (index from 1) where tension peaks, and a clear arc: setup, rising trouble, a turn, the climax, the aftermath.
Only plan facts, names, dates and numbers that appear in the source text. If it is a myth, folk tale or legend, it must say so naturally once ("the legend says").
Return:
- "title": max 46 chars, plain.
- "hooks": 4 different opening lines, each 7-12 words, each names the person, place or object of THIS story AND opens a curiosity gap with a different trick (startling fact / question / contradiction / warning). Never generic ("You won't believe", "Did you know").
- "art_hook": 2-4 words to search a museum for an artwork matching the hook, catalogued like a museum does (culture + object type): "Egyptian tomb painting", "Greek vase warrior", "Benin bronze plaque". "alts_hook": 3 broader fallback searches.
- "era": like "c. 1323 BCE" or "9th century CE". "place": short place name.
- "chapters": ${n} items {"title": short, "gist": 1-2 sentences of what happens, with its key facts from the source}.
- "climax": the climax chapter number.
- "recap": ONE sentence (max 22 words) that recaps what happened up to the cliffhanger.
- "question": a real question about the story viewers can answer in the comments (max 14 words), not yes/no.
- "caption": one tempting sentence for the post (max 140 chars), no hashtags. "tags": 3 niche hashtag words, lowercase letters only, no #.
JSON: {"title":"","hooks":["","","",""],"art_hook":"","alts_hook":["","",""],"era":"","place":"","chapters":[{"title":"","gist":""}],"climax":1,"recap":"","question":"","caption":"","tags":["","",""]}`;
  for (let a = 0; a < 2; a++) {
    const j = await AI.llmJson(SYS_WRITER, user, { maxTokens: 1800 });
    if (j && Array.isArray(j.hooks) && j.hooks.length && Array.isArray(j.chapters) && j.chapters.length >= Math.min(n, 2)) return j;
  }
  return null;
}

/** Writes a group of chapters (usually 2) as beats: one beat = 18-30 spoken words = one picture on screen. */
async function writeChapters(subject, facts, plan, idxs, prevTail, style, retryShort) {
  const list = idxs.map((i) => `Chapter ${i + 1} "${plan.chapters[i].title}": ${plan.chapters[i].gist}`).join('\n');
  const isLast = idxs.includes(plan.chapters.length - 1);
  const cliff = style.cliffAfter != null && idxs.includes(style.cliffAfter);
  const user = `Write chapters of the spoken story "${plan.title}" (${KIND_LABEL[subject.kind] || 'a story'}).
SOURCE TEXT (facts only; own words, never copy sentences):
${facts.text}

${prevTail ? 'The story so far ended with these words: "' + prevTail + '"\nContinue smoothly from there, do not repeat or recap.\n' : 'This is the first chapter right after the opening hook line, so do NOT repeat the hook; go straight into the story.\n'}CHAPTERS TO WRITE NOW:
${list}
Climax chapter of the whole story: ${plan.climax}.

Rules:
- Each chapter is about ${WORDS_PER_CHAPTER} words in 6 to 7 "beats". A beat is 18-30 spoken words (2 to 3 short sentences). Total words for these chapters: about ${WORDS_PER_CHAPTER * idxs.length}. ${retryShort ? 'The first attempt was TOO SHORT: add concrete detail from the source (who, where, what they saw, heard, feared, said) until the length is reached.' : ''}
- Storyteller voice: concrete, sensory, human. Real stakes, real people, a feeling in every beat. Vary sentence length. Short sentences for shocks. No lists, no lecture tone, no "In conclusion".
- Rising tension toward the climax; at the climax slow down and give it the most detail.
- Only state dates, numbers, names and quotes found in the source text. Legends are told as legends ("the story goes").
${isLast && !cliff ? `- This is the END of the whole story. Ending style: ${style.ending.brief} The final beat leaves a feeling, not a summary.\n` : ''}${cliff ? '- This chapter ENDS THE PART on a cliffhanger: stop at the moment right before the decisive thing happens, last line unresolved, something about to break.\n' : ''}- No emojis, no hashtags, no stage directions, no "in this video".
- Every beat gets "art": 2-4 words to search a museum for a matching public-domain artwork, catalogued like a museum does (culture + object type + maybe one subject word). Avoid obscure personal names and modern words. And "alts": 3 fallback searches that get broader (culture + object type; culture + generic art; just the material or era).
JSON: {"chapters":[{"n":${idxs[0] + 1},"beats":[{"text":"","art":"","alts":["","",""]}]}]}`;
  const j = await AI.llmJson(SYS_WRITER, user, { maxTokens: 2300 });
  const out = [];
  if (j && Array.isArray(j.chapters)) {
    for (const ch of j.chapters) {
      const beats = (ch && Array.isArray(ch.beats) ? ch.beats : []).filter((b) => b && clean(b.text).split(/\s+/).length >= 6).map((b) => ({ text: clean(b.text), art: clean(b.art), alts: Array.isArray(b.alts) ? b.alts.map(clean) : [] }));
      if (beats.length) out.push({ n: Number(ch.n) || null, beats });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ hooks and art queries */
const GENERIC_HOOK = /\b(you won'?t believe|did you know|legal or illegal|nobody tells you|this will blow|mind[- ]?blowing|shocking truth|secret they)\b/i;
/** Pick the strongest opening line in code (no extra AI call): names the subject, specific, short, a curiosity gap, no cliches. */
function hookScore(h, subjectWords) {
  const words = String(h).trim().split(/\s+/).length;
  const hw = new Set(sig(h));
  let sc = 0;
  if (subjectWords.some((x) => hw.has(x) || [...hw].some((y) => y.startsWith(x.slice(0, 5)) && x.length > 4))) sc += 4;
  if (words >= 7 && words <= 12) sc += 3; else if (words <= 14) sc += 1; else sc -= 3;
  if (/\?$/.test(h)) sc += 2;
  if (/\d/.test(h) || /\b(only|never|last|first|forty|thousand|hundred|million)\b/i.test(h)) sc += 1.5;
  if (/\b(yet|but|until|before|instead|without|refused|betrayed|cursed|vanished|buried|forbidden)\b/i.test(h)) sc += 1.5;
  if (GENERIC_HOOK.test(h)) sc -= 6;
  if (/^(in|during|long ago|once upon)\b/i.test(h)) sc -= 2;
  return sc;
}
/** Search ladder for one picture: specific first, then broader. Duplicates removed. */
function artLadder(primary, alts, story, kind) {
  const base = clean(primary);
  const two = base.split(' ').slice(-2).join(' ');
  const culture = clean(story.region || story.place || '');
  const generic = { history: 'ancient relief', myth: 'ancient vase painting', folk_tale: 'old illustration', legend: 'medieval manuscript' }[kind] || 'ancient relief';
  return [base].concat((alts || []).map(clean), [two, clean(story.subject), culture && culture + ' ancient art', culture && culture + ' ' + generic, generic, 'manuscript', 'marble statue'])
    .filter((q) => q && q.length > 2).filter((q, i, a) => a.findIndex((x) => x.toLowerCase() === q.toLowerCase()) === i).slice(0, 9);
}

/** Which beats get the presenter on screen: always on the first and last beat, about half of the rest, never 4 on in a row, never 3 off in a row. */
function presenterPlan(count) {
  const flags = [];
  for (let i = 0; i < count; i++) {
    let on;
    if (i === 0 || i === count - 1) on = true;
    else if (i === 1) on = false;
    else {
      const last = flags[i - 1];
      let same = 0; for (let j = i - 1; j >= 0 && flags[j] === last; j--) same++;
      if (last && same >= 3) on = false; else if (!last && same >= 2) on = true; else on = Math.random() < 0.5;
    }
    flags.push(on);
  }
  return flags;
}

/* ------------------------------------------------------------------ the story */
/** Returns { title, ..., parts:[{n, of, cliff, outroId, beats:[{text, art, alts, queries, role, present}]}] }. Throws only when no AI answers at all. */
async function makeStory() {
  const hist = loadHist();
  const used = hist.items.map((x) => x.subject || x.title);
  const subjects = await proposeSubjects(hist);
  if (!subjects.length) throw new Error('no AI provider returned story subjects');
  let chosen = null, facts = null;
  for (const s of U.shuffle(subjects)) {
    if (used.some((u) => tooSimilar(u, s.subject) || tooSimilar(u, s.wiki))) { U.log(`skip (told before): ${s.subject}`); continue; }
    facts = await wikiFacts(s.wiki);
    if (facts) { chosen = s; break; }
    U.log(`skip (no source article): ${s.subject}`);
  }
  if (!chosen) throw new Error('no fresh subject with a source article this time');
  chosen.kind = /^(history|myth|folk_tale|legend)$/.test(chosen.kind) ? chosen.kind : 'legend';

  const n = chaptersFor(facts.text.length);
  const partSizes = partsFor(n);
  const opening = rotate(OPENINGS, hist, 'opening'), ending = rotate(ENDINGS, hist, 'ending');
  U.log(`subject: ${chosen.subject} [${chosen.kind}, ${chosen.region || '?'}] source: Wikipedia "${facts.title}" (${facts.fullLength} chars, ${facts.text.length} used)`);
  U.log(`LENGTH PLAN: ${n} chapters -> ${partSizes.length === 1 ? 'one video' : 'TWO parts (' + partSizes.join(' + ') + ' chapters)'}, about ${Math.round(n * WORDS_PER_CHAPTER / 2.4 / 60 * 10) / 10} min of story; opening "${opening.id}", ending "${ending.id}"`);

  const plan = await planStory(chosen, facts, n, partSizes, opening, ending);
  if (!plan) throw new Error('the AI could not plan the story');
  while (plan.chapters.length > n) plan.chapters.pop();
  const N = plan.chapters.length;
  const sizes = partSizes.length > 1 ? (N >= 6 ? [Math.ceil(N / 2), Math.floor(N / 2)] : [N]) : [N];
  plan.climax = Math.min(N, Math.max(1, parseInt(plan.climax, 10) || N - 1));

  // write the chapters, two per call, in order (each call gets the last words of the previous one for continuity)
  const written = new Array(N).fill(null);
  const style = { ending, cliffAfter: sizes.length > 1 ? sizes[0] - 1 : null };
  const words = (g) => g.reduce((a, c) => a + c.beats.reduce((x, b) => x + wc(b.text), 0), 0);
  let tail = '';
  for (let i = 0; i < N; i += 2) {
    const idxs = [i, i + 1].filter((k) => k < N);
    let got = await writeChapters(chosen, facts, plan, idxs, tail, style, false);
    if (!got.length || words(got) < WORDS_PER_CHAPTER * idxs.length * 0.6) {
      U.log(`chapters ${idxs.map((k) => k + 1).join('+')} too short (${got.length ? words(got) : 0} words), one expansion retry`);
      const again = await writeChapters(chosen, facts, plan, idxs, tail, style, true);
      if (words(again) > words(got)) got = again;
    }
    if (!got.length) { U.log(`chapters ${idxs.map((k) => k + 1).join('+')} could not be written, skipped`); continue; }
    idxs.forEach((k, pos) => { const g = got.find((x) => x.n === k + 1) || got[pos]; if (g && !written.includes(g)) written[k] = g; });
    const last = written[idxs[idxs.length - 1]] || written[idxs[0]];
    if (last) tail = last.beats.map((b) => b.text).join(' ').split(/\s+/).slice(-30).join(' ');
  }
  const okChapters = written.filter(Boolean);
  const bodyWords = words(okChapters);
  if (okChapters.length < 2 || bodyWords < 160) throw new Error(`the story came out too thin (${okChapters.length} chapters, ${bodyWords} words)`);

  // hook: best of the candidates, must name the subject
  const sw0 = sig(chosen.subject + ' ' + (plan.title || ''));
  const cands = (plan.hooks || []).map((h) => cap(h, 110)).filter((h) => h.split(' ').length >= 4);
  cands.sort((a, b) => hookScore(b, sw0) - hookScore(a, sw0));
  U.log('hook candidates: ' + cands.map((h) => `[${hookScore(h, sw0).toFixed(1)}] ${h}`).join(' | '));
  let hook = cands[0] || cap(chosen.subject, 110);
  const hw = new Set(sig(hook));
  if (!sw0.some((x) => hw.has(x) || [...hw].some((y) => y.startsWith(x.slice(0, 5)) && x.length > 4))) { hook = cap(`${chosen.subject}: ${hook}`, 120); U.log('hook did not name the subject; subject added'); }

  const ctx = { region: chosen.region, place: plan.place, subject: chosen.subject };
  const mkBeat = (text, art, alts, role) => ({ text, art: clean(art) || chosen.subject, alts: alts || [], role, queries: artLadder(art || chosen.subject, alts, ctx, chosen.kind) });
  const parts = []; let cursor = 0;
  const q = cap(plan.question || 'What would you have done in their place?', 90);
  const outroFinal = rotate(OUTROS_FINAL, hist, 'outro');
  sizes.forEach((size, pi) => {
    const chs = written.slice(cursor, cursor + size).filter(Boolean); cursor += size;
    if (!chs.length) return;
    const beats = [];
    if (pi === 0) beats.push(mkBeat(hook, plan.art_hook || chs[0].beats[0].art, plan.alts_hook, 'hook'));
    else {
      const rc = U.pick(RECAPS)(cap(plan.recap || 'the story reached its turning point', 170).replace(/[.]$/, '') + '.');
      beats.push(mkBeat(rc, chs[0].beats[0].art || plan.art_hook, plan.alts_hook, 'recap'));
    }
    chs.forEach((c) => c.beats.forEach((b) => beats.push(mkBeat(cap(b.text, 230), b.art, b.alts, 'body'))));
    const cliff = pi < sizes.length - 1;
    const outroDef = cliff ? U.pick(OUTROS_CLIFF) : outroFinal;
    const outroText = outroDef.t.replace('{q}', q).replace(/\s+/g, ' ').trim();
    const lastB = beats[beats.length - 1];
    beats.push(mkBeat(outroText, lastB.art, lastB.alts, 'outro'));
    const flags = presenterPlan(beats.length);
    beats.forEach((b, i) => { b.present = flags[i]; });
    parts.push({ n: parts.length + 1, of: sizes.length, beats, cliff, outroId: outroDef.id });
  });
  parts.forEach((p) => { p.of = parts.length; if (parts.length === 1) p.cliff = false; });

  const tags = (Array.isArray(plan.tags) ? plan.tags : []).map((t) => String(t).toLowerCase().replace(/[^a-z]/g, '')).filter((t) => t.length > 2 && t.length < 20 && !/^(driftreel|history|historytok|fyp|viral)$/.test(t)).slice(0, 3);
  const story = {
    title: cap(plan.title || chosen.subject, 46), subject: chosen.subject, kind: chosen.kind, region: chosen.region || '', wiki: facts.title,
    era: cap(plan.era || '', 34), place: cap(plan.place || chosen.region || '', 34), hook, question: q, tags, caption: cap(plan.caption || hook, 140),
    opening: opening.id, ending: ending.id, outroId: outroFinal.id, chapters: okChapters.length, parts
  };
  U.log(`HOOK: ${hook}`);
  parts.forEach((p) => U.log(`part ${p.n}/${p.of}: ${p.beats.length} beats, ${p.beats.reduce((a, b) => a + wc(b.text), 0)} words, outro ${p.outroId}`));
  return story;
}

/* ------------------------------------------------------------------ post texts */
function texts(story, credits, part) {
  const label = { history: 'History', myth: 'Myth', folk_tale: 'Folk tale', legend: 'Legend' }[story.kind] || 'Story';
  const tags = ['#Driftreel', '#HistoryTok'].concat(story.tags.map((t) => '#' + t)).slice(0, 5);
  const where = [story.era, story.place].filter(Boolean).join(' · ');
  const note = story.kind === 'history' ? 'Retold from public sources for education and entertainment.' : `${label}: a story passed down through time, not verified fact. Retold from public sources.`;
  const multi = part && part.of > 1;
  const pTag = multi ? ` (Part ${part.n}/${part.of})` : '';
  const lead = multi && part.n > 1 ? `Part ${part.n}: ${story.title}` : story.hook;
  const more = multi && part.n === 1 ? `Part 2 is coming on this account today. Follow ${HANDLE} so you do not miss it.` : `Follow ${HANDLE} for more history, myths and legends.`;
  const tiktok = `${lead}\n\n${story.title}${pTag}${where ? ' · ' + where : ''}\n${story.caption}\n${more}\n\n${note} AI-assisted narration.\n\n${tags.join(' ')}`.slice(0, 2000);
  const ytDesc = `${lead}\n\n${story.title}${pTag}${where ? ' · ' + where : ''}\n${story.caption}\n\n${note}\nSource: Wikipedia, "${story.wiki}" (CC BY-SA), retold in our own words.\nNarration and editing are AI-assisted.\n${credits && credits.length ? '\nArtwork (public domain / CC0):\n' + credits.map((c) => '- ' + c).join('\n') + '\n' : ''}\n${more}\n\n${tags.join(' ')}`;
  const ytTitle = cap(multi ? `${story.title} (Part ${part.n})` : story.hook, 90).replace(/[.]$/, '');
  return { tiktok, ytDesc: ytDesc.slice(0, 4800), ytTitle: ytTitle.slice(0, 98), tags: tags.map((t) => t.slice(1)) };
}

module.exports = { makeStory, saveHist, texts, wikiFacts, tooSimilar, hookScore, artLadder, chaptersFor, partsFor, presenterPlan, HANDLE, OUTROS_FINAL, OUTROS_CLIFF };
