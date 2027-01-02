const crypto = require('crypto');

const SESSION_COOKIE = 'shortdrop_session';
const CH_COOKIE_PREFIX = 'shortdrop_ch_';
const MAX_COOKIE_CHANNELS = 10;
const KEYS_COOKIE = 'shortdrop_keys';

function getEncryptionKey(fallbackSecret = '') {
  const raw =
    process.env.SESSION_SECRET ||
    process.env.GOOGLE_CLIENT_SECRET ||
    fallbackSecret ||
    'shortdrop-default-local-secret-change-me';
  return crypto.createHash('sha256').update(String(raw)).digest();
}

function encryptJson(obj, fallbackSecret = '') {
  const key = getEncryptionKey(fallbackSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

function decryptJson(token, fallbackSecret = '') {
  if (!token || typeof token !== 'string') return null;
  try {
    const key = getEncryptionKey(fallbackSecret);
    const buf = Buffer.from(token, 'base64url');
    if (buf.length < 29) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const data = buf.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8'));
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers?.cookie;
  if (!header) return {};
  const result = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      result[k] = decodeURIComponent(v);
    } catch {
      result[k] = v;
    }
  });
  return result;
}

function setCookie(res, name, value, { maxAgeSec = 60 * 60 * 24 * 30, secure = false } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`
  ];
  if (secure) parts.push('Secure');

  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [parts.join('; ')]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, parts.join('; ')]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), parts.join('; ')]);
  }
}

function clearCookie(res, name, { secure = false } = {}) {
  setCookie(res, name, '', { maxAgeSec: 0, secure });
}

function readChannelsFromCookies(req) {
  const cookies = parseCookies(req);
  const channels = [];
  for (let i = 0; i < MAX_COOKIE_CHANNELS; i++) {
    const raw = cookies[`${CH_COOKIE_PREFIX}${i}`];
    if (!raw) continue;
    const decoded = decryptJson(raw);
    if (decoded && decoded.id && decoded.tokens) {
      channels.push(decoded);
    }
  }
  // Migrate legacy single-channel cookie seamlessly
  if (!channels.length && cookies[SESSION_COOKIE]) {
    const legacy = decryptJson(cookies[SESSION_COOKIE]);
    if (legacy && legacy.tokens && legacy.channel?.id) {
      channels.push({
        id: legacy.channel.id,
        title: legacy.channel.title || 'YouTube Channel',
        handle: legacy.channel.handle || '',
        avatar: legacy.channel.avatar || '',
        subscriberCount: legacy.channel.subscriberCount || '0',
        tokens: legacy.tokens,
        connectedAt: new Date().toISOString()
      });
    }
  }
  return channels;
}

function writeChannelsToCookies(req, res, channels) {
  const secure = isSecureRequest(req);
  // Clear legacy cookie and unused slots
  clearCookie(res, SESSION_COOKIE, { secure });
  const capped = (channels || []).slice(0, MAX_COOKIE_CHANNELS);

  for (let i = 0; i < MAX_COOKIE_CHANNELS; i++) {
    const name = `${CH_COOKIE_PREFIX}${i}`;
    if (i < capped.length) {
      const ch = capped[i];
      // Keep cookie payload compact (<1KB each)
      const compact = {
        id: ch.id,
        title: ch.title || 'YouTube Channel',
        handle: ch.handle || '',
        avatar: ch.avatar || '',
        subscriberCount: ch.subscriberCount || '0',
        connectedAt: ch.connectedAt || new Date().toISOString(),
        tokens: {
          refresh_token: ch.tokens?.refresh_token,
          access_token: ch.tokens?.refresh_token ? undefined : ch.tokens?.access_token,
          expiry_date: ch.tokens?.expiry_date
        }
      };
      setCookie(res, name, encryptJson(compact), { secure });
    } else {
      clearCookie(res, name, { secure });
    }
  }
}

function isSecureRequest(req) {
  const proto = req.headers?.['x-forwarded-proto'];
  if (proto) return String(proto).split(',')[0].trim() === 'https';
  return Boolean(req.secure || process.env.VERCEL);
}

function getRequestOrigin(req) {
  const protoHeader = req.headers?.['x-forwarded-proto'];
  const proto = protoHeader
    ? String(protoHeader).split(',')[0].trim()
    : (req.protocol || 'http');
  const host = req.headers?.['x-forwarded-host'] || req.headers?.host || `localhost:${process.env.PORT || 3000}`;
  return `${proto}://${host}`;
}

module.exports = {
  SESSION_COOKIE,
  KEYS_COOKIE,
  CH_COOKIE_PREFIX,
  MAX_COOKIE_CHANNELS,
  encryptJson,
  decryptJson,
  parseCookies,
  setCookie,
  clearCookie,
  readChannelsFromCookies,
  writeChannelsToCookies,
  isSecureRequest,
  getRequestOrigin
};
