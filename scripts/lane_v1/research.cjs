'use strict';
/**
 * Weekly niche research -> data/lane_playbook.json (read by plan.cjs, no AI cost at video time).
 *   1. YouTube search: top finance Shorts of the last 7 days (falls back to 14, then 30).
 *   2. Stats in plain code. 3. Top comments. 4. ONE vision call on a thumbnail grid. 5. ONE text AI call for patterns.
 * Nothing but small thumbnails is downloaded and they are deleted afterwards. If a step fails the job still saves what it has;
 * if nothing useful was found the old playbook stays untouched.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const U = require('../stoic_v2/util.cjs');
const AI = require('../stoic_v2/ai.cjs');
const Pub = require('./publish.cjs');
const Vision = require('./vision.cjs');

const API = 'https://www.googleapis.com/youtube/v3';
const QUERIES = ['side hustle', 'make money online', 'passive income', 'is it legal side hustle', 'online scams to avoid', 'money tips', 'work from home jobs', 'earn money online'];
const WINDOWS = [7, 14, 30];
const WANT = 20;

const isoDur = (s) => { const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(s || ''); return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0; };
const median = (a) => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); const k = Math.floor(b.length / 2); return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };

async function ytGet(token, pathq) {
  const r = await fetch(`${API}/${pathq}`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 160)}`);
  return r.json();
}

async function findShorts(token) {
  const queries = U.shuffle(QUERIES).slice(0, 4);
  const byId = new Map();
  let used = 0;
  for (const days of WINDOWS) {
    const after = new Date(Date.now() - days * 86400000).toISOString();
    for (const q of queries) {
      try {
        const j = await ytGet(token, `search?part=snippet&type=video&videoDuration=short&order=viewCount&maxResults=25&relevanceLanguage=en&publishedAfter=${encodeURIComponent(after)}&q=${encodeURIComponent(q)}`);
        used += 100;
        (j.items || []).forEach((it) => { if (it.id && it.id.videoId && !byId.has(it.id.videoId)) byId.set(it.id.videoId, { id: it.id.videoId, q, days }); });
      } catch (e) { U.log(`search "${q}" (${days}d) failed: ${e.message}`); }
    }
    const ids = [...byId.keys()];
    const vids = [];
    for (let i = 0; i < ids.length; i += 50) {
      try {
        const j = await ytGet(token, `videos?part=snippet,statistics,contentDetails&id=${ids.slice(i, i + 50).join(',')}`);
        used += 1;
        (j.items || []).forEach((v) => {
          const sec = isoDur(v.contentDetails && v.contentDetails.duration);
          if (sec < 5 || sec > 65) return;
          const views = +(v.statistics && v.statistics.viewCount) || 0;
          const ageD = Math.max(0.5, (Date.now() - Date.parse(v.snippet.publishedAt)) / 86400000);
          vids.push({ id: v.id, title: v.snippet.title, channel: v.snippet.channelTitle, sec, views, likes: +(v.statistics.likeCount) || 0, comments: +(v.statistics.commentCount) || 0, perDay: Math.round(views / ageD), published: v.snippet.publishedAt });
        });
      } catch (e) { U.log('videos.list failed: ' + e.message); }
    }
    if (vids.length >= WANT || days === WINDOWS[WINDOWS.length - 1]) {
      vids.sort((a, b) => b.perDay - a.perDay);
      return { videos: vids.slice(0, WANT), windowDays: days, units: used };
    }
    U.log(`only ${vids.length} Shorts in ${days} days, widening the window`);
  }
  return { videos: [], windowDays: 0, units: used };
}

function statsOf(videos) {
  const titles = videos.map((v) => v.title);
  const words = {};
  titles.join(' ').toLowerCase().replace(/[^a-z0-9' ]/g, ' ').split(/\s+/).filter((w) => w.length > 3 && !/^(this|that|with|your|from|have|will|what|they|their|about|into|more|than|just|here)$/.test(w)).forEach((w) => { words[w] = (words[w] || 0) + 1; });
  return {
    count: videos.length,
    median_seconds: Math.round(median(videos.map((v) => v.sec))),
    median_views: Math.round(median(videos.map((v) => v.views))),
    median_title_words: Math.round(median(titles.map((t) => t.split(/\s+/).length))),
    pct_question_titles: Math.round(100 * titles.filter((t) => /\?/.test(t)).length / Math.max(1, titles.length)),
    pct_number_titles: Math.round(100 * titles.filter((t) => /\d/.test(t)).length / Math.max(1, titles.length)),
    top_words: Object.entries(words).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([w, n]) => `${w}(${n})`)
  };
}

async function topComments(token, videos) {
  const out = [];
  for (const v of videos.slice(0, 8)) {
    try {
      const j = await ytGet(token, `commentThreads?part=snippet&videoId=${v.id}&maxResults=5&order=relevance&textFormat=plainText`);
      (j.items || []).forEach((c) => out.push(String(c.snippet.topLevelComment.snippet.textDisplay).replace(/\s+/g, ' ').slice(0, 140)));
    } catch (_) { /* comments disabled or no permission */ }
  }
  return out.slice(0, 30);
}

async function thumbGrid(videos) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-'));
  try {
    const files = [];
    for (const v of videos.slice(0, 20)) {
      try {
        const r = await fetch(`https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`, { signal: AbortSignal.timeout(15000) });
        if (!r.ok) continue;
        const f = path.join(dir, `${files.length}.jpg`);
        fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
        files.push(f);
      } catch (_) { /* skip */ }
    }
    if (files.length < 4) return null;
    const out = path.join(dir, 'grid.jpg');
    const py = "import sys\nfrom PIL import Image\nfs=sys.argv[2:]\ncols=5\nrows=(len(fs)+cols-1)//cols\nim=Image.new('RGB',(cols*256,rows*192),(0,0,0))\nfor i,f in enumerate(fs):\n    t=Image.open(f).convert('RGB').resize((256,192))\n    im.paste(t,((i%cols)*256,(i//cols)*192))\nim.save(sys.argv[1],quality=80)\n";
    const r = cp.spawnSync('python3', ['-c', py, out, ...files], { encoding: 'utf8' });
    if (r.status !== 0 || !fs.existsSync(out)) throw new Error('grid failed ' + (r.stderr || '').slice(-120));
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true }); // downloaded thumbnails are deleted right away
  }
}

async function main() {
  const lines = [];
  const say = (s) => { U.log(s); lines.push(s); };
  const pbPath = path.join(U.DATA_DIR, 'lane_playbook.json');
  if (!Pub.haveCreds()) { say('No YouTube secrets: research skipped, playbook unchanged.'); return finish(lines); }
  const token = await Pub.getToken();
  const found = await findShorts(token);
  if (found.videos.length < 5) { say(`Only ${found.videos.length} usable Shorts found (quota used ~${found.units}). Playbook unchanged.`); return finish(lines); }
  say(`Found ${found.videos.length} Shorts in the last ${found.windowDays} days (API units used ~${found.units}).`);
  const stats = statsOf(found.videos);
  const comments = await topComments(token, found.videos);

  let vision = null;
  try {
    const grid = await thumbGrid(found.videos);
    if (grid) {
      const v = await Vision.describe(grid, 'This is a grid of thumbnails/first frames from the most-viewed finance and side-income YouTube Shorts this week. In under 120 words describe what they have in common: colours, big text style, faces or characters, props, layout. Then give 3 short tips for making ours stand out. Plain text.');
      if (v) { vision = { provider: v.provider, text: v.text.slice(0, 900) }; say(`Visual review done via ${v.provider}.`); }
      else say('Visual review skipped: every vision provider failed (playbook uses numbers and text only).');
    }
  } catch (e) { say('Visual review skipped: ' + e.message); }

  let insights = null;
  try {
    insights = await AI.llmJson(
      'You analyse YouTube Shorts in the finance / side-income niche for a channel owner. Be concrete and brief.',
      `Top Shorts this week (title | seconds | views per day):\n${found.videos.map((v) => `${v.title} | ${v.sec}s | ${v.perDay}`).join('\n')}\n\nStats: ${JSON.stringify(stats)}\nTop comments: ${comments.slice(0, 20).join(' || ') || '(none)'}\n${vision ? 'Thumbnail review: ' + vision.text : ''}\n\nReturn JSON only: {"hook_patterns": ["4 short patterns of how the best titles/hooks open, with a tiny example each"], "topics": ["6 specific topics getting views"], "comment_themes": ["3-4 things viewers ask or argue about"], "avoid": ["3 overused or risky things"], "length_advice": "one sentence", "style_notes": "one sentence on visual/caption style"}`,
      { maxTokens: 900, prefer: ['groq', 'gemini'] }
    );
  } catch (e) { say('Pattern analysis failed: ' + e.message); }
  if (!insights) { say('No AI could analyse the data right now. Playbook unchanged; try again later.'); return finish(lines); }

  const playbook = { updated: new Date().toISOString(), window_days: found.windowDays, stats, vision, insights, top: found.videos.slice(0, 10).map((v) => ({ title: v.title, sec: v.sec, perDay: v.perDay })) };
  U.writeJson(pbPath, playbook);
  say('Playbook saved: ' + JSON.stringify(insights).slice(0, 600));
  return finish(lines);
}

function finish(lines) {
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## Lane weekly research\n' + lines.map((l) => '- ' + l).join('\n') + '\n');
}

module.exports = { isoDur, statsOf, median };
if (require.main === module) main().catch((e) => { console.error('[research] FAILED:', e.message); process.exit(1); });
