'use strict';
/**
 * Image review with fallbacks. Order: Cloudflare Workers AI vision -> Groq vision -> Gemini.
 * Returns { text, provider } or null when every provider fails (callers then carry on without the visual review).
 */
const U = require('../stoic_v2/util.cjs');

const T = (ms) => AbortSignal.timeout(ms);

async function cloudflare(b64, prompt) {
  const acc = process.env.CLOUDFLARE_ACCOUNT_ID, tok = process.env.CLOUDFLARE_API_TOKEN;
  if (!acc || !tok) throw new Error('no Cloudflare credentials');
  const model = process.env.CF_VISION_MODEL || '@cf/meta/llama-3.2-11b-vision-instruct';
  const url = `https://api.cloudflare.com/client/v4/accounts/${acc}/ai/run/${model}`;
  const call = async (body) => {
    const r = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: T(90000) });
    const t = await r.text();
    if (!r.ok) throw new Error(`HTTP ${r.status} ${t.slice(0, 200)}`);
    return JSON.parse(t);
  };
  const ask = () => call({ messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } }] }], max_tokens: 700 });
  let j;
  try { j = await ask(); } catch (e) {
    if (/agree|license|5016/i.test(e.message)) { await call({ prompt: 'agree' }).catch(() => {}); j = await ask(); } else throw e;
  }
  const r = j.result && (j.result.response !== undefined ? j.result.response : j.result);
  const text = typeof r === 'string' ? r : JSON.stringify(r);
  if (!text || text.length < 5) throw new Error('empty answer');
  return text;
}

async function groq(b64, prompt) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('no GROQ_API_KEY');
  const model = process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct';
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, max_tokens: 700, temperature: 0.3, messages: [{ role: 'user', content: [{ type: 'text', text: prompt }, { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } }] }] }), signal: T(90000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return j.choices[0].message.content;
}

async function gemini(b64, prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('no GEMINI_API_KEY');
  const model = process.env.GEMINI_VISION_MODEL || 'gemini-2.0-flash';
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/jpeg', data: b64 } }] }], generationConfig: { temperature: 0.3, maxOutputTokens: 700 } }), signal: T(90000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  return j.candidates[0].content.parts.map((p) => p.text || '').join('');
}

async function describe(jpgBuffer, prompt) {
  if (U.offline()) return null;
  const b64 = Buffer.from(jpgBuffer).toString('base64');
  for (const [name, fn] of [['cloudflare', cloudflare], ['groq', groq], ['gemini', gemini]]) {
    try {
      const text = await fn(b64, prompt);
      if (text && text.trim()) { U.log(`vision ok via ${name}`); return { text: text.trim(), provider: name }; }
    } catch (e) { U.log(`vision ${name} skipped: ${String(e.message).slice(0, 160)}`); }
  }
  return null;
}

module.exports = { describe };
