'use strict';
/**
 * AI helpers: text (JSON) generation + image generation.
 * Text order : Cloudflare Workers AI -> Groq -> Gemini -> OpenRouter -> (null => caller uses templates)
 * Image order: Cloudflare Workers AI (FLUX / SDXL) -> Pollinations -> stock photo fetcher -> (throws => caller draws a gradient)
 * Every provider is optional: a missing key just skips that provider.
 */
const fs = require('fs');
const path = require('path');
const U = require('./util.cjs');

const T = (ms) => AbortSignal.timeout(ms);

/* ----------------------------- text providers ----------------------------- */

async function cfRun(model, body, timeoutMs) {
  const acc = process.env.CLOUDFLARE_ACCOUNT_ID;
  const tok = process.env.CLOUDFLARE_API_TOKEN;
  if (!acc || !tok) throw new Error('Cloudflare credentials not set');
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${acc}/ai/run/${model}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: T(timeoutMs || 90000)
  });
  if (!res.ok) throw new Error(`Cloudflare ${model} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const ct = res.headers.get('content-type') || '';
  if (ct.includes('application/json')) return res.json();
  return Buffer.from(await res.arrayBuffer());
}

async function cfText(system, user, maxTokens) {
  const models = [process.env.CF_TEXT_MODEL, '@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct'].filter(Boolean);
  let lastErr;
  for (const m of models) {
    try {
      const j = await cfRun(m, {
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        max_tokens: maxTokens || 1500,
        temperature: 0.9
      }, 90000);
      const r = j && j.result && (j.result.response !== undefined ? j.result.response : j.result);
      const text = typeof r === 'string' ? r : JSON.stringify(r);
      if (text && text.length > 2) return text;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Cloudflare text failed');
}

async function openaiCompat(url, key, model, system, user, maxTokens, headers) {
  const res = await fetch(url, {
    method: 'POST',
    headers: Object.assign({ Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, headers || {}),
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
      temperature: 0.9,
      max_tokens: maxTokens || 1500
    }),
    signal: T(90000)
  });
  if (!res.ok) throw new Error(`${url} HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  return j.choices[0].message.content;
}

async function groqText(system, user, maxTokens) {
  const key = process.env.GROQ_API_KEY;
  if (!key) throw new Error('no GROQ_API_KEY');
  let model = process.env.GROQ_MODEL;
  if (!model) {
    const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: `Bearer ${key}` }, signal: T(20000) });
    const ids = ((await r.json()).data || []).map((m) => m.id).filter((id) => !/whisper|guard|tts|embed|orpheus/i.test(id));
    const prefs = [/llama-3\.3-70b/i, /llama.*70b/i, /gpt-oss-120b/i, /llama.*(8b|instant)/i];
    for (const p of prefs) {
      const hit = ids.find((id) => p.test(id));
      if (hit) { model = hit; break; }
    }
    model = model || ids[0];
  }
  return openaiCompat('https://api.groq.com/openai/v1/chat/completions', key, model, system, user, maxTokens);
}

async function geminiText(system, user, maxTokens, wantJson) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('no GEMINI_API_KEY');
  let model = process.env.GEMINI_MODEL;
  if (!model) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`, { signal: T(20000) });
    const names = ((await r.json()).models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => m.name.replace(/^models\//, ''))
      .filter((n) => /gemini-.*flash/i.test(n) && !/lite|preview|exp|thinking|image|tts|live|audio/i.test(n))
      .sort()
      .reverse();
    model = names[0] || 'gemini-2.0-flash';
  }
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: `${system}\n\n${user}` }] }],
      generationConfig: Object.assign({ temperature: 0.9, maxOutputTokens: maxTokens || 1500 }, wantJson ? { responseMimeType: 'application/json' } : {})
    }),
    signal: T(90000)
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  return j.candidates[0].content.parts.map((p) => p.text || '').join('');
}

async function openrouterText(system, user, maxTokens) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('no OPENROUTER_API_KEY');
  const model = process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free';
  return openaiCompat('https://openrouter.ai/api/v1/chat/completions', key, model, system, user, maxTokens, { 'X-Title': 'Deadset' });
}

/** Returns raw text from the first provider that works, or null. opts.prefer = ['gemini','groq'] tries those first. */
async function llmText(system, user, opts) {
  if (U.offline()) return null;
  opts = opts || {};
  const providers = [
    ['cloudflare', () => cfText(system, user, opts.maxTokens)],
    ['groq', () => groqText(system, user, opts.maxTokens)],
    ['gemini', () => geminiText(system, user, opts.maxTokens, opts.json)],
    ['openrouter', () => openrouterText(system, user, opts.maxTokens)]
  ];
  const pref = (opts.prefer || (process.env.LLM_PREFER ? process.env.LLM_PREFER.split(',') : [])).map((x) => String(x).trim());
  if (pref.length) providers.sort((x, y) => { const i = pref.indexOf(x[0]); const j = pref.indexOf(y[0]); return (i < 0 ? 99 : i) - (j < 0 ? 99 : j); });
  for (const [name, fn] of providers) {
    try {
      const out = await fn();
      if (out && String(out).trim().length > 1) {
        U.log(`llm ok via ${name}`);
        return String(out).trim();
      }
    } catch (e) {
      U.log(`llm ${name} skipped: ${String(e.message).slice(0, 140)}`);
    }
  }
  return null;
}

function extractJson(text) {
  if (!text) return null;
  let t = String(text).replace(/```json|```/gi, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  t = t.slice(a, b + 1);
  try {
    return JSON.parse(t);
  } catch (_) {
    try {
      return JSON.parse(t.replace(/,\s*([}\]])/g, '$1'));
    } catch (_e) {
      return null;
    }
  }
}

/** Ask for JSON; tries every provider until one returns parseable JSON. */
async function llmJson(system, user, opts) {
  if (U.offline()) return null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await llmText(system, user + (attempt ? '\n\nReturn ONLY valid JSON, nothing else.' : ''), Object.assign({ json: true }, opts));
    const obj = extractJson(text);
    if (obj) return obj;
  }
  return null;
}

/* ----------------------------- image providers ----------------------------- */

const STYLE_SUFFIX =
  ', cinematic photograph, soft directional light, well exposed, clear bright subject, rich contrast, shallow depth of field, fine film grain, high detail, no text, no letters, no words, no watermark, no logo';

async function cfImage(prompt, out, w, h) {
  const models = [process.env.CF_IMAGE_MODEL, '@cf/black-forest-labs/flux-1-schnell', '@cf/bytedance/stable-diffusion-xl-lightning', '@cf/stabilityai/stable-diffusion-xl-base-1.0'].filter(Boolean);
  let lastErr;
  for (const m of models) {
    try {
      const body = /flux/i.test(m) ? { prompt, steps: 6 } : { prompt, width: w, height: h };
      const j = await cfRun(m, body, 120000);
      let buf;
      if (Buffer.isBuffer(j)) buf = j;
      else if (j && j.result && j.result.image) buf = Buffer.from(j.result.image, 'base64');
      if (buf && buf.length > 15000) {
        fs.writeFileSync(out, buf);
        return { source: `cloudflare:${m}` };
      }
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Cloudflare image failed');
}

async function pollinationsImage(prompt, out, w, h) {
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${w}&height=${h}&model=flux&nologo=true&seed=${Math.floor(Math.random() * 1e8)}`;
  const res = await fetch(url, { signal: T(120000) });
  if (!res.ok) throw new Error(`Pollinations HTTP ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 15000) throw new Error('Pollinations returned a tiny file');
  fs.writeFileSync(out, buf);
  return { source: 'pollinations' };
}

async function stockImage(query, out) {
  const fetcher = require('../universal_media_fetcher.cjs');
  const r = await fetcher.searchAndFetchImage(query, {});
  if (r && r.localPath && fs.existsSync(r.localPath)) {
    fs.copyFileSync(r.localPath, out);
    return { source: `stock:${r.source || 'unknown'}` };
  }
  throw new Error('stock fetch returned nothing');
}

/**
 * Make one image. orientation: 'portrait' (1080x1920 videos) | 'landscape' (1920x1080).
 * Returns { path, source }. Throws if every provider fails (caller then draws a gradient).
 */
async function generateImage(prompt, out, orientation, stockQuery) {
  if (U.offline()) throw new Error('offline mode');
  const portrait = orientation !== 'landscape';
  const w = portrait ? 768 : 1344;
  const h = portrait ? 1344 : 768;
  const full = prompt.replace(/[.\s]+$/, '') + STYLE_SUFFIX + (portrait ? ', vertical composition' : ', wide cinematic composition');
  const chain = [
    () => cfImage(full, out, w, h),
    () => pollinationsImage(full, out, portrait ? 1080 : 1920, portrait ? 1920 : 1080),
    () => stockImage(stockQuery || 'stoic statue dramatic', out)
  ];
  let lastErr;
  for (const step of chain) {
    try {
      const r = await step();
      if (U.fileOk(out, 15000)) return { path: out, source: r.source };
    } catch (e) {
      lastErr = e;
      U.log('image provider skipped: ' + String(e.message).slice(0, 140));
    }
  }
  throw lastErr || new Error('all image providers failed');
}

/** Textured two-colour gradient used only if every image provider failed. */
function gradientImage(out, orientation, seed) {
  const portrait = orientation !== 'landscape';
  const w = portrait ? 1080 : 1920;
  const h = portrait ? 1920 : 1080;
  const pairs = [['0x1b2a41', '0x6b4226'], ['0x23304a', '0x0d1117'], ['0x2a1f2d', '0x7a5230'], ['0x12303a', '0x1d1d1d'], ['0x3a2a1e', '0x0f1620']];
  const c = pairs[Math.abs(seed || 0) % pairs.length];
  U.ffmpeg(['-f', 'lavfi', '-i', `gradients=s=${w}x${h}:c0=${c[0]}:c1=${c[1]}:x0=0:y0=0:x1=${w}:y1=${h}:d=1`, '-vf', 'noise=alls=14:allf=t+u,vignette=PI/3.5', '-frames:v', '1', out]);
  return { path: out, source: 'gradient' };
}

module.exports = { llmText, llmJson, extractJson, generateImage, gradientImage };
