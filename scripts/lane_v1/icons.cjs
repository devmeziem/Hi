'use strict';
/**
 * Free SVG icons for scenes. Searches the Iconify API (Lucide / Tabler stroke icons, free licences), saves the .svg and returns its path;
 * svgicon.py draws it (no extra installs). If the API is unreachable, falls back to a built-in icon ('builtin:name'). Never throws.
 */
const fs = require('fs');
const path = require('path');
const U = require('../stoic_v2/util.cjs');

const MAP = [
  [/scam|fraud|warn|danger|risk|fake|trap|illegal|crime|arrest|jail/i, ['alert', 'lock']],
  [/legal|safe|allowed|protect|secure|rules|law/i, ['shield', 'check']],
  [/job|work|freelanc|client|hire|remote|office|career/i, ['briefcase', 'laptop']],
  [/online|laptop|computer|website|app|digital|ai|software|code|data/i, ['laptop']],
  [/money|cash|earn|income|pay|profit|dollar|price|cost|fee/i, ['banknote', 'coin', 'wallet']],
  [/invest|stock|crypto|grow|trade|return|dividend|trend/i, ['trend', 'coin']],
  [/people|recruit|team|friends|victim|customer|buyer|seller|network/i, ['users']],
  [/bank|account|card|wallet|save/i, ['wallet', 'lock']]
];

function builtinFor(text) {
  for (const [re, names] of MAP) if (re.test(text)) return 'builtin:' + U.pick(names);
  return 'builtin:' + U.pick(['coin', 'banknote', 'briefcase', 'trend']);
}

async function get(url, ms) {
  const r = await fetch(url, { signal: AbortSignal.timeout(ms || 12000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r;
}

/** keywords: plain text describing the scene. Returns an .svg path, or 'builtin:name'. */
async function iconFor(keywords, outPath) {
  const text = String(keywords || '');
  if (U.offline() || process.env.LANE_ICONS === '0') return process.env.LANE_ICONS === '0' ? '' : builtinFor(text);
  try {
    const words = text.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 3);
    for (const q of U.shuffle(words).slice(0, 3).concat(words.slice(0, 1))) {
      const r = await (await get('https://api.iconify.design/search?limit=12&prefixes=lucide,tabler&query=' + encodeURIComponent(q))).json();
      const icons = (r.icons || []).filter((x) => !/-(filled|off|x)$/.test(x));
      if (!icons.length) continue;
      const [prefix, name] = U.pick(icons.slice(0, 6)).split(':');
      const svg = await (await get(`https://api.iconify.design/${prefix}/${name}.svg`)).text();
      if (!svg.includes('<svg')) continue;
      fs.writeFileSync(outPath, svg);
      return outPath;
    }
  } catch (e) { U.log('icon search skipped: ' + e.message); }
  return builtinFor(text);
}

module.exports = { iconFor, builtinFor };
