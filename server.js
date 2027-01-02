require('dotenv').config();
const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const {
  getConfig,
  saveConfigPatch,
  getHistory,
  addHistoryItem,
  deleteHistoryItem
} = require('./lib/store');
const {
  KEYS_COOKIE,
  encryptJson,
  decryptJson,
  parseCookies,
  setCookie,
  readChannelsFromCookies,
  writeChannelsToCookies,
  isSecureRequest,
  getRequestOrigin
} = require('./lib/session');
const {
  NICHE_DATA,
  generateSmartLocal,
  generateWithGemini,
  normalizeHashtag,
  clampText
} = require('./lib/generator');

const IS_VERCEL = Boolean(process.env.VERCEL);
const app = express();
const PORT = Number(process.env.PORT) || 3000;
const UPLOAD_DIR = IS_VERCEL ? '/tmp/shortdrop-uploads' : path.join(__dirname, 'uploads');
let geminiCooldownUntil = 0;

function ensureUploadDir() {
  if (!fs.existsSync(UPLOAD_DIR)) {
    fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  }
}

if (!IS_VERCEL) {
  ensureUploadDir();
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    try {
      ensureUploadDir();
      cb(null, UPLOAD_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '.mp4') || '.mp4';
    cb(null, `short_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 256 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('video/')) {
      return cb(null, true);
    }
    cb(new Error('Please upload a valid video file (MP4, MOV, or WebM).'));
  }
});

app.set('trust proxy', 1);
app.use(express.json({ limit: '4mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Runtime Config & Multi-Channel Helpers ----------

function getRequestConfig(req) {
  const cookies = parseCookies(req);
  const cookieKeys = decryptJson(cookies[KEYS_COOKIE]) || {};
  const origin = getRequestOrigin(req);

  if (IS_VERCEL) {
    const channels = readChannelsFromCookies(req);
    const redirectUri =
      cookieKeys.googleRedirectUri ||
      process.env.GOOGLE_REDIRECT_URI ||
      `${origin}/api/auth/google/callback`;

    return {
      geminiApiKey: cookieKeys.geminiApiKey || process.env.GEMINI_API_KEY || '',
      googleClientId: cookieKeys.googleClientId || process.env.GOOGLE_CLIENT_ID || '',
      googleClientSecret: cookieKeys.googleClientSecret || process.env.GOOGLE_CLIENT_SECRET || '',
      googleRedirectUri: redirectUri,
      channels,
      tokens: channels[0]?.tokens || null,
      channel: channels[0] ? publicChannel(channels[0]) : null
    };
  }

  const local = getConfig();
  return {
    geminiApiKey: local.geminiApiKey || cookieKeys.geminiApiKey || '',
    googleClientId: local.googleClientId || cookieKeys.googleClientId || '',
    googleClientSecret: local.googleClientSecret || cookieKeys.googleClientSecret || '',
    googleRedirectUri: local.googleRedirectUri || `${origin}/api/auth/google/callback`,
    channels: local.channels || [],
    tokens: local.tokens || null,
    channel: local.channel || null
  };
}

function publicChannel(ch) {
  return {
    id: ch.id,
    title: ch.title || 'YouTube Channel',
    handle: ch.handle || '',
    avatar: ch.avatar || '',
    subscriberCount: ch.subscriberCount || '0',
    connectedAt: ch.connectedAt || ''
  };
}

function persistChannels(req, res, channels) {
  const list = Array.isArray(channels) ? channels : [];
  if (IS_VERCEL) {
    writeChannelsToCookies(req, res, list);
    return;
  }
  const first = list[0] || null;
  saveConfigPatch({
    channels: list,
    tokens: first ? first.tokens : null,
    channel: first ? publicChannel(first) : null
  });
}

function upsertChannel(existingList, newEntry) {
  const list = Array.isArray(existingList) ? [...existingList] : [];
  const idx = list.findIndex((c) => c.id === newEntry.id);
  if (idx >= 0) {
    const prev = list[idx];
    list[idx] = {
      ...prev,
      ...newEntry,
      tokens: {
        ...prev.tokens,
        ...newEntry.tokens,
        refresh_token: newEntry.tokens?.refresh_token || prev.tokens?.refresh_token
      }
    };
  } else {
    list.push(newEntry);
  }
  return list;
}

function createOAuthClient(config) {
  return new google.auth.OAuth2(
    config.googleClientId,
    config.googleClientSecret,
    config.googleRedirectUri
  );
}

function maskSecret(val) {
  if (!val) return '';
  if (val.length <= 8) return '••••••••';
  return `${val.slice(0, 4)}••••${val.slice(-4)}`;
}

function sanitizeYouTubeText(str) {
  return String(str || '').replace(/[<>]/g, '').trim();
}

function sanitizeYouTubeTags(tags) {
  const result = [];
  let totalLen = 0;
  for (const raw of tags) {
    const t = sanitizeYouTubeText(String(raw || '').replace(/^#+/, '').replace(/,/g, ''));
    if (!t || t.length > 60) continue;
    const cost = t.length + (t.includes(' ') ? 2 : 0) + (result.length ? 1 : 0);
    if (totalLen + cost > 480) break;
    if (!result.some((x) => x.toLowerCase() === t.toLowerCase())) {
      result.push(t);
      totalLen += cost;
    }
  }
  return result;
}

function prepareMetadata({ title, description, hashtags, tags }) {
  const rawTitle = sanitizeYouTubeText(title);
  const rawDescription = sanitizeYouTubeText(description);

  let parsedHashtags = Array.isArray(hashtags) ? hashtags : [];
  if (!Array.isArray(hashtags)) {
    try {
      parsedHashtags = hashtags ? JSON.parse(hashtags) : [];
    } catch {
      parsedHashtags = String(hashtags || '').split(/[\s,]+/).filter(Boolean);
    }
  }
  const cleanHashtags = [...new Set(parsedHashtags.map(normalizeHashtag).filter(Boolean))];
  if (!cleanHashtags.some((h) => h.toLowerCase() === '#shorts')) {
    cleanHashtags.unshift('#Shorts');
  }

  const finalTitle = clampText(rawTitle, 100);
  const missingHashtags = cleanHashtags.filter(
    (h) => !rawDescription.toLowerCase().includes(h.toLowerCase())
  );
  const finalDescription = clampText(
    missingHashtags.length
      ? `${rawDescription}\n\n${missingHashtags.join(' ')}`
      : rawDescription,
    5000
  );

  let parsedTags = Array.isArray(tags) ? tags : [];
  if (!Array.isArray(tags)) {
    try {
      parsedTags = tags ? JSON.parse(tags) : [];
    } catch {
      parsedTags = [];
    }
  }
  const finalTags = sanitizeYouTubeTags(
    parsedTags.length ? parsedTags : cleanHashtags.map((h) => h.replace(/^#/, ''))
  );

  return { finalTitle, finalDescription, cleanHashtags, finalTags };
}

function statusPayload(cfg) {
  const channels = (cfg.channels || []).map(publicChannel);
  return {
    serverless: IS_VERCEL,
    storageMode: IS_VERCEL ? 'browser' : 'server',
    directUpload: true,
    geminiConfigured: Boolean(cfg.geminiApiKey),
    geminiKeyHint: maskSecret(cfg.geminiApiKey),
    oauthConfigured: Boolean(cfg.googleClientId && cfg.googleClientSecret),
    googleClientIdHint: maskSecret(cfg.googleClientId),
    googleRedirectUri: cfg.googleRedirectUri,
    youtubeConnected: channels.length > 0,
    channel: channels[0] || null,
    channels,
    niches: Object.entries(NICHE_DATA).map(([key, v]) => ({
      id: key,
      label: v.label,
      categoryId: v.categoryId
    }))
  };
}

// ---------- API Routes ----------

app.get('/api/status', (req, res) => {
  const cfg = getRequestConfig(req);
  res.json(statusPayload(cfg));
});

app.post('/api/settings', (req, res) => {
  const { geminiApiKey, googleClientId, googleClientSecret, googleRedirectUri } = req.body || {};
  const patch = {};

  if (typeof geminiApiKey === 'string') patch.geminiApiKey = geminiApiKey.trim();
  if (typeof googleClientId === 'string') patch.googleClientId = googleClientId.trim();
  if (typeof googleClientSecret === 'string') patch.googleClientSecret = googleClientSecret.trim();
  if (typeof googleRedirectUri === 'string' && googleRedirectUri.trim()) {
    patch.googleRedirectUri = googleRedirectUri.trim();
  }

  if (IS_VERCEL) {
    const cookies = parseCookies(req);
    const existingKeys = decryptJson(cookies[KEYS_COOKIE]) || {};
    const updatedKeys = { ...existingKeys, ...patch };
    setCookie(res, KEYS_COOKIE, encryptJson(updatedKeys), { secure: isSecureRequest(req) });

    let channels = readChannelsFromCookies(req);
    if (patch.googleClientId === '' || patch.googleClientSecret === '') {
      channels = [];
      writeChannelsToCookies(req, res, []);
    }

    const origin = getRequestOrigin(req);
    const mergedCfg = {
      geminiApiKey: updatedKeys.geminiApiKey || process.env.GEMINI_API_KEY || '',
      googleClientId: updatedKeys.googleClientId || process.env.GOOGLE_CLIENT_ID || '',
      googleClientSecret: updatedKeys.googleClientSecret || process.env.GOOGLE_CLIENT_SECRET || '',
      googleRedirectUri: updatedKeys.googleRedirectUri || process.env.GOOGLE_REDIRECT_URI || `${origin}/api/auth/google/callback`,
      channels
    };
    return res.json({ ok: true, ...statusPayload(mergedCfg) });
  }

  if (patch.googleClientId === '' || patch.googleClientSecret === '') {
    patch.channels = [];
    patch.tokens = null;
    patch.channel = null;
  }
  const updated = saveConfigPatch(patch);
  res.json({ ok: true, ...statusPayload(updated) });
});

app.get('/api/auth/google', (req, res) => {
  const cfg = getRequestConfig(req);
  if (!cfg.googleClientId || !cfg.googleClientSecret) {
    return res.status(400).json({
      error: 'Google OAuth Client ID and Client Secret are not configured yet. Open Settings to add them.'
    });
  }

  const oauth2Client = createOAuthClient(cfg);
  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    prompt: 'select_account consent',
    scope: [
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.readonly'
    ]
  });
  res.redirect(authUrl);
});

app.get('/api/auth/google/callback', async (req, res) => {
  const { code, error } = req.query;
  if (error) {
    return res.redirect(`/?auth_error=${encodeURIComponent(String(error))}`);
  }
  if (!code) {
    return res.redirect('/?auth_error=missing_code');
  }

  try {
    const cfg = getRequestConfig(req);
    const oauth2Client = createOAuthClient(cfg);
    const { tokens } = await oauth2Client.getToken(String(code));
    oauth2Client.setCredentials(tokens);

    let channelInfo = {
      id: `ch_${Date.now()}`,
      title: 'YouTube Channel',
      handle: '',
      avatar: '',
      subscriberCount: '0'
    };

    try {
      const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
      const chResp = await youtube.channels.list({
        part: ['snippet', 'statistics'],
        mine: true
      });
      const item = chResp.data.items?.[0];
      if (item) {
        channelInfo = {
          id: item.id,
          title: item.snippet?.title || 'YouTube Channel',
          handle: item.snippet?.customUrl || '',
          avatar: item.snippet?.thumbnails?.default?.url || '',
          subscriberCount: item.statistics?.subscriberCount || '0'
        };
      }
    } catch (chErr) {
      console.warn('Could not fetch channel metadata:', chErr.message);
    }

    const updatedChannels = upsertChannel(cfg.channels, {
      ...channelInfo,
      tokens,
      connectedAt: new Date().toISOString()
    });
    persistChannels(req, res, updatedChannels);
    res.redirect(`/?connected=true&channel=${encodeURIComponent(channelInfo.title)}`);
  } catch (err) {
    console.error('OAuth callback error:', err);
    res.redirect(`/?auth_error=${encodeURIComponent(err.message || 'oauth_failed')}`);
  }
});

app.post('/api/auth/disconnect', (req, res) => {
  const channelId = req.body?.channelId;
  const cfg = getRequestConfig(req);
  if (channelId) {
    const remaining = (cfg.channels || []).filter((c) => c.id !== channelId);
    persistChannels(req, res, remaining);
    return res.json({ ok: true, channels: remaining.map(publicChannel) });
  }
  persistChannels(req, res, []);
  res.json({ ok: true, channels: [] });
});

app.post('/api/generate-metadata', async (req, res) => {
  const cfg = getRequestConfig(req);
  const payload = req.body || {};

  if (cfg.geminiApiKey) {
    if (Date.now() < geminiCooldownUntil) {
      const waitSec = Math.ceil((geminiCooldownUntil - Date.now()) / 1000);
      const fallback = generateSmartLocal(payload);
      return res.json({
        ...fallback,
        rateLimited: true,
        warning: `Gemini quota paused (${waitSec}s left). Used built-in smart generator.`
      });
    }

    try {
      const result = await generateWithGemini({
        apiKey: cfg.geminiApiKey,
        filename: payload.filename,
        topic: payload.topic,
        niche: payload.niche,
        tone: payload.tone,
        notes: payload.notes,
        duration: payload.duration,
        width: payload.width,
        height: payload.height,
        frames: payload.frames
      });
      return res.json(result);
    } catch (err) {
      const is429 = /\(429\)/.test(err.message || '');
      if (is429) {
        geminiCooldownUntil = Date.now() + 60 * 1000;
        console.warn('Gemini rate limit (429) — cooling down for 60s and using built-in smart generator.');
      } else {
        console.warn('Gemini generation failed, falling back to smart local generator:', err.message);
      }
      const fallback = generateSmartLocal(payload);
      return res.json({
        ...fallback,
        rateLimited: is429,
        warning: is429
          ? 'Gemini API quota reached (429). Used built-in smart generator instead (retrying Gemini after 60s).'
          : `Gemini AI unavailable (${err.message.slice(0, 140)}). Used built-in generator instead.`
      });
    }
  }

  const localResult = generateSmartLocal(payload);
  res.json(localResult);
});

/**
 * Initiates a YouTube Data API v3 Resumable Upload session for a specific linked channel.
 */
app.post('/api/publish/init', async (req, res) => {
  try {
    const body = req.body || {};
    const privacyStatus = ['public', 'unlisted', 'private'].includes(body.privacyStatus)
      ? body.privacyStatus
      : 'public';
    const categoryId = String(body.categoryId || '24');
    const madeForKids = Boolean(body.madeForKids);
    const contentType = String(body.contentType || 'video/mp4').startsWith('video/')
      ? String(body.contentType)
      : 'video/mp4';
    const fileSize = Number(body.fileSize || 0);
    const requestedChannelId = body.channelId ? String(body.channelId) : '';

    const { finalTitle, finalDescription, cleanHashtags, finalTags } = prepareMetadata(body);
    if (!finalTitle) {
      return res.status(400).json({ error: 'Video title is required.' });
    }

    if (body.simulate) {
      const fakeId = `SIM_${Date.now().toString(36).toUpperCase()}`;
      const record = {
        id: `sh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toISOString(),
        videoId: fakeId,
        url: '',
        title: finalTitle,
        description: finalDescription,
        hashtags: cleanHashtags,
        privacyStatus,
        filename: body.filename || 'short.mp4',
        fileSize,
        simulated: true,
        channelId: requestedChannelId || 'sim',
        channelTitle: body.channelTitle || 'Test Mode (Not Uploaded)'
      };
      if (!IS_VERCEL) addHistoryItem(record);
      return res.json({
        ok: true,
        simulated: true,
        video: record,
        message: 'Test publish completed locally! Connect your YouTube channel in Settings to publish live.'
      });
    }

    const cfg = getRequestConfig(req);
    if (!cfg.googleClientId || !cfg.googleClientSecret) {
      return res.status(400).json({
        error: 'YouTube API credentials are not configured. Open Settings to add your Google OAuth credentials.',
        code: 'OAUTH_NOT_CONFIGURED'
      });
    }

    const channels = cfg.channels || [];
    if (!channels.length) {
      return res.status(401).json({
        error: 'Your YouTube channel is not connected yet. Click "Connect YouTube" first.',
        code: 'NOT_CONNECTED'
      });
    }

    const target = requestedChannelId
      ? channels.find((c) => c.id === requestedChannelId)
      : channels[0];

    if (!target || !target.tokens || (!target.tokens.refresh_token && !target.tokens.access_token)) {
      return res.status(401).json({
        error: 'Selected YouTube channel is no longer connected. Please reconnect it in Settings.',
        code: 'NOT_CONNECTED'
      });
    }

    const oauth2Client = createOAuthClient(cfg);
    oauth2Client.setCredentials(target.tokens);

    const tokenRes = await oauth2Client.getAccessToken();
    const accessToken = tokenRes?.token || oauth2Client.credentials?.access_token;
    if (!accessToken) {
      return res.status(401).json({
        error: `Could not refresh access token for "${target.title}". Please reconnect it in Settings.`,
        code: 'NOT_CONNECTED'
      });
    }

    if (
      oauth2Client.credentials?.access_token &&
      oauth2Client.credentials.access_token !== target.tokens.access_token
    ) {
      const updatedList = upsertChannel(channels, {
        ...target,
        tokens: { ...target.tokens, ...oauth2Client.credentials }
      });
      persistChannels(req, res, updatedList);
    }

    const origin = req.headers.origin || getRequestOrigin(req);
    const initHeaders = {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': contentType,
      Origin: origin
    };
    if (fileSize > 0) {
      initHeaders['X-Upload-Content-Length'] = String(fileSize);
    }

    const initResp = await fetch(
      'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status&notifySubscribers=true',
      {
        method: 'POST',
        headers: initHeaders,
        body: JSON.stringify({
          snippet: {
            title: finalTitle,
            description: finalDescription,
            tags: finalTags,
            categoryId
          },
          status: {
            privacyStatus,
            selfDeclaredMadeForKids: madeForKids
          }
        })
      }
    );

    if (!initResp.ok) {
      const errText = await initResp.text().catch(() => '');
      let reason = '';
      let ytMessage = errText.slice(0, 260) || initResp.statusText;
      try {
        const parsed = JSON.parse(errText);
        ytMessage = parsed?.error?.message || ytMessage;
        reason = parsed?.error?.errors?.[0]?.reason || '';
      } catch {
        // keep fallback
      }
      console.error(`YouTube upload init failed [${target.title}] (${initResp.status}, ${reason || 'unknown'}):`, ytMessage);

      let friendly = `[${target.title}] YouTube upload failed: ${ytMessage}`;
      if (reason === 'uploadLimitExceeded' || /exceeded the number of videos/i.test(ytMessage)) {
        friendly = `[${target.title}] Channel daily upload limit reached. Verify phone at youtube.com/verify or wait up to 24 hours.`;
      } else if (
        reason === 'rateLimitExceeded' ||
        reason === 'quotaExceeded' ||
        /quota exceeded.*video uploads/i.test(ytMessage)
      ) {
        friendly = `[${target.title}] Google Cloud project daily YouTube upload quota reached (default limit is ~6 uploads/day across all channels). Resets at midnight Pacific Time (~1:30 PM IST).`;
      }
      return res.status(initResp.status).json({
        error: friendly,
        reason: reason || undefined,
        channelId: target.id,
        channelTitle: target.title
      });
    }

    const uploadUrl = initResp.headers.get('location');
    if (!uploadUrl) {
      return res.status(502).json({ error: 'YouTube did not return a resumable upload URL.' });
    }

    res.json({
      ok: true,
      simulated: false,
      uploadUrl,
      metadata: {
        title: finalTitle,
        description: finalDescription,
        hashtags: cleanHashtags,
        privacyStatus,
        filename: body.filename || 'short.mp4',
        fileSize,
        channelId: target.id,
        channelTitle: target.title
      }
    });
  } catch (err) {
    console.error('Publish init error:', err);
    res.status(500).json({ error: err?.message || 'Failed to initiate YouTube upload.' });
  }
});

/**
 * Legacy/local multipart upload endpoint.
 */
app.post('/api/publish', upload.single('video'), async (req, res) => {
  const tempPath = req.file?.path;
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Please upload a video file first.' });
    }

    const privacyStatus = ['public', 'unlisted', 'private'].includes(req.body.privacyStatus)
      ? req.body.privacyStatus
      : 'public';
    const categoryId = String(req.body.categoryId || '24');
    const madeForKids = req.body.madeForKids === 'true';
    const simulate = req.body.simulate === 'true';
    const requestedChannelId = req.body.channelId ? String(req.body.channelId) : '';

    const { finalTitle, finalDescription, cleanHashtags, finalTags } = prepareMetadata(req.body);
    if (!finalTitle) {
      return res.status(400).json({ error: 'Video title is required.' });
    }

    if (simulate) {
      const fakeId = `SIM_${Date.now().toString(36).toUpperCase()}`;
      const record = {
        id: `sh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAt: new Date().toISOString(),
        videoId: fakeId,
        url: '',
        title: finalTitle,
        description: finalDescription,
        hashtags: cleanHashtags,
        privacyStatus,
        filename: req.file.originalname,
        fileSize: req.file.size,
        simulated: true,
        channelTitle: 'Test Mode (Not Uploaded)'
      };
      if (!IS_VERCEL) addHistoryItem(record);
      return res.json({
        ok: true,
        simulated: true,
        video: record,
        message: 'Test publish completed locally! Connect your YouTube channel in Settings to publish live.'
      });
    }

    const cfg = getRequestConfig(req);
    if (!cfg.googleClientId || !cfg.googleClientSecret) {
      return res.status(400).json({
        error: 'YouTube API credentials are not configured. Open Settings to add your Google OAuth credentials.',
        code: 'OAUTH_NOT_CONFIGURED'
      });
    }

    const channels = cfg.channels || [];
    const target = requestedChannelId
      ? channels.find((c) => c.id === requestedChannelId)
      : channels[0];

    if (!target || !target.tokens) {
      return res.status(401).json({
        error: 'Your YouTube channel is not connected yet. Click "Connect YouTube" first.',
        code: 'NOT_CONNECTED'
      });
    }

    const oauth2Client = createOAuthClient(cfg);
    oauth2Client.setCredentials(target.tokens);

    const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
    const response = await youtube.videos.insert({
      part: ['snippet', 'status'],
      notifySubscribers: true,
      requestBody: {
        snippet: {
          title: finalTitle,
          description: finalDescription,
          tags: finalTags,
          categoryId
        },
        status: {
          privacyStatus,
          selfDeclaredMadeForKids: madeForKids
        }
      },
      media: {
        body: fs.createReadStream(tempPath)
      }
    });

    const videoId = response.data.id;
    const url = `https://www.youtube.com/shorts/${videoId}`;
    const record = {
      id: `sh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: new Date().toISOString(),
      videoId,
      url,
      title: finalTitle,
      description: finalDescription,
      hashtags: cleanHashtags,
      privacyStatus,
      filename: req.file.originalname,
      fileSize: req.file.size,
      simulated: false,
      channelId: target.id,
      channelTitle: target.title
    };
    if (!IS_VERCEL) addHistoryItem(record);

    res.json({
      ok: true,
      simulated: false,
      video: record,
      message: `Short published directly to ${target.title}!`
    });
  } catch (err) {
    console.error('Publish error:', err);
    const apiMessage =
      err?.response?.data?.error?.message || err?.message || 'Upload failed.';
    res.status(500).json({ error: apiMessage });
  } finally {
    if (tempPath && fs.existsSync(tempPath)) {
      fs.unlink(tempPath, () => {});
    }
  }
});

function parseIsoDuration(iso) {
  const m = String(iso || '').match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

app.get('/api/analytics', async (req, res) => {
  try {
    const cfg = getRequestConfig(req);
    const channels = cfg.channels || [];
    if (!channels.length) {
      return res.json({
        ok: true,
        updatedAt: new Date().toISOString(),
        totals: {
          channels: 0,
          subscribers: 0,
          totalViews: 0,
          totalVideos: 0,
          recentViews: 0,
          recentLikes: 0,
          recentComments: 0,
          engagementRate: 0
        },
        channels: [],
        videos: []
      });
    }

    const filterId = req.query.channelId ? String(req.query.channelId) : '';
    const targets = filterId ? channels.filter((c) => c.id === filterId) : channels;

    const channelResults = [];
    const allVideos = [];
    let updatedChannelList = null;

    for (const target of targets) {
      try {
        const oauth2Client = createOAuthClient(cfg);
        oauth2Client.setCredentials(target.tokens);
        const tokenRes = await oauth2Client.getAccessToken();
        if (!tokenRes?.token && !oauth2Client.credentials?.access_token) {
          throw new Error('Access token could not be refreshed. Please reconnect this channel.');
        }

        // Persist refreshed access token if changed
        if (
          oauth2Client.credentials?.access_token &&
          oauth2Client.credentials.access_token !== target.tokens.access_token
        ) {
          updatedChannelList = upsertChannel(updatedChannelList || channels, {
            ...target,
            tokens: { ...target.tokens, ...oauth2Client.credentials }
          });
        }

        const youtube = google.youtube({ version: 'v3', auth: oauth2Client });
        const chResp = await youtube.channels.list({
          part: ['snippet', 'statistics', 'contentDetails'],
          mine: true
        });
        const chItem = chResp.data.items?.[0];
        if (!chItem) {
          throw new Error('YouTube channel metadata not found.');
        }

        const chStats = chItem.statistics || {};
        const chInfo = {
          id: chItem.id,
          title: chItem.snippet?.title || target.title,
          handle: chItem.snippet?.customUrl || target.handle || '',
          avatar: chItem.snippet?.thumbnails?.default?.url || target.avatar || '',
          subscriberCount: Number(chStats.subscriberCount || 0),
          viewCount: Number(chStats.viewCount || 0),
          videoCount: Number(chStats.videoCount || 0),
          url: chItem.snippet?.customUrl
            ? `https://www.youtube.com/${chItem.snippet.customUrl}`
            : `https://www.youtube.com/channel/${chItem.id}`,
          recentViews: 0,
          recentLikes: 0,
          recentComments: 0,
          engagementRate: 0,
          error: null
        };

        const uploadsPlaylistId = chItem.contentDetails?.relatedPlaylists?.uploads;
        let videoIds = [];
        if (uploadsPlaylistId) {
          const plResp = await youtube.playlistItems.list({
            part: ['contentDetails'],
            playlistId: uploadsPlaylistId,
            maxResults: 25
          });
          videoIds = (plResp.data.items || [])
            .map((it) => it.contentDetails?.videoId)
            .filter(Boolean);
        }

        if (videoIds.length) {
          const vidResp = await youtube.videos.list({
            part: ['snippet', 'statistics', 'contentDetails', 'status'],
            id: videoIds
          });

          for (const v of vidResp.data.items || []) {
            const views = Number(v.statistics?.viewCount || 0);
            const likes = Number(v.statistics?.likeCount || 0);
            const comments = Number(v.statistics?.commentCount || 0);
            const durationSec = parseIsoDuration(v.contentDetails?.duration);
            const isShort = durationSec > 0 && durationSec <= 180;
            const engagementRate = views > 0 ? ((likes + comments) / views) * 100 : 0;

            chInfo.recentViews += views;
            chInfo.recentLikes += likes;
            chInfo.recentComments += comments;

            allVideos.push({
              id: v.id,
              channelId: chInfo.id,
              channelTitle: chInfo.title,
              channelAvatar: chInfo.avatar,
              title: v.snippet?.title || 'Untitled',
              publishedAt: v.snippet?.publishedAt || '',
              thumbnail:
                v.snippet?.thumbnails?.medium?.url ||
                v.snippet?.thumbnails?.default?.url ||
                '',
              durationSec,
              isShort,
              privacyStatus: v.status?.privacyStatus || 'public',
              views,
              likes,
              comments,
              engagementRate: Number(engagementRate.toFixed(2)),
              url: isShort
                ? `https://www.youtube.com/shorts/${v.id}`
                : `https://www.youtube.com/watch?v=${v.id}`
            });
          }
        }

        chInfo.engagementRate = chInfo.recentViews > 0
          ? Number((((chInfo.recentLikes + chInfo.recentComments) / chInfo.recentViews) * 100).toFixed(2))
          : 0;

        channelResults.push(chInfo);
      } catch (chErr) {
        const msg = chErr?.response?.data?.error?.message || chErr?.message || 'Failed to load analytics.';
        console.warn(`Analytics error [${target.title}]:`, msg);
        channelResults.push({
          id: target.id,
          title: target.title,
          handle: target.handle || '',
          avatar: target.avatar || '',
          subscriberCount: Number(target.subscriberCount || 0),
          viewCount: 0,
          videoCount: 0,
          url: `https://www.youtube.com/channel/${target.id}`,
          recentViews: 0,
          recentLikes: 0,
          recentComments: 0,
          engagementRate: 0,
          error: msg
        });
      }
    }

    if (updatedChannelList) {
      persistChannels(req, res, updatedChannelList);
    }

    const totals = channelResults.reduce(
      (acc, ch) => {
        acc.channels += 1;
        acc.subscribers += ch.subscriberCount;
        acc.totalViews += ch.viewCount;
        acc.totalVideos += ch.videoCount;
        acc.recentViews += ch.recentViews;
        acc.recentLikes += ch.recentLikes;
        acc.recentComments += ch.recentComments;
        return acc;
      },
      {
        channels: 0,
        subscribers: 0,
        totalViews: 0,
        totalVideos: 0,
        recentViews: 0,
        recentLikes: 0,
        recentComments: 0,
        engagementRate: 0
      }
    );
    totals.engagementRate = totals.recentViews > 0
      ? Number((((totals.recentLikes + totals.recentComments) / totals.recentViews) * 100).toFixed(2))
      : 0;

    allVideos.sort((a, b) => b.views - a.views);

    res.json({
      ok: true,
      updatedAt: new Date().toISOString(),
      totals,
      channels: channelResults,
      videos: allVideos
    });
  } catch (err) {
    console.error('Analytics error:', err);
    res.status(500).json({ error: err?.message || 'Could not load YouTube analytics.' });
  }
});

app.get('/api/history', (_req, res) => {
  if (IS_VERCEL) return res.json({ items: [], storageMode: 'browser' });
  res.json({ items: getHistory(), storageMode: 'server' });
});

app.post('/api/history', (req, res) => {
  const item = req.body || {};
  if (IS_VERCEL) return res.json({ ok: true, item });
  const saved = addHistoryItem(item);
  res.json({ ok: true, item: saved });
});

app.delete('/api/history/:id', (req, res) => {
  if (IS_VERCEL) return res.json({ ok: true });
  const deleted = deleteHistoryItem(req.params.id);
  res.json({ ok: deleted });
});

app.use((err, _req, res, _next) => {
  if (err) {
    return res.status(400).json({ error: err.message || 'Request failed.' });
  }
  res.status(500).json({ error: 'Unexpected server error.' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`\n  ShortDrop Studio running at http://localhost:${PORT}\n`);
  });
}

module.exports = app;
