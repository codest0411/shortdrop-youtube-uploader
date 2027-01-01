const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const HISTORY_FILE = path.join(DATA_DIR, 'history.json');

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function readJson(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(filePath, data) {
  ensureDataDir();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function getConfig() {
  const saved = readJson(CONFIG_FILE, {});
  return {
    geminiApiKey: saved.geminiApiKey || process.env.GEMINI_API_KEY || '',
    googleClientId: saved.googleClientId || process.env.GOOGLE_CLIENT_ID || '',
    googleClientSecret: saved.googleClientSecret || process.env.GOOGLE_CLIENT_SECRET || '',
    googleRedirectUri:
      saved.googleRedirectUri ||
      process.env.GOOGLE_REDIRECT_URI ||
      `http://localhost:${process.env.PORT || 3000}/api/auth/google/callback`,
    tokens: saved.tokens || null,
    channel: saved.channel || null
  };
}

function saveConfigPatch(patch) {
  const current = readJson(CONFIG_FILE, {});
  const updated = { ...current, ...patch };
  writeJson(CONFIG_FILE, updated);
  return getConfig();
}

function getHistory() {
  return readJson(HISTORY_FILE, []);
}

function addHistoryItem(item) {
  const history = getHistory();
  const entry = {
    id: item.id || `sh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    ...item
  };
  history.unshift(entry);
  writeJson(HISTORY_FILE, history.slice(0, 100));
  return entry;
}

function deleteHistoryItem(id) {
  const history = getHistory();
  const filtered = history.filter((item) => item.id !== id);
  writeJson(HISTORY_FILE, filtered);
  return filtered.length !== history.length;
}

module.exports = {
  getConfig,
  saveConfigPatch,
  getHistory,
  addHistoryItem,
  deleteHistoryItem
};
