#!/usr/bin/env node
// Driftreel copy of the known-good Buffer TikTok publisher (pinned a00c9e8) with the runtime patches built in: AI label on, no allow* flags.
// Used by driftreel_post.cjs only. The teen/cinema workflows keep their own bootstrap file.

/**
 * ==============================================================================
 * Buffer TikTok Publisher for Movie Brand & Teen Motivation Channels
 * ==============================================================================
 * Connects to the second Buffer account (or secondary Buffer workspace) using
 * BUFFER_API_KEY_2 (or BUFFER_API_KEY as fallback) to publish:
 *  - Channel A: Movie Brand Episodic Video Reel -> TikTok Account 1
 *  - Channel B: Teen & Youth Motivation Reel    -> TikTok Account 2
 *
 * TikTok-First Philosophy:
 *  - Publishes directly to TikTok via Buffer GraphQL API (createPost mutation)
 *  - Fallbacks cleanly to Buffer REST API if token permissions dictate
 *  - Media relay via GitHub Release Asset CDN / Temporary HTTP 206 Direct Host
 * ==============================================================================
 */

const fs = require('fs');
const path = require('path');
const { getVerifiedChannelHandle, verifyChannelOrSkip, cleanDescription } = require('../channel_verifier.cjs');

const BUFFER_API_URL = 'https://api.buffer.com';

// Dedicated second Buffer token ONLY (Buffer API 2)
// MANDATE: NEVER fall back to BUFFER_API_KEY (Buffer API 1 is omnichannel FB/IG only, NEVER for TikTok)
const RAW_BUFFER_API_KEY_2 = String(
  process.env.BUFFER_API_KEY_2 ||
  process.env.BUFFER_TOKEN_2 ||
  ''
).trim();

function sanitizeToken(raw) {
  if (!raw) return '';
  let token = String(raw).trim();
  token = token.replace(/^["']|["']$/g, '').trim();
  token = token.replace(/^Bearer\s+/i, '').trim();
  return token;
}

const BUFFER_API_KEY = sanitizeToken(RAW_BUFFER_API_KEY_2);

// Target TikTok channel IDs (Dynamically resolved from Buffer or GitHub Secrets / .env with dedicated fallback)
const HARDCODED_TEEN_TIKTOK_CHANNEL_ID = '6ab05677ea19ca0bde9c3ffb';
const HARDCODED_MOVIE_TIKTOK_CHANNEL_ID = '';

const BUFFER_TIKTOK_MOVIE_CHANNEL_ID = String(
  process.env.BUFFER_TIKTOK_MOVIE_CHANNEL_ID ||
  process.env.BUFFER_TIKTOK_DRIFTREEL_CHANNEL_ID ||
  process.env.BUFFER_TIKTOK_BRAND_CHANNEL_ID ||
  process.env.BUFFER_TIKTOK_CHANNEL_ID_MOVIE ||
  process.env.BUFFER_TIKTOK_CINEMA_CHANNEL_ID ||
  process.env.BUFFER_TIKTOK_DRIFTREEL ||
  HARDCODED_MOVIE_TIKTOK_CHANNEL_ID
).trim();

// The episodic movies channel is the EXACT same channel used for the TikTok documentary niche
const BUFFER_TIKTOK_DRIFTREEL_CHANNEL_ID = BUFFER_TIKTOK_MOVIE_CHANNEL_ID;

const BUFFER_TIKTOK_TEEN_CHANNEL_ID = String(
  process.env.BUFFER_TIKTOK_TEEN_CHANNEL_ID ||
  process.env.BUFFER_TIKTOK_TEEN_CHANNEL ||
  process.env.BUFFER_TIKTOK_MOTIVATION_CHANNEL_ID ||
  process.env.BUFFER_TIKTOK_CHANNEL_ID_TEEN ||
  HARDCODED_TEEN_TIKTOK_CHANNEL_ID
).trim();

const CLOUDINARY_CLOUD_NAME = String(process.env.CLOUDINARY_CLOUD_NAME || '').trim();
const CLOUDINARY_UPLOAD_PRESET = String(process.env.CLOUDINARY_UPLOAD_PRESET || '').trim();

const IS_DRY_RUN = process.argv.includes('--dry-run') || process.env.DRY_RUN === 'true';
const SHARE_NOW = process.env.BUFFER_SHARE_NOW !== 'false';

const colors = {
  reset: '\x1b[0m',
  bright: '\x1b[1m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m'
};

function cleanChannelId(id) {
  if (!id) return '';
  return String(id).trim().replace(/^["']|["']$/g, '').trim();
}

function isBufferHexId(id) {
  if (!id) return false;
  return /^[0-9a-fA-F]{24}$/.test(cleanChannelId(id));
}

function isValidChannelId(id) {
  const clean = cleanChannelId(id);
  return clean.length >= 3 && !clean.includes(' ');
}

function resolveTargetChannel(discoveredTikToks, userInputId, channelType) {
  const clean = cleanChannelId(userInputId);
  const cleanNoAt = clean.replace(/^@/, '').toLowerCase();

  // If Teen Motivation or MindRush, enforce strict priority
  if (channelType === 'teen_motivation' || channelType === 'mindrush' || channelType === 'mindrush_reel') {
    // 0. Direct match on bonesceo / bones_ceo / mindrush
    const byTeenExactHandle = discoveredTikToks.find(c => {
      const n = (c.name || '').replace(/^@/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const d = (c.displayName || '').replace(/^@/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return n.includes('bonesceo') || d.includes('bonesceo') || n.includes('mindrush') || d.includes('mindrush');
    });
    if (byTeenExactHandle) {
      console.log(`[Buffer TikTok Dispatch] 🎯 Matched Youth/Teen Motivation TikTok channel (@bones_ceo / MindRush): "${byTeenExactHandle.name}" (${byTeenExactHandle.id})`);
      return byTeenExactHandle;
    }

    // 1. Direct match on user configured Teen Motivation TikTok Channel ID
    if (BUFFER_TIKTOK_TEEN_CHANNEL_ID) {
      const byExactTeenId = discoveredTikToks.find(c => cleanChannelId(c.id).toLowerCase() === BUFFER_TIKTOK_TEEN_CHANNEL_ID.toLowerCase());
      if (byExactTeenId) {
        console.log(`[Buffer TikTok Dispatch] 🎯 Matched Teen Motivation TikTok channel by configured ID: "${byExactTeenId.name}" (${byExactTeenId.id})`);
        return byExactTeenId;
      }
    }

    // 2. Direct match on teen / mindrush / motivation account handle or name
    const byTeenKeyword = discoveredTikToks.find(c => {
      const n = (c.name || '').replace(/^@/, '').toLowerCase();
      const d = (c.displayName || '').replace(/^@/, '').toLowerCase();
      return n.includes('mindrush') || d.includes('mindrush') || n.includes('motivation') || d.includes('motivation');
    });
    if (byTeenKeyword) {
      console.log(`[Buffer TikTok Dispatch] 🎯 Matched Teen Motivation TikTok channel: "${byTeenKeyword.name}" (${byTeenKeyword.id})`);
      return byTeenKeyword;
    }

    // 3. Match on teen/discipline/mindrush keywords (never movie)
    const teenKeywords = ['mindrush', 'teen', 'motivation', 'discipline', 'mindset', 'youth', 'apex', 'lock in'];
    const matchedKeyword = discoveredTikToks.find(c => {
      const n = (c.name || '').toLowerCase();
      return teenKeywords.some(kw => n.includes(kw));
    });
    if (matchedKeyword) {
      console.log(`[Buffer TikTok Dispatch] 🎯 Selected Teen TikTok channel by keyword: "${matchedKeyword.name}" (${matchedKeyword.id})`);
      return matchedKeyword;
    }

    // 4. Any channel that is NOT movie / episodic
    const nonMovieTikToks = discoveredTikToks.filter(c => {
      const n = (c.name || '').toLowerCase();
      const isArchieOrMovie = ['archie', 'movie', 'cinema', 'vanguard', 'film', 'zero'].some(kw => n.includes(kw));
      const isMovieId = cleanChannelId(c.id).toLowerCase() === cleanChannelId(BUFFER_TIKTOK_MOVIE_CHANNEL_ID).toLowerCase();
      return !isArchieOrMovie && !isMovieId;
    });

    if (nonMovieTikToks.length > 0) {
      const target = nonMovieTikToks[0];
      console.log(`[Buffer TikTok Dispatch] 🎯 Selected verified Motivation TikTok channel: "${target.name}" (${target.id})`);
      return target;
    }

    if (BUFFER_TIKTOK_TEEN_CHANNEL_ID) {
      return { id: BUFFER_TIKTOK_TEEN_CHANNEL_ID, name: 'Teen Motivation TikTok' };
    }
    return null;
  }

  // Episodic Movies & Documentary Niche (Both belong to the SAME channel created for episodic movies)
  if (channelType === 'movie_brand' || channelType === 'driftreel' || channelType === 'driftreel_documentary' || channelType === 'documentary' || channelType === 'cinema') {
    // 0. Direct match on configured Movie/Doc Channel ID
    const targetMovieId = cleanChannelId(BUFFER_TIKTOK_MOVIE_CHANNEL_ID || userInputId);
    if (targetMovieId) {
      const byId = discoveredTikToks.find(c => cleanChannelId(c.id).toLowerCase() === targetMovieId.toLowerCase());
      if (byId) {
        console.log(`[Buffer TikTok Dispatch] 🎯 Matched Episodic Movie / Documentary TikTok channel by ID: "${byId.name}" (${byId.id})`);
        return byId;
      }
    }

    // 1. Direct match on 'cinema', 'vanguard', 'movie', 'film', 'drift' account name / handle
    const byMovieName = discoveredTikToks.find(c => {
      const n = (c.name || '').replace(/^@/, '').toLowerCase();
      const d = (c.displayName || '').replace(/^@/, '').toLowerCase();
      return n.includes('vanguard') || d.includes('vanguard') || n.includes('cinema') || d.includes('cinema') || n.includes('movie') || d.includes('drift');
    });
    if (byMovieName) {
      console.log(`[Buffer TikTok Dispatch] 🎯 Matched Episodic Movie / Documentary TikTok channel by name: "${byMovieName.name}" (${byMovieName.id})`);
      return byMovieName;
    }

    // 2. Fallback to first discovered or configured
    if (targetMovieId) {
      return { id: targetMovieId, name: 'Cinema Vanguard / Episodic Movie & Documentary TikTok' };
    }
    if (discoveredTikToks.length > 0) {
      return discoveredTikToks[0];
    }
    return null;
  }

  // Generic fallback if channelType is not specified
  if (clean) {
    const byId = discoveredTikToks.find(c => cleanChannelId(c.id).toLowerCase() === clean.toLowerCase());
    if (byId) return byId;
    if (isBufferHexId(clean)) return { id: clean, name: 'TikTok Channel' };
  }

  return discoveredTikToks[0] || (clean ? { id: clean, name: 'TikTok Channel' } : null);
}

/**
 * Make a GraphQL request to Buffer
 */
async function bufferRequest(query, variables = {}) {
  const response = await fetch(BUFFER_API_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${BUFFER_API_KEY}`
    },
    body: JSON.stringify({ query, variables })
  });

  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`Buffer non-JSON response (HTTP ${response.status}): ${text.slice(0, 200)}`);
  }

  if (!response.ok || (json.errors && json.errors.length > 0)) {
    const errorDetails = json.errors ? json.errors.map(e => e.message).join('; ') : `HTTP ${response.status}`;
    throw new Error(`Buffer API Error: ${errorDetails}`);
  }

  return json.data;
}

/**
 * Discover all TikTok channels connected to the second Buffer account
 */
async function discoverTikTokChannels() {
  console.log(`[Buffer TikTok Engine] 🔎 Scanning connected TikTok channels on Buffer...`);
  const tiktokChannels = [];

  // 1. Try GraphQL Organizations -> Channels
  try {
    const orgsQuery = `query GetOrganizations {
      account {
        id
        email
        organizations {
          id
          name
        }
      }
    }`;

    const orgsData = await bufferRequest(orgsQuery);
    const orgs = orgsData?.account?.organizations || [];

    for (const org of orgs) {
      let list = [];
      try {
        // Modern Buffer GraphQL query using ChannelsInput input wrapper
        const chQueryModern = `query GetChannels($input: ChannelsInput!) {
          channels(input: $input) {
            id
            name
            displayName
            service
            serviceId
            avatar
            isDisconnected
            isLocked
          }
        }`;
        const chDataModern = await bufferRequest(chQueryModern, { input: { organizationId: org.id } });
        list = chDataModern?.channels || [];
      } catch (errInput) {
        // Fallback to legacy organizationId direct argument
        try {
          const chQueryLegacy = `query GetChannels($organizationId: OrganizationId!) {
            channels(organizationId: $organizationId) {
              id
              name
              displayName
              service
              serviceId
              avatar
              isDisconnected
              isLocked
            }
          }`;
          const chDataLegacy = await bufferRequest(chQueryLegacy, { organizationId: org.id });
          list = chDataLegacy?.channels || [];
        } catch (errLegacy) {
          console.warn(`[Buffer TikTok Engine] Notice querying org "${org.name}": ${errInput.message}`);
        }
      }

      for (const ch of list) {
        if ((ch.service || '').toLowerCase() === 'tiktok') {
          tiktokChannels.push({
            id: ch.id,
            name: ch.displayName || ch.name || 'TikTok Channel',
            service: 'tiktok',
            isDisconnected: Boolean(ch.isDisconnected),
            isLocked: Boolean(ch.isLocked),
            orgName: org.name
          });
        }
      }
    }
  } catch (gqlErr) {
    console.warn(`[Buffer TikTok Engine] GraphQL account scan notice: ${gqlErr.message}`);
  }

  // 2. Try root channels query if empty
  if (tiktokChannels.length === 0) {
    try {
      const rootQuery = `query GetAllChannels {
        channels {
          id
          name
          displayName
          service
          serviceId
          isDisconnected
          isLocked
        }
      }`;
      const rootData = await bufferRequest(rootQuery);
      const list = rootData?.channels || [];
      for (const ch of list) {
        if ((ch.service || '').toLowerCase() === 'tiktok') {
          tiktokChannels.push({
            id: ch.id,
            name: ch.displayName || ch.name || 'TikTok Channel',
            service: 'tiktok',
            isDisconnected: Boolean(ch.isDisconnected),
            isLocked: Boolean(ch.isLocked),
            orgName: 'Default Workspace'
          });
        }
      }
    } catch {}
  }

  // 3. Fallback to classic REST profiles
  if (tiktokChannels.length === 0) {
    try {
      const res = await fetch(`https://api.bufferapp.com/1/profiles.json?access_token=${encodeURIComponent(BUFFER_API_KEY)}`);
      if (res.ok) {
        const profiles = await res.json();
        if (Array.isArray(profiles)) {
          for (const p of profiles) {
            if ((p.service || '').toLowerCase() === 'tiktok') {
              tiktokChannels.push({
                id: p.id || p._id,
                name: p.formatted_username || p.service_username || 'TikTok Channel',
                service: 'tiktok',
                isDisconnected: Boolean(p.disabled),
                isLocked: Boolean(p.locked),
                orgName: 'REST Workspace'
              });
            }
          }
        }
      }
    } catch {}
  }

  console.log(`[Buffer TikTok Engine] 📱 Discovered ${tiktokChannels.length} TikTok channel(s) in Buffer account.`);
  tiktokChannels.forEach((ch, idx) => {
    console.log(`  [${idx + 1}] "${ch.name}" (ID: ${ch.id}) ${ch.isLocked ? '[Locked]' : '[Active]'}`);
  });

  return tiktokChannels;
}

/**
 * Upload video to a public relay URL for Buffer ingestion
 */
async function uploadToPublicRelay(videoPath) {
  console.log(`[Buffer Media Relay] 🚀 Uploading video to public relay: ${path.basename(videoPath)}...`);

  // Priority 1: Cloudinary CDN (Direct permanent MP4 link, standard video/mp4 MIME, zero redirect, 100% Buffer compatible)
  if (CLOUDINARY_CLOUD_NAME && CLOUDINARY_UPLOAD_PRESET) {
    try {
      console.log(`[Buffer Media Relay] ☁️ Uploading to Cloudinary CDN (${CLOUDINARY_CLOUD_NAME})...`);
      const fileBuffer = fs.readFileSync(videoPath);
      const form = new FormData();
      form.append('file', new Blob([fileBuffer], { type: 'video/mp4' }), path.basename(videoPath));
      form.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
      form.append('resource_type', 'video');

      const uploadUrl = `https://api.cloudinary.com/v1_1/${encodeURIComponent(CLOUDINARY_CLOUD_NAME)}/video/upload`;
      const cRes = await fetch(uploadUrl, { method: 'POST', body: form });
      if (cRes.ok) {
        const cJson = await cRes.json();
        if (cJson.secure_url) {
          console.log(`[Buffer Media Relay] ✅ Cloudinary CDN video ready: ${cJson.secure_url}`);
          return cJson.secure_url;
        }
      } else {
        const cErrText = await cRes.text();
        console.warn(`[Buffer Media Relay] Cloudinary notice (HTTP ${cRes.status}): ${cErrText.slice(0, 100)}`);
      }
    } catch (cErr) {
      console.warn(`[Buffer Media Relay] Cloudinary error: ${cErr.message}`);
    }
  }

  // Priority 2: GitHub Release CDN (fastest when running in Actions without Cloudinary)
  const ghToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const ghRepo = process.env.GITHUB_REPOSITORY;

  if (ghToken && ghRepo) {
    try {
      const tag = 'buffer-media-assets';
      const assetName = `${Date.now()}_${path.basename(videoPath)}`;
      const fileBuffer = fs.readFileSync(videoPath);

      // Check or create release
      let releaseId = null;
      let uploadUrlTemplate = null;

      const getRes = await fetch(`https://api.github.com/repos/${ghRepo}/releases/tags/${tag}`, {
        headers: { 'Authorization': `Bearer ${ghToken}`, 'User-Agent': 'BufferTikTokRelay/1.0' }
      });

      if (getRes.ok) {
        const data = await getRes.json();
        releaseId = data.id;
        uploadUrlTemplate = data.upload_url;
      } else if (getRes.status === 404) {
        const createRes = await fetch(`https://api.github.com/repos/${ghRepo}/releases`, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${ghToken}`, 'Content-Type': 'application/json', 'User-Agent': 'BufferTikTokRelay/1.0' },
          body: JSON.stringify({ tag_name: tag, name: 'Automated Social Media Video Assets', draft: false, prerelease: false })
        });
        if (createRes.ok) {
          const data = await createRes.json();
          releaseId = data.id;
          uploadUrlTemplate = data.upload_url;
        }
      }

      if (releaseId && uploadUrlTemplate) {
        const uploadUrl = uploadUrlTemplate.replace(/\{\?name,label\}/, `?name=${encodeURIComponent(assetName)}`);
        const uploadRes = await fetch(uploadUrl, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${ghToken}`,
            'Content-Type': 'video/mp4',
            'Content-Length': String(fileBuffer.length),
            'User-Agent': 'BufferTikTokRelay/1.0'
          },
          body: fileBuffer
        });

        if (uploadRes.ok) {
          const assetData = await uploadRes.json();
          if (assetData.browser_download_url) {
            console.log(`[Buffer Media Relay] ✅ Public video URL ready (GitHub Release CDN): ${assetData.browser_download_url}`);
            return assetData.browser_download_url;
          }
        }
      }
    } catch (e) {
      console.warn(`[Buffer Media Relay] GitHub Release CDN notice: ${e.message}`);
    }
  }

  // Method 2: Uguu.se temporary direct hosting
  try {
    const fileBuffer = fs.readFileSync(videoPath);
    const formData = new FormData();
    formData.append('files[]', new Blob([fileBuffer], { type: 'video/mp4' }), path.basename(videoPath));

    const res = await fetch('https://uguu.se/upload.php', { method: 'POST', body: formData });
    if (res.ok) {
      const json = await res.json();
      const directUrl = json?.files?.[0]?.url;
      if (directUrl && directUrl.startsWith('http')) {
        console.log(`[Buffer Media Relay] ✅ Public video URL ready (uguu.se): ${directUrl}`);
        return directUrl;
      }
    }
  } catch (e) {
    console.warn(`[Buffer Media Relay] uguu.se notice: ${e.message}`);
  }

  // Method 3: Litterbox Catbox
  try {
    const fileBuffer = fs.readFileSync(videoPath);
    const formData = new FormData();
    formData.append('reqtype', 'fileupload');
    formData.append('time', '24h');
    formData.append('fileToUpload', new Blob([fileBuffer], { type: 'video/mp4' }), path.basename(videoPath));

    const res = await fetch('https://litterbox.catbox.moe/resources/internals/api.php', { method: 'POST', body: formData });
    const text = (await res.text()).trim();
    if (res.ok && text.startsWith('http')) {
      console.log(`[Buffer Media Relay] ✅ Public video URL ready (Litterbox): ${text}`);
      return text;
    }
  } catch (e) {
    console.warn(`[Buffer Media Relay] Litterbox notice: ${e.message}`);
  }

  throw new Error(`Media relay failed. Please ensure GITHUB_TOKEN is available or host file on a public CDN.`);
}

/**
 * Dispatch video to TikTok via Buffer
 */
async function postToTikTok(channelId, videoUrl, caption, fallbackChannelId = null, opts = {}) {
  // opts.dueAt (ISO time) = publish at that time instead of now (used for part 2 of a story)
  const mode = opts.dueAt ? 'customScheduled' : (SHARE_NOW ? 'shareNow' : 'addToQueue');
  console.log(`[Buffer TikTok Dispatch] 🚀 Dispatching to TikTok Channel ID: ${channelId} (Mode: ${mode})...`);

  const mutation = `mutation CreateTikTokPost($input: CreatePostInput!) {
    createPost(input: $input) {
      ... on PostActionSuccess {
        post {
          id
          status
          dueAt
          channelId
        }
      }
      ... on MutationError {
        message
      }
    }
  }`;

  const input = {
    text: caption,
    channelId: channelId,
    schedulingType: 'automatic',
    mode: mode,
    ...(opts.dueAt ? { dueAt: opts.dueAt } : {}),
    aiAssisted: true,
    assets: [
      {
        video: {
          url: videoUrl
        }
      }
    ],
    metadata: {
      tiktok: {
        isAiGenerated: true
      }
    }
  };

  try {
    const data = await bufferRequest(mutation, { input });
    const result = data?.createPost;

    if (result?.post?.id) {
      console.log(`  ${colors.green}✔ Successfully scheduled/posted to TikTok! Post ID: ${result.post.id} (Status: ${result.post.status})${colors.reset}`);
      return { success: true, id: result.post.id, status: result.post.status };
    }

    if (result?.message) {
      console.warn(`  ⚠️ Buffer GraphQL notice: ${result.message}`);
    }
  } catch (gqlErr) {
    const isChannelIdError = gqlErr.message && (gqlErr.message.includes('Invalid ChannelId format') || gqlErr.message.includes('channelId'));
    if (isChannelIdError && fallbackChannelId && fallbackChannelId !== channelId) {
      console.warn(`  ⚠️ Buffer Channel ID "${channelId}" rejected by GraphQL API (${gqlErr.message}). Automatically retrying with verified connected channel "${fallbackChannelId}"...`);
      return postToTikTok(fallbackChannelId, videoUrl, caption, null);
    }

    console.warn(`  ⚠️ Buffer GraphQL initial attempt failed (${gqlErr.message}). Retrying without custom metadata...`);
    try {
      // Fallback GraphQL retry without metadata if schema rejects tiktok object
      const { aiAssisted, ...noAiTop } = input; // step 1: drop only the top-level flag (keeps the TikTok AI label), step 2: drop all metadata
      let dataRetry = null;
      try { dataRetry = await bufferRequest(mutation, { input: noAiTop }); } catch (e1) { console.warn(`  ⚠️ retry without aiAssisted failed (${e1.message}); trying plain post`); }
      if (!dataRetry?.createPost?.post?.id) {
        const { metadata, aiAssisted: _a, ...noMetadataInput } = input;
        dataRetry = await bufferRequest(mutation, { input: noMetadataInput });
      }
      if (dataRetry?.createPost?.post?.id) {
        console.log(`  ${colors.green}✔ Successfully scheduled/posted to TikTok (standard mode)! Post ID: ${dataRetry.createPost.post.id}${colors.reset}`);
        return { success: true, id: dataRetry.createPost.post.id, status: dataRetry.createPost.post.status };
      }
    } catch (retryErr) {
      console.warn(`  ⚠️ Buffer GraphQL retry notice: ${retryErr.message}`);
      if (fallbackChannelId && fallbackChannelId !== channelId && retryErr.message.includes('channelId')) {
        console.warn(`  ⚠️ Retrying with verified fallback channel "${fallbackChannelId}"...`);
        return postToTikTok(fallbackChannelId, videoUrl, caption, null);
      }
    }
  }

  // REST API Fallback
  try {
    const form = new URLSearchParams();
    form.append('profile_ids[]', channelId);
    form.append('text', caption);
    form.append('media[video]', videoUrl);
    form.append('now', !opts.dueAt && SHARE_NOW ? 'true' : 'false');
    if (opts.dueAt) form.append('scheduled_at', String(Math.floor(Date.parse(opts.dueAt) / 1000)));
    form.append('is_ai_generated', 'true');

    const res = await fetch(`https://api.bufferapp.com/1/updates/create.json?access_token=${encodeURIComponent(BUFFER_API_KEY)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: form.toString()
    });

    const json = await res.json();
    if (json.success || (json.updates && json.updates.length > 0)) {
      const updateId = json.updates?.[0]?.id || 'REST-OK';
      console.log(`  ${colors.green}✔ Successfully posted via Buffer REST to TikTok! (ID: ${updateId})${colors.reset}`);
      return { success: true, id: updateId, status: SHARE_NOW ? 'published' : 'queued' };
    }
    throw new Error(json.message || JSON.stringify(json));
  } catch (restErr) {
    console.error(`  ❌ Failed to dispatch to TikTok channel ${channelId}: ${restErr.message}`);
    return { success: false, error: restErr.message };
  }
}

/**
 * Main Publisher Entry Point
 * @param {'movie_brand' | 'teen_motivation' | 'all'} channelType
 */
async function dispatchTikTok(channelType = 'movie_brand') {
  console.log(`\n${colors.bright}${colors.cyan}======================================================${colors.reset}`);
  console.log(`${colors.bright}🎬 BUFFER TIKTOK DISPATCHER: ${channelType.toUpperCase()}${colors.reset}`);
  console.log(`${colors.bright}${colors.cyan}======================================================${colors.reset}\n`);

  if (!BUFFER_API_KEY) {
    console.warn(`⚠️ BUFFER_API_KEY_2 (or BUFFER_API_KEY) is not set.`);
    console.warn(`  Add BUFFER_API_KEY_2 in your GitHub Repository Secrets.`);
    return { success: false, reason: 'MISSING_BUFFER_API_KEY' };
  }

  if (IS_DRY_RUN) {
    console.log(`[DRY RUN] Dry run enabled. Skipping live Buffer network call.`);
    return { success: true, dryRun: true };
  }

  const discoveredTikToks = await discoverTikTokChannels();

  // Channel 1: Movie Brand (First TikTok in 2nd Buffer API)
  // Channel 2: Teen Motivation (Second TikTok in 2nd Buffer API)
  let targetChannel = null;
  let videoPath = null;
  let caption = '';

  if (channelType === 'driftreel' || channelType === 'driftreel_documentary' || channelType === 'documentary') {
    targetChannel = resolveTargetChannel(discoveredTikToks, BUFFER_TIKTOK_DRIFTREEL_CHANNEL_ID || BUFFER_TIKTOK_MOVIE_CHANNEL_ID, 'driftreel');

    // Locate latest Driftreel Documentary video
    const driftreelCandidates = [
      path.join(process.cwd(), 'rendered_videos', 'driftreel_documentary_latest.mp4'),
      path.join(process.cwd(), 'test_artifacts', 'documentary', 'driftreel_documentary_latest.mp4'),
      path.join(process.cwd(), 'test_artifacts', 'documentary', 'documentary_latest.mp4'),
      path.join(process.cwd(), 'rendered_videos', 'documentary_latest.mp4')
    ];
    // Check rendered_videos for documentary_movie_*.mp4
    const renderedDir = path.join(process.cwd(), 'rendered_videos');
    if (fs.existsSync(renderedDir)) {
      try {
        const found = fs.readdirSync(renderedDir)
          .filter(f => f.startsWith('documentary_movie_') && f.endsWith('.mp4'))
          .sort().reverse();
        for (const f of found) {
          driftreelCandidates.push(path.join(renderedDir, f));
        }
      } catch {}
    }
    for (const c of driftreelCandidates) {
      if (fs.existsSync(c)) { videoPath = c; break; }
    }

    // Load documentary / driftreel manifest for rich caption
    const manifestCandidates = [
      path.join(process.cwd(), 'test_artifacts', 'documentary', 'driftreel_manifest.json'),
      path.join(process.cwd(), 'rendered_videos', 'driftreel_manifest.json'),
      path.join(process.cwd(), 'test_artifacts', 'documentary', 'documentary_manifest.json'),
      path.join(process.cwd(), 'test_artifacts', 'movie_episodes_manifest.json')
    ];
    let meta = null;
    for (const m of manifestCandidates) {
      if (fs.existsSync(m)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(m, 'utf8'));
          if (Array.isArray(parsed) && parsed[0]) { meta = parsed[0]; break; }
          if (parsed && (parsed.title || parsed.episodeTitle)) { meta = parsed; break; }
        } catch {}
      }
    }

    if (!meta) {
      meta = {
        title: path.basename(videoPath, '.mp4').replace(/[_-]+/g, ' ').toUpperCase(),
        genre: 'documentary',
        era: 'Archival Investigation',
        narration: 'Deep historical investigation into real unsolved chronicles and mysteries.'
      };
    }

    const verifiedDocHandle = getVerifiedChannelHandle('ch4');
    const docChannelRef = verifiedDocHandle || 'our channel';
    const genreEmoji = meta.genre === 'horror' ? '👁️' : meta.genre === 'crime' ? '🕵️‍♂️' : meta.genre === 'history' ? '🏛️' : '🎬';
    const docTitle = meta.title || meta.episodeTitle || 'Cinema Vanguard Documentary';
    const docEra = meta.era ? ` // ${meta.era}` : '';
    const storyExcerpt = (meta.narration || '').slice(0, 220);

    caption = `${genreEmoji} ${docTitle}${docEra}\n\n${storyExcerpt}...\n\n🍿 Follow ${docChannelRef} for daily archival cinema, true crime retrospectives & deep mysteries!\n\n#CinemaVanguard #Documentary #DarkHistory #TrueCrime #Mystery #ShortFilm #Cinematic #StoryTime #TikTokMovies #Drama #FYP #Shorts`;

  } else if (channelType === 'movie_brand') {
    targetChannel = resolveTargetChannel(discoveredTikToks, BUFFER_TIKTOK_MOVIE_CHANNEL_ID, 'movie_brand');

    // Locate latest Movie video (or fall back to driftreel)
    const movieCandidates = [
      path.join(process.cwd(), 'rendered_videos', 'movie_episode_latest.mp4'),
      path.join(process.cwd(), 'test_artifacts', 'movie_episodes', 'movie_episode_latest.mp4'),
      path.join(process.cwd(), 'rendered_videos', 'driftreel_documentary_latest.mp4'),
      path.join(process.cwd(), 'test_artifacts', 'documentary', 'driftreel_documentary_latest.mp4'),
      path.join(process.cwd(), 'test_artifacts', 'documentary', 'documentary_latest.mp4')
    ];
    for (const c of movieCandidates) {
      if (fs.existsSync(c)) { videoPath = c; break; }
    }

    // Load movie manifest for rich caption
    const manifestPath = path.join(process.cwd(), 'test_artifacts', 'movie_episodes_manifest.json');
    let meta = null;
    if (fs.existsSync(manifestPath)) {
      try {
        const arr = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        if (arr && arr[0]) meta = arr[0];
      } catch {}
    }

    if (!meta) {
      meta = {
        seriesTitle: 'Cinema Vanguard',
        episodeTitle: path.basename(videoPath, '.mp4').replace(/[_-]+/g, ' ').toUpperCase(),
        narration: 'An episodic journey through high-stakes narrative cinema.'
      };
    }

    caption = `🎬 ${meta.seriesTitle || 'Cinema Vanguard'} // Episode: ${meta.episodeTitle || 'The Breach'}\n\n${(meta.narration || '').slice(0, 200)}...\n\n🍿 Follow for more daily episodic cinema and documentary series!\n\n#MovieTrailer #SciFi #CinemaVanguard #Cinematic #ShortFilm #TikTokMovies #Drama #AIGenerated #AI #FYP`;

  } else if (channelType === 'teen_motivation') {
    targetChannel = resolveTargetChannel(discoveredTikToks, BUFFER_TIKTOK_TEEN_CHANNEL_ID, 'teen_motivation');

    // Locate latest Teen Motivation video
    const teenCandidates = [
      path.join(process.cwd(), 'rendered_videos', 'teen_motivation_latest.mp4'),
      path.join(process.cwd(), 'test_artifacts', 'teen_motivation', 'teen_motivation_latest.mp4'),
      path.join(process.cwd(), 'test_artifacts', 'teen_motivation_latest.mp4'),
      path.join(process.cwd(), 'test_artifacts', 'motivation_reels', 'teen_motivation_dopamine_reset_21_days.mp4')
    ];
    const renderedDir = path.join(process.cwd(), 'rendered_videos');
    if (fs.existsSync(renderedDir)) {
      try {
        const found = fs.readdirSync(renderedDir)
          .filter(f => f.startsWith('teen_motivation_') && f.endsWith('.mp4'))
          .sort().reverse();
        for (const f of found) {
          teenCandidates.push(path.join(renderedDir, f));
        }
      } catch {}
    }
    for (const c of teenCandidates) {
      if (fs.existsSync(c)) { videoPath = c; break; }
    }

    // Load teen motivation manifest
    const manifestPath = path.join(process.cwd(), 'daily_blueprint_manifest.json');
    const legacyManifestPath = path.join(process.cwd(), 'test_artifacts', 'teen_motivation_manifest.json');
    let meta = null;
    for (const mPath of [manifestPath, legacyManifestPath]) {
      if (fs.existsSync(mPath)) {
        try {
          const arr = JSON.parse(fs.readFileSync(mPath, 'utf8'));
          const found = Array.isArray(arr) ? arr.find(item => item.id?.startsWith('mindrush_') || item.type === 'mindrush') : null;
          if (found) { meta = found; break; }
          if (Array.isArray(arr) && arr[0]) { meta = arr[0]; break; }
        } catch {}
      }
    }

    if (!meta) {
      meta = {
        hook: 'You are capable of far more than your doubts tell you.',
        challenge: 'Focus on one hard task today without checking your phone.'
      };
    }

    caption = meta.description || `⚡ ${meta.hook}\n\n👉 ${meta.challenge}\n\nFollow for more to build mental armor and level up daily. 🛡️\n\n#MindRush #TeenMotivation #Discipline #LockIn #Underdog #StudentMindset #Aura #DeepThoughts #FYP #StudyTok #Shorts`;
  }

  // Sanitize caption strictly: eliminate voice logs, internal engine traces, and broken undefined strings
  caption = cleanDescription(caption);

  if (!targetChannel) {
    console.warn(`⚠️ No target TikTok channel found for ${channelType}.`);
    console.warn(`  Ensure your second Buffer account has TikTok connected, or set BUFFER_TIKTOK_MOVIE_CHANNEL_ID / BUFFER_TIKTOK_TEEN_CHANNEL_ID in secrets.`);
    return { success: false, reason: 'NO_TARGET_TIKTOK_CHANNEL' };
  }

  // API Verification Check: "my channels should verify name from API, if not found, then skip"
  const verification = verifyChannelOrSkip(channelType, targetChannel);
  if (verification.skip) {
    console.warn(`[Buffer TikTok Dispatch] 🛑 Target channel "${targetChannel.name}" could not be verified from live API.`);
    console.warn(` • Reason: ${verification.reason}`);
    console.warn(` • Skipping publication to protect channel brand and prevent wrong username.`);
    return { success: false, reason: 'SKIPPED_API_CHANNEL_MISMATCH', details: verification };
  }

  if (!videoPath || !fs.existsSync(videoPath)) {
    console.warn(`⚠️ Video file for ${channelType} not found.`);
    return { success: false, reason: 'VIDEO_NOT_FOUND' };
  }

  console.log(`🎯 Verified TikTok Channel: "${targetChannel.name}" (ID: ${targetChannel.id})`);
  console.log(`📹 Video Source: ${videoPath} (${(fs.statSync(videoPath).size / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`📝 Clean User-Facing Caption (No Engine Logs):\n${caption}\n`);

  const publicVideoUrl = process.env.BUFFER_VIDEO_URL || await uploadToPublicRelay(videoPath);
  const fallbackChannel = discoveredTikToks.find(c => c.id !== targetChannel.id) || (discoveredTikToks.length > 0 ? discoveredTikToks[0] : null);
  const result = await postToTikTok(targetChannel.id, publicVideoUrl, caption, fallbackChannel?.id);

  if (result && result.success) {
    console.log(`\n===============================================================`);
    console.log(`🎉 [Buffer Dispatch Recorded] Post ID: ${result.id}`);
    console.log(`📱 Target Channel: ${targetChannel.name} (ID: ${targetChannel.id})`);
    console.log(`🌐 Buffer Dashboard: https://publish.buffer.com/`);
    console.log(`💡 WHY IT MIGHT NOT BE IMMEDIATELY VISIBLE ON TIKTOK:`);
    console.log(`   1. Direct Posting Mode: Video is queued & transcoded by Buffer/TikTok (usually 1-3 minutes).`);
    console.log(`   2. Reminders Mode: If Buffer is set to Notification Reminders, open the Buffer or TikTok mobile app to approve the push notification!`);
    console.log(`   3. To enable 100% automatic hands-free posting: Go to Buffer -> Channels -> TikTok Settings -> Turn ON "Direct Posting".`);
    console.log(`===============================================================\n`);
  }

  return result;
}

if (require.main === module) {
  const target = process.argv[2] || process.env.CHANNEL_TARGET || 'movie_brand';
  dispatchTikTok(target).catch(console.error);
}

module.exports = {
  dispatchTikTok,
  discoverTikTokChannels,
  postToTikTok,
  uploadToPublicRelay,
  resolveTargetChannel,
  verifyChannelOrSkip,
  BUFFER_API_KEY,
  BUFFER_TIKTOK_MOVIE_CHANNEL_ID
};
