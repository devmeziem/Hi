'use strict';
/**
 * Live research used when writing titles / descriptions / hashtags. Everything is best-effort:
 * any failure just returns less data and the metadata writer carries on.
 *  - suggestions(): YouTube search autocomplete for Stoic seed phrases (what people actually type)
 *  - channelStats(): our own channel's public RSS feed (titles, views, hashtags) -> what is working
 */
const path = require('path');
const U = require('./util.cjs');

const UA = 'Mozilla/5.0 (compatible; DeadsetStoicBot/2.0)';
const CACHE = path.join(U.DATA_DIR, 'stoic_research_cache.json');
const T = (ms) => AbortSignal.timeout(ms);

async function getText(url) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, signal: T(20000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}

const SEEDS = ['stoic', 'stoicism', 'marcus aurelius', 'seneca', 'epictetus', 'stoic quotes', 'memento mori', 'amor fati', 'stoic mindset'];

/** YouTube autocomplete suggestions: [phrase,...] (deduped, most "searched-like" first). */
async function suggestions(extraSeeds) {
  if (U.offline()) return [];
  const seeds = U.shuffle(SEEDS).slice(0, 4).concat((extraSeeds || []).slice(0, 2));
  const out = [];
  for (const s of seeds) {
    try {
      const txt = await getText(`https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=en&q=${encodeURIComponent(s)}`);
      const j = JSON.parse(txt);
      (j[1] || []).forEach((x) => {
        const p = String(x).toLowerCase().trim();
        if (p.length >= 6 && p.length <= 60 && !out.includes(p) && p !== s) out.push(p);
      });
    } catch (_) {}
  }
  return out.slice(0, 24);
}

async function channelId() {
  if (process.env.YT_CHANNEL_ID) return process.env.YT_CHANNEL_ID;
  const c = U.readJson(CACHE, {});
  if (c.channelId) return c.channelId;
  const handle = String(process.env.EXPECTED_YT_HANDLE || '@mindwakers').replace(/^@?/, '@');
  const html = await getText(`https://www.youtube.com/${handle}`);
  const m = html.match(/"(?:externalId|channelId)":"(UC[\w-]{22})"/) || html.match(/channel_id=(UC[\w-]{22})/);
  if (!m) throw new Error('channel id not found');
  U.writeJson(CACHE, Object.assign(c, { channelId: m[1] }));
  return m[1];
}

const dec = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');

/**
 * Our latest videos (feed holds the newest ~15) with views.
 * Returns { videos:[{title,views,tags[]}], top:[...], bottom:[...], tagScore:{#tag: avgViews} } or null.
 */
async function channelStats() {
  if (U.offline()) return null;
  try {
    const id = await channelId();
    const xml = await getText(`https://www.youtube.com/feeds/videos.xml?channel_id=${id}`);
    const videos = [];
    (xml.match(/<entry>[\s\S]*?<\/entry>/g) || []).forEach((e) => {
      const title = dec((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1]);
      const views = parseInt((e.match(/<media:statistics views="(\d+)"/) || [])[1], 10);
      const desc = dec((e.match(/<media:description>([\s\S]*?)<\/media:description>/) || [])[1]);
      if (!title || !Number.isFinite(views)) return;
      videos.push({ title, views, tags: (desc.match(/#[A-Za-z][A-Za-z0-9_]{2,30}/g) || []).map((t) => t.toLowerCase()) });
    });
    if (videos.length < 3) return null;
    const sorted = videos.slice().sort((a, b) => b.views - a.views);
    const tagViews = {};
    videos.forEach((v) => new Set(v.tags).forEach((t) => (tagViews[t] = (tagViews[t] || []).concat(v.views))));
    const tagScore = {};
    Object.keys(tagViews).forEach((t) => {
      if (tagViews[t].length >= 2) tagScore[t] = Math.round(tagViews[t].reduce((a, b) => a + b, 0) / tagViews[t].length);
    });
    const stats = { videos, top: sorted.slice(0, 4), bottom: sorted.slice(-3), tagScore };
    U.writeJson(CACHE, Object.assign(U.readJson(CACHE, {}), { channelId: id, lastStats: { at: new Date().toISOString(), top: stats.top.map((v) => [v.title, v.views]) } }));
    return stats;
  } catch (e) {
    U.log('channel stats skipped: ' + String(e.message).slice(0, 100));
    return null;
  }
}

/** One call for the metadata writer. */
async function research(extraSeeds) {
  const [sug, stats] = await Promise.all([suggestions(extraSeeds), channelStats()]);
  return { suggestions: sug, stats };
}

module.exports = { research, suggestions, channelStats };
