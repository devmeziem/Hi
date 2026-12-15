'use strict';
/**
 * Driftreel story engine: nothing is seeded and no story list exists.
 *   1. One AI call proposes fresh subjects (pre-modern history, myths, folk tales, legends from many cultures), avoiding recent titles and regions.
 *   2. The first unused subject that has a real Wikipedia article becomes the story; the article text is the grounding (facts).
 *   3. One AI call retells it in its own spoken words: a hook, 5 short scenes with a museum search term each, a caption and niche tags.
 * The story is a RETELLING (our own wording), with a disclaimer in the description. Legends are labelled as legends.
 * Trims instead of rejecting, so a run never dies on a style rule. History is kept in data/driftreel_history.json (committed by the workflow).
 */
const path = require('path');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');

const HIST = path.join(U.DATA_DIR, 'driftreel_history.json');
const UA = { 'User-Agent': 'DriftreelBot/1.0 (https://github.com/devmeziem)', Accept: 'application/json' };

function loadHist() { const h = U.readJson(HIST, { items: [] }); return Array.isArray(h.items) ? h : { items: [] }; }
function saveHist(story) {
  const h = loadHist();
  h.items.push({ title: story.title, subject: story.subject, region: story.region, kind: story.kind, wiki: story.wiki, at: new Date().toISOString().slice(0, 10) });
  h.items = h.items.slice(-250);
  U.writeJson(HIST, h);
}
async function getJson(url) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

/** Wikipedia article text for grounding. Returns { title, text } or null. */
async function wikiFacts(name) {
  try {
    const s = await getJson('https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=' + encodeURIComponent(name));
    const title = s.query && s.query.search && s.query.search[0] && s.query.search[0].title;
    if (!title) return null;
    const j = await getJson('https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=2600&redirects=1&format=json&titles=' + encodeURIComponent(title));
    const pg = j.query && Object.values(j.query.pages || {})[0];
    const text = pg && String(pg.extract || '').replace(/\n{2,}/g, '\n').replace(/==+[^=]+==+/g, ' ').replace(/\s+/g, ' ').trim();
    return text && text.length > 250 ? { title: pg.title, text: text.slice(0, 2400) } : null;
  } catch (_) { return null; }
}

const STOP = new Set('the a an of and or to in on at for with from by is are was were story tale legend myth history ancient the'.split(' '));
const sig = (s) => U.norm(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w));
function tooSimilar(a, b) { const x = sig(a), y = new Set(sig(b)); if (!x.length || !y.size) return false; const hit = x.filter((w) => y.has(w)).length; return hit / Math.min(x.length, y.size) >= 0.6; }

async function proposeSubjects(hist) {
  const recent = hist.items.slice(-40);
  const recentTitles = recent.map((x) => x.subject || x.title).filter(Boolean);
  const recentRegions = [...new Set(recent.slice(-6).map((x) => x.region).filter(Boolean))];
  const sys = 'You pick story subjects for a short-video channel about ancient and medieval history, myths, folk tales and legends from every part of the world. Return JSON only.';
  const user = `Propose 8 different subjects, each a SPECIFIC story (an event, a person's lesser-known moment, a myth episode, a folk tale or a legend), set before 1500 CE.
Spread them across different cultures and continents (Africa, the Middle East, South Asia, East Asia, Europe, the Americas, Oceania). Prefer stories with a twist, a mystery, a betrayal or a strange object, that a stranger would stop scrolling for.
Do NOT repeat or paraphrase these recent subjects:
${recentTitles.join(' | ') || '(none yet)'}
${recentRegions.length ? 'Avoid these regions this time: ' + recentRegions.join(', ') : ''}
For each give "wiki": the exact title of an English Wikipedia article that covers it.
JSON: {"subjects":[{"subject":"short name of the story","wiki":"Wikipedia article title","region":"e.g. West Africa","kind":"history|myth|folk_tale|legend"}]}`;
  const j = await AI.llmJson(sys, user, { maxTokens: 900 });
  return (j && Array.isArray(j.subjects) ? j.subjects : []).filter((x) => x && x.subject && x.wiki);
}

const KIND_LABEL = { history: 'a true historical episode', myth: 'a myth', folk_tale: 'a folk tale', legend: 'a legend' };

async function writeStory(subject, facts) {
  const sys = 'You are the narrator-writer of Driftreel, a short vertical-video channel. You retell ancient history, myths and folk tales in vivid spoken English. Return JSON only.';
  const user = `Retell this as a 40 to 50 second spoken story (${KIND_LABEL[subject.kind] || 'a story'}).
SUBJECT: ${subject.subject}
SOURCE TEXT (use it as your facts; retell in your OWN words, never copy sentences):
${facts.text}

Rules:
- "hooks": 4 different candidate opening lines, each 7-12 words, the first line spoken. Each must name the person, place or object of THIS story AND open a curiosity gap using a different trick: (1) a startling specific fact, (2) a question the viewer needs answered, (3) a contradiction ("the king who ... yet ..."), (4) a countdown or warning. Never generic ("You won't believe", "Did you know", "Legal or illegal"). Plain words a 12 year old understands.
- exactly 5 "scenes" after the hook, each "text" 14-24 spoken words, short punchy sentences, a clear arc: setup, turn, twist, outcome, last line that leaves the viewer a question to answer in the comments.
- Only state dates, numbers, names and quotes that appear in the source text. If it is a myth, folk tale or legend, say so naturally once ("the legend says", "the story goes"). Do not present legends as proven fact.
- No emojis, no hashtags, no stage directions, no "in this video".
- Every scene and the hook gets "art": 2 to 4 words to search a museum collection for a matching public-domain artwork, written the way museums catalogue things: culture + object type (+ one subject word): "Egyptian tomb painting", "Greek vase warrior", "medieval manuscript king", "Benin bronze plaque". Avoid names of obscure people and modern words.
- Every scene and the hook ALSO gets "alts": 3 fallback searches that get broader each time (second: culture + object type; third: culture + generic art such as "ancient Egyptian relief"; fourth: just the era or the material, e.g. "papyrus", "marble statue").
- "era": like "c. 1323 BCE" or "9th century CE"; "place": short place name.
- "caption": one tempting sentence for the post (max 140 chars), no hashtags.
- "tags": 3 niche hashtag words without # (e.g. "pharaohs", "greekmyth", "folklore"), lowercase letters only.
JSON: {"title":"max 46 chars","hooks":["...","...","...","..."],"art_hook":"...","alts_hook":["...","...","..."],"era":"...","place":"...","scenes":[{"text":"...","art":"...","alts":["...","...","..."]}],"caption":"...","tags":["..."]}`;
  for (let a = 0; a < 2; a++) {
    const j = await AI.llmJson(sys, user, { maxTokens: 1400 });
    if (j && (j.hook || (Array.isArray(j.hooks) && j.hooks.length)) && Array.isArray(j.scenes) && j.scenes.filter((s) => s && s.text).length >= 4) return j;
  }
  return null;
}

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
  if (/^(in|during|long ago|once upon)\b/i.test(h)) sc -= 2; // starts like a history lesson, not a hook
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

function clean(s) { return String(s || '').replace(/<think>[\s\S]*?<\/think>/gi, ' ').replace(/[#*_`]/g, '').replace(/\s+/g, ' ').trim(); }
function cap(s, n) { s = clean(s); if (s.length <= n) return s; const c = s.slice(0, n); return c.slice(0, Math.max(c.lastIndexOf(' '), n - 12)).replace(/[,;:\- ]+$/, ''); }

/** Returns the finished story object. Throws only when no AI provider answers at all. */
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
  U.log(`subject: ${chosen.subject} [${chosen.kind}, ${chosen.region || '?'}] source: Wikipedia "${facts.title}"`);
  const w = await writeStory(chosen, facts);
  if (!w) throw new Error('the AI could not write the story');

  const sw0 = sig(chosen.subject + ' ' + (w.title || ''));
  const cands = [].concat(Array.isArray(w.hooks) ? w.hooks : [], w.hook ? [w.hook] : []).map((h) => cap(h, 110)).filter((h) => h.split(' ').length >= 4);
  cands.sort((a, b) => hookScore(b, sw0) - hookScore(a, sw0));
  U.log('hook candidates: ' + cands.map((h) => `[${hookScore(h, sw0).toFixed(1)}] ${h}`).join(' | '));
  let hook = cands[0] || cap(chosen.subject, 110);
  // the hook must be about THIS story: when it names nothing from the subject, put the subject in front (no AI call)
  const hw = new Set(sig(hook)), sw = sig(chosen.subject + ' ' + w.title);
  if (!sw.some((x) => hw.has(x) || [...hw].some((y) => y.startsWith(x.slice(0, 5)) && x.length > 4))) { hook = cap(`${chosen.subject}: ${hook}`, 120); U.log('hook did not name the subject; subject added'); }
  const scenes = [{ text: hook, art: clean(w.art_hook) || clean(w.scenes[0] && w.scenes[0].art) || chosen.subject, alts: w.alts_hook || (w.scenes[0] && w.scenes[0].alts) || [] }]
    .concat(w.scenes.filter((s) => s && clean(s.text).length > 8).slice(0, 5).map((s) => ({ text: cap(s.text, 190), art: clean(s.art) || chosen.subject, alts: Array.isArray(s.alts) ? s.alts : [] })));
  scenes.forEach((sc) => { sc.queries = artLadder(sc.art, sc.alts, { region: chosen.region, place: w.place, subject: chosen.subject }, chosen.kind); });
  const tags = (Array.isArray(w.tags) ? w.tags : []).map((t) => String(t).toLowerCase().replace(/[^a-z]/g, '')).filter((t) => t.length > 2 && t.length < 20 && !/^(driftreel|history|historytok|fyp|viral)$/.test(t)).slice(0, 3);
  const story = {
    title: cap(w.title || chosen.subject, 46), subject: chosen.subject, kind: chosen.kind, region: chosen.region || '', wiki: facts.title,
    era: cap(w.era || '', 34), place: cap(w.place || chosen.region || '', 34), hook, scenes, tags,
    caption: cap(w.caption || hook, 140)
  };
  story.narration = scenes.map((s) => s.text).join(' ');
  U.log(`HOOK: ${hook}`);
  U.log(`story: "${story.title}" ${story.narration.split(/\s+/).length} words, ${scenes.length} scenes`);
  return story;
}

/** Post texts. TikTok: hook first, 5 tags. YouTube: longer with credits. */
function texts(story, credits) {
  const label = { history: 'History', myth: 'Myth', folk_tale: 'Folk tale', legend: 'Legend' }[story.kind] || 'Story';
  const tags = ['#Driftreel', '#HistoryTok'].concat(story.tags.map((t) => '#' + t)).slice(0, 5);
  const where = [story.era, story.place].filter(Boolean).join(' · ');
  const note = story.kind === 'history' ? 'Retold from public sources for education and entertainment.' : `${label}: a story passed down through time, not verified fact. Retold from public sources.`;
  const tiktok = `${story.hook}\n\n${story.title}${where ? ' · ' + where : ''}\n${story.caption}\n\n${note} AI-assisted narration.\n\n${tags.join(' ')}`.slice(0, 2000);
  const ytDesc = `${story.hook}\n\n${story.title}${where ? ' · ' + where : ''}\n${story.caption}\n\n${note}\nSource: Wikipedia, "${story.wiki}" (CC BY-SA), retold in our own words.\nNarration and editing are AI-assisted.\n${credits && credits.length ? '\nArtwork (public domain / CC0):\n' + credits.map((c) => '- ' + c).join('\n') + '\n' : ''}\nFollow Driftreel for a new story every day.\n\n${tags.join(' ')} #Shorts`;
  const ytTitle = cap(`${story.hook}`, 70).replace(/[.]$/, '') + ' #Shorts';
  return { tiktok, ytDesc: ytDesc.slice(0, 4800), ytTitle: ytTitle.slice(0, 98), tags: tags.map((t) => t.slice(1)) };
}

module.exports = { makeStory, saveHist, texts, wikiFacts, tooSimilar, hookScore, artLadder };
