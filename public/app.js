const state = {
  file: null,
  videoUrl: null,
  duration: 0,
  width: 0,
  height: 0,
  frames: [],
  tone: 'hype',
  hashtags: ['#Shorts', '#Viral', '#Trending'],
  tags: ['shorts', 'viral', 'trending'],
  titleSuggestions: [],
  status: {
    geminiConfigured: false,
    oauthConfigured: false,
    youtubeConnected: false,
    channel: null,
    googleRedirectUri: 'http://localhost:3000/api/auth/google/callback',
    niches: []
  },
  isGenerating: false,
  isPublishing: false
};

const el = (id) => document.getElementById(id);

function toast(message, type = 'info') {
  const container = el('toastContainer');
  const div = document.createElement('div');
  div.className = `toast ${type}`;
  div.textContent = message;
  container.appendChild(div);
  setTimeout(() => {
    div.style.opacity = '0';
    div.style.transition = 'opacity 0.2s ease';
    setTimeout(() => div.remove(), 220);
  }, 3600);
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec) {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

function normalizeTag(raw) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^#+/, '')
    .replace(/[^a-zA-Z0-9_]/g, '');
  return cleaned ? `#${cleaned}` : '';
}

function formatSubs(count) {
  const n = Number(count);
  if (!Number.isFinite(n)) return '0 subscribers';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M subscribers`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K subscribers`;
  return `${n} subscribers`;
}

// ---------- Live Preview & Counters ----------

function updateCountersAndPreview() {
  const title = el('titleInput').value;
  const desc = el('descInput').value;

  const titleCounter = el('titleCounter');
  titleCounter.textContent = `${title.length} / 100`;
  titleCounter.classList.toggle('over', title.length > 100);

  const descCounter = el('descCounter');
  descCounter.textContent = `${desc.length} / 5000`;
  descCounter.classList.toggle('over', desc.length > 5000);

  el('previewTitle').textContent = title.trim() || 'Your viral Short title appears here…';
  el('previewTags').textContent = state.hashtags.slice(0, 4).join(' ') || '#Shorts';
}

function renderHashtags() {
  const list = el('hashtagList');
  list.innerHTML = '';

  state.hashtags.forEach((tag, idx) => {
    const chip = document.createElement('span');
    chip.className = `hashtag-chip${tag.toLowerCase() === '#shorts' ? ' primary' : ''}`;
    chip.textContent = tag;

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.setAttribute('aria-label', `Remove ${tag}`);
    removeBtn.textContent = '×';
    removeBtn.addEventListener('click', () => {
      state.hashtags.splice(idx, 1);
      renderHashtags();
      updateCountersAndPreview();
    });
    chip.appendChild(removeBtn);
    list.appendChild(chip);
  });

  el('hashtagCount').textContent = `${state.hashtags.length} tags`;
  updateCountersAndPreview();
}

function renderSuggestions() {
  const wrap = el('suggestionsWrap');
  const list = el('suggestionList');
  list.innerHTML = '';

  if (!state.titleSuggestions.length) {
    wrap.classList.add('hidden');
    return;
  }

  wrap.classList.remove('hidden');
  const current = el('titleInput').value.trim();

  state.titleSuggestions.forEach((title) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `suggestion-chip${title === current ? ' selected' : ''}`;
    btn.textContent = title;
    btn.addEventListener('click', () => {
      el('titleInput').value = title;
      renderSuggestions();
      updateCountersAndPreview();
    });
    list.appendChild(btn);
  });
}

// ---------- Keyframe Extraction for Gemini Vision ----------

function extractVideoFrames(videoEl, count = 3) {
  return new Promise((resolve) => {
    const duration = videoEl.duration;
    if (!duration || !Number.isFinite(duration) || videoEl.videoWidth === 0) {
      return resolve([]);
    }

    const canvas = document.createElement('canvas');
    const targetW = 360;
    const scale = targetW / videoEl.videoWidth;
    canvas.width = targetW;
    canvas.height = Math.max(200, Math.round(videoEl.videoHeight * scale));
    const ctx = canvas.getContext('2d');

    const timestamps = count === 1
      ? [duration * 0.3]
      : [0.15, 0.5, 0.82].map((r) => Math.max(0.05, Math.min(duration - 0.1, duration * r)));

    const frames = [];
    const originalTime = videoEl.currentTime;
    let index = 0;

    const captureNext = () => {
      if (index >= timestamps.length) {
        videoEl.currentTime = originalTime;
        return resolve(frames);
      }

      const onSeeked = () => {
        try {
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL('image/jpeg', 0.72));
        } catch {
          // Ignore canvas taint/decode failures
        }
        index += 1;
        captureNext();
      };

      videoEl.addEventListener('seeked', onSeeked, { once: true });
      videoEl.currentTime = timestamps[index];
    };

    captureNext();
  });
}

// ---------- Video Selection ----------

function handleVideoFile(file) {
  if (!file || !file.type.startsWith('video/')) {
    return toast('Please choose a valid video file (MP4, MOV, or WebM).', 'error');
  }
  if (file.size > 256 * 1024 * 1024) {
    return toast('Video exceeds the 256 MB upload limit.', 'error');
  }

  if (state.videoUrl) {
    URL.revokeObjectURL(state.videoUrl);
  }

  state.file = file;
  state.frames = [];
  state.videoUrl = URL.createObjectURL(file);

  const videoEl = el('videoPreview');
  videoEl.src = state.videoUrl;
  el('dropzone').classList.add('hidden');
  el('previewWrapper').classList.remove('hidden');
  el('replaceVideoBtn').classList.remove('hidden');
  el('resultCard').classList.add('hidden');

  el('metaName').textContent = file.name;
  el('metaSize').textContent = formatBytes(file.size);

  videoEl.onloadedmetadata = async () => {
    state.width = videoEl.videoWidth;
    state.height = videoEl.videoHeight;
    state.duration = videoEl.duration;

    const isVertical = state.height >= state.width;
    const resChip = el('metaResolution');
    resChip.textContent = `${state.width}×${state.height}${isVertical ? ' (9:16 ✓)' : ' (Horizontal)'}`;
    resChip.className = `meta-chip ${isVertical ? 'good' : 'warn'}`;

    const durChip = el('metaDuration');
    durChip.textContent = formatDuration(state.duration);
    durChip.className = `meta-chip ${state.duration <= 180 ? 'good' : 'warn'}`;

    const warnings = [];
    if (!isVertical) {
      warnings.push('This video is horizontal. YouTube Shorts perform best in vertical 9:16 aspect ratio.');
    }
    if (state.duration > 180) {
      warnings.push('Videos longer than 3 minutes may not be classified as a YouTube Short.');
    }
    const warnBanner = el('videoWarning');
    if (warnings.length) {
      warnBanner.textContent = warnings.join(' ');
      warnBanner.classList.remove('hidden');
    } else {
      warnBanner.classList.add('hidden');
    }

    if (state.status.geminiConfigured) {
      state.frames = await extractVideoFrames(videoEl, 3);
    }

    if (el('autoGenToggle').checked) {
      generateMetadata();
    }
  };
}

// ---------- AI Metadata Generation ----------

async function generateMetadata() {
  if (state.isGenerating) return;
  state.isGenerating = true;

  const btn = el('generateBtn');
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<svg class="spin" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg><span>Generating…</span>`;

  try {
    const resp = await fetch('/api/generate-metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        filename: state.file?.name || '',
        topic: el('topicInput').value.trim(),
        niche: el('nicheSelect').value,
        tone: state.tone,
        notes: el('notesInput').value.trim(),
        duration: state.duration,
        width: state.width,
        height: state.height,
        frames: state.frames
      })
    });

    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || 'Generation failed');

    state.titleSuggestions = Array.isArray(data.titles) ? data.titles : [data.title];
    el('titleInput').value = data.title || '';
    el('descInput').value = data.description || '';
    state.hashtags = Array.isArray(data.hashtags) ? data.hashtags : ['#Shorts'];
    state.tags = Array.isArray(data.tags) ? data.tags : [];

    if (data.categoryId) {
      el('categorySelect').value = data.categoryId;
    }

    renderSuggestions();
    renderHashtags();
    updateCountersAndPreview();

    if (data.warning) {
      toast(data.warning, 'error');
    } else if (data.source === 'gemini') {
      toast(`Generated viral metadata with ${data.model}!`, 'success');
    } else {
      toast('Generated viral title, description & hashtags!', 'success');
    }
  } catch (err) {
    toast(err.message || 'Could not generate metadata.', 'error');
  } finally {
    state.isGenerating = false;
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

// ---------- One-Click Publish (Direct Resumable Upload for Vercel + Local) ----------

const BROWSER_HISTORY_KEY = 'shortdrop_history_v1';

function readBrowserHistory() {
  try {
    return JSON.parse(localStorage.getItem(BROWSER_HISTORY_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveBrowserHistory(items) {
  try {
    localStorage.setItem(BROWSER_HISTORY_KEY, JSON.stringify(items.slice(0, 100)));
  } catch {
    // ignore quota errors
  }
}

function renderPublishResult(data) {
  const card = el('resultCard');
  card.classList.remove('hidden', 'simulated', 'error');
  if (data.simulated) {
    card.classList.add('simulated');
    card.innerHTML = `
      <div>
        <strong>Test Publish Saved (Local Simulation)</strong>
        <span>Video was not sent to YouTube. Connect your channel in Settings to publish live.</span>
      </div>
      <button type="button" class="btn btn-secondary" id="viewHistoryQuickBtn">View History</button>
    `;
    el('viewHistoryQuickBtn')?.addEventListener('click', () => switchTab('history'));
  } else {
    card.innerHTML = `
      <div>
        <strong>Published to ${escapeHtml(data.video.channelTitle)}!</strong>
        <span>${escapeHtml(data.video.title)} (${escapeHtml(data.video.privacyStatus)})</span>
      </div>
      <a class="result-link" href="${escapeHtml(data.video.url)}" target="_blank" rel="noreferrer">Open Short ↗</a>
    `;
  }
}

async function publishShort({ simulate = false } = {}) {
  if (state.isPublishing) return;

  if (!state.file) {
    return toast('Upload a video Short first!', 'error');
  }

  const title = el('titleInput').value.trim();
  if (!title) {
    el('titleInput').focus();
    return toast('Add a title or click Auto-Generate first.', 'error');
  }

  if (!simulate && !state.status.youtubeConnected) {
    openSettingsModal();
    return toast('Connect your YouTube channel first to publish live.', 'info');
  }

  state.isPublishing = true;
  el('publishBtn').disabled = true;
  el('simulateBtn').disabled = true;
  el('resultCard').classList.add('hidden');
  el('progressWrap').classList.remove('hidden');
  el('progressBar').style.width = '5%';
  el('progressPct').textContent = '5%';
  el('progressLabel').textContent = simulate ? 'Running test publish…' : 'Preparing YouTube upload session…';

  const resetUi = () => {
    state.isPublishing = false;
    el('publishBtn').disabled = false;
    el('simulateBtn').disabled = false;
  };

  function showPublishError(message) {
    const card = el('resultCard');
    card.classList.remove('hidden', 'simulated');
    card.classList.add('error');
    card.innerHTML = `
      <div>
        <strong>Publish failed</strong>
        <span>${escapeHtml(message)}</span>
      </div>
    `;
  }

  try {
    const initResp = await fetch('/api/publish/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        description: el('descInput').value.trim(),
        hashtags: state.hashtags,
        tags: state.tags,
        privacyStatus: el('privacySelect').value,
        categoryId: el('categorySelect').value,
        madeForKids: el('kidsToggle').checked,
        contentType: state.file.type || 'video/mp4',
        fileSize: state.file.size,
        filename: state.file.name,
        simulate
      })
    });

    const initData = await initResp.json().catch(() => ({}));
    if (!initResp.ok || !initData.ok) {
      el('progressWrap').classList.add('hidden');
      resetUi();
      const errMsg = initData.error || 'Could not start YouTube upload.';
      showPublishError(errMsg);
      toast(errMsg, 'error');
      if (initData.code === 'OAUTH_NOT_CONFIGURED' || initData.code === 'NOT_CONNECTED') {
        openSettingsModal();
      }
      return;
    }

    if (initData.simulated) {
      if (state.status.storageMode === 'browser') {
        saveBrowserHistory([initData.video, ...readBrowserHistory()]);
      }
      el('progressBar').style.width = '100%';
      el('progressPct').textContent = '100%';
      el('progressLabel').textContent = 'Test publish complete!';
      renderPublishResult(initData);
      toast(initData.message || 'Done!', 'success');
      resetUi();
      loadHistory();
      return;
    }

    // Direct browser-to-YouTube resumable PUT upload (bypasses Vercel's 4.5 MB limit!)
    el('progressLabel').textContent = 'Uploading directly to YouTube…';
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', initData.uploadUrl);
    xhr.setRequestHeader('Content-Type', state.file.type || 'video/mp4');

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.min(98, Math.round((e.loaded / e.total) * 98));
        el('progressBar').style.width = `${pct}%`;
        el('progressPct').textContent = `${pct}%`;
      }
    };

    xhr.onload = async () => {
      resetUi();
      let ytData = {};
      try {
        ytData = JSON.parse(xhr.responseText || '{}');
      } catch {
        // ignore
      }

      if (xhr.status >= 200 && xhr.status < 300 && ytData.id) {
        const videoRecord = {
          id: `sh_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          createdAt: new Date().toISOString(),
          videoId: ytData.id,
          url: `https://www.youtube.com/shorts/${ytData.id}`,
          title: initData.metadata.title,
          description: initData.metadata.description,
          hashtags: initData.metadata.hashtags,
          privacyStatus: initData.metadata.privacyStatus,
          filename: initData.metadata.filename,
          fileSize: initData.metadata.fileSize,
          simulated: false,
          channelTitle: initData.metadata.channelTitle
        };

        if (state.status.storageMode === 'browser') {
          saveBrowserHistory([videoRecord, ...readBrowserHistory()]);
        } else {
          await fetch('/api/history', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(videoRecord)
          }).catch(() => {});
        }

        el('progressBar').style.width = '100%';
        el('progressPct').textContent = '100%';
        el('progressLabel').textContent = 'Published to YouTube!';
        renderPublishResult({ simulated: false, video: videoRecord });
        toast('Short published directly to your YouTube channel!', 'success');
        loadHistory();
      } else {
        el('progressWrap').classList.add('hidden');
        const msg = ytData?.error?.message || `YouTube upload failed (${xhr.status}).`;
        toast(msg, 'error');
      }
    };

    xhr.onerror = () => {
      resetUi();
      el('progressWrap').classList.add('hidden');
      toast('Network/CORS error uploading to YouTube. Check your connection and try again.', 'error');
    };

    xhr.send(state.file);
  } catch (err) {
    resetUi();
    el('progressWrap').classList.add('hidden');
    toast(err.message || 'Network error while preparing upload.', 'error');
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ---------- Status & Settings ----------

async function loadStatus() {
  try {
    const resp = await fetch('/api/status');
    const data = await resp.json();
    state.status = data;

    // Populate niches once
    const nicheSelect = el('nicheSelect');
    if (nicheSelect.options.length === 0 && Array.isArray(data.niches)) {
      data.niches.forEach((n) => {
        const opt = document.createElement('option');
        opt.value = n.id;
        opt.textContent = n.label;
        nicheSelect.appendChild(opt);
      });
    }

    // Channel status in header & preview
    const dot = el('statusDot');
    const label = el('channelLabel');
    const previewHandle = el('previewHandle');
    const previewAvatar = el('previewAvatar');

    if (data.youtubeConnected && data.channel) {
      dot.classList.add('connected');
      label.textContent = data.channel.title;
      previewHandle.textContent = data.channel.handle || data.channel.title;
      if (data.channel.avatar) {
        previewAvatar.innerHTML = `<img src="${escapeHtml(data.channel.avatar)}" alt="" />`;
      } else {
        previewAvatar.textContent = (data.channel.title || 'Y').charAt(0).toUpperCase();
      }
      el('publishBtnText').textContent = `Publish Short to ${data.channel.title}`;
      el('simulateBtn').classList.add('hidden');
      el('publishNote').textContent = 'Ready for one-click live upload to your connected YouTube channel.';
    } else if (data.youtubeConnected) {
      dot.classList.add('connected');
      label.textContent = 'YouTube Connected';
      el('publishBtnText').textContent = 'Publish Short to YouTube';
      el('simulateBtn').classList.add('hidden');
    } else {
      dot.classList.remove('connected');
      label.textContent = 'Connect YouTube';
      previewHandle.textContent = '@yourchannel';
      previewAvatar.textContent = 'Y';
      el('publishBtnText').textContent = 'Connect YouTube & Publish';
      el('simulateBtn').classList.remove('hidden');
      el('publishNote').textContent = 'Connect your YouTube channel once in Settings for live publishing, or run a local test publish.';
    }

    // AI engine status
    const aiStatus = el('aiEngineStatus');
    if (data.geminiConfigured) {
      aiStatus.innerHTML = `Engine: <strong style="color:#4ade80">Gemini 3.5 Flash-Lite Vision AI</strong> <button type="button" class="inline-link" id="enableGeminiLink">Configure</button>`;
      el('geminiStatusBadge').textContent = 'Gemini Active';
      el('geminiStatusBadge').classList.add('ok');
    } else {
      aiStatus.innerHTML = `Engine: Built-in Smart Generator <button type="button" class="inline-link" id="enableGeminiLink">Enable Gemini Vision AI</button>`;
      el('geminiStatusBadge').textContent = 'Built-in Engine';
      el('geminiStatusBadge').classList.remove('ok');
    }
    el('enableGeminiLink')?.addEventListener('click', openSettingsModal);

    // Settings modal state
    el('redirectUriText').textContent = data.googleRedirectUri || '';
    if (data.youtubeConnected) {
      el('ytStatusBadge').textContent = 'Connected';
      el('ytStatusBadge').classList.add('ok');
      el('connectedCard').classList.remove('hidden');
      el('oauthConfigArea').classList.add('hidden');
      el('connectYtBtn').classList.add('hidden');
      el('connectedTitle').textContent = data.channel?.title || 'YouTube Channel';
      el('connectedSub').textContent = formatSubs(data.channel?.subscriberCount);
      if (data.channel?.avatar) {
        el('connectedAvatar').src = data.channel.avatar;
      }
    } else {
      el('ytStatusBadge').textContent = data.oauthConfigured ? 'Ready to Connect' : 'Not Configured';
      el('ytStatusBadge').classList.remove('ok');
      el('connectedCard').classList.add('hidden');
      el('oauthConfigArea').classList.remove('hidden');
      el('connectYtBtn').classList.remove('hidden');
    }

    if (data.googleClientIdHint) {
      el('googleClientIdInput').placeholder = `Saved: ${data.googleClientIdHint}`;
    }
    if (data.geminiKeyHint) {
      el('geminiKeyInput').placeholder = `Saved: ${data.geminiKeyHint}`;
    }
  } catch (err) {
    toast('Could not load server status.', 'error');
  }
}

function openSettingsModal() {
  el('settingsModal').classList.remove('hidden');
}

function closeSettingsModal() {
  el('settingsModal').classList.add('hidden');
}

async function saveSettings({ connectAfter = false } = {}) {
  const payload = {};
  const clientId = el('googleClientIdInput').value.trim();
  const clientSecret = el('googleClientSecretInput').value.trim();
  const geminiKey = el('geminiKeyInput').value.trim();

  if (clientId) payload.googleClientId = clientId;
  if (clientSecret) payload.googleClientSecret = clientSecret;
  if (geminiKey) payload.geminiApiKey = geminiKey;

  if (Object.keys(payload).length > 0) {
    const resp = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      return toast('Failed to save settings.', 'error');
    }
    el('googleClientIdInput').value = '';
    el('googleClientSecretInput').value = '';
    el('geminiKeyInput').value = '';
    await loadStatus();
    toast('Settings saved securely!', 'success');
  }

  if (connectAfter) {
    if (!state.status.oauthConfigured) {
      return toast('Enter your Google Client ID and Client Secret first.', 'error');
    }
    window.location.href = '/api/auth/google';
  }
}

// ---------- History ----------

async function loadHistory() {
  try {
    let items = [];
    if (state.status.storageMode === 'browser') {
      items = readBrowserHistory();
    } else {
      const resp = await fetch('/api/history');
      const data = await resp.json();
      items = Array.isArray(data.items) ? data.items : [];
    }
    el('historyCount').textContent = String(items.length);

    const list = el('historyList');
    if (!items.length) {
      list.innerHTML = `<div class="history-empty">No Shorts published yet. Upload your first Short in Studio!</div>`;
      return;
    }

    list.innerHTML = items.map((item) => {
      const date = new Date(item.createdAt).toLocaleString();
      const badge = item.simulated
        ? `<span class="status-badge sim">Test Simulation</span>`
        : `<span class="status-badge ok">Live on YouTube</span>`;
      const linkBtn = !item.simulated && item.url
        ? `<a class="btn btn-secondary" href="${escapeHtml(item.url)}" target="_blank" rel="noreferrer">Watch ↗</a>`
        : '';

      return `
        <article class="history-item">
          <div>
            <h4>${escapeHtml(item.title)}</h4>
            <div class="history-meta">
              ${badge}
              <span>${escapeHtml(item.privacyStatus || 'public')}</span>
              <span>${escapeHtml(date)}</span>
              <span>${escapeHtml(item.filename || '')}</span>
            </div>
            <div class="history-tags">${escapeHtml((item.hashtags || []).join(' '))}</div>
          </div>
          <div class="history-actions">
            ${linkBtn}
            <button type="button" class="btn btn-ghost danger" data-delete-id="${escapeHtml(item.id)}">Remove</button>
          </div>
        </article>
      `;
    }).join('');

    list.querySelectorAll('[data-delete-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.getAttribute('data-delete-id');
        if (state.status.storageMode === 'browser') {
          saveBrowserHistory(readBrowserHistory().filter((item) => item.id !== id));
        } else {
          await fetch(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' });
        }
        loadHistory();
      });
    });
  } catch {
    // ignore
  }
}

// ---------- Tabs ----------

function switchTab(tab) {
  document.querySelectorAll('.nav-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.tab === tab);
  });
  document.querySelectorAll('.view').forEach((v) => {
    v.classList.toggle('active', v.id === `view-${tab}`);
  });
  if (tab === 'history') loadHistory();
}

// ---------- Event Listeners ----------

document.querySelectorAll('.nav-tab').forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});
el('backToStudioBtn').addEventListener('click', () => switchTab('studio'));

// Upload interactions
const dropzone = el('dropzone');
const videoInput = el('videoInput');

dropzone.addEventListener('click', () => videoInput.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') videoInput.click();
});
el('replaceVideoBtn').addEventListener('click', () => videoInput.click());

videoInput.addEventListener('change', (e) => {
  const file = e.target.files?.[0];
  if (file) handleVideoFile(file);
});

['dragenter', 'dragover'].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  });
});
['dragleave', 'drop'].forEach((evt) => {
  dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    dropzone.classList.remove('dragover');
  });
});
dropzone.addEventListener('drop', (e) => {
  const file = e.dataTransfer?.files?.[0];
  if (file) handleVideoFile(file);
});

// Tone pills
document.querySelectorAll('#tonePills .pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('#tonePills .pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.tone = pill.dataset.tone;
  });
});

// Niche auto-syncs category
el('nicheSelect').addEventListener('change', () => {
  const found = state.status.niches.find((n) => n.id === el('nicheSelect').value);
  if (found?.categoryId) {
    el('categorySelect').value = found.categoryId;
  }
});

// Metadata inputs
el('titleInput').addEventListener('input', () => {
  updateCountersAndPreview();
  renderSuggestions();
});
el('descInput').addEventListener('input', updateCountersAndPreview);

el('hashtagInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault();
    const raw = el('hashtagInput').value;
    raw.split(/[\s,]+/).forEach((part) => {
      const normalized = normalizeTag(part);
      if (normalized && !state.hashtags.some((h) => h.toLowerCase() === normalized.toLowerCase())) {
        state.hashtags.push(normalized);
      }
    });
    el('hashtagInput').value = '';
    renderHashtags();
  }
});

// Copy helpers
document.querySelectorAll('[data-copy]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const key = btn.dataset.copy;
    let text = '';
    if (key === 'title') text = el('titleInput').value;
    if (key === 'description') text = el('descInput').value;
    if (key === 'hashtags') text = state.hashtags.join(' ');
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${key}!`, 'success');
    } catch {
      toast('Could not copy to clipboard.', 'error');
    }
  });
});

el('copyRedirectBtn').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(el('redirectUriText').textContent);
    toast('Redirect URI copied!', 'success');
  } catch {
    toast('Could not copy URI.', 'error');
  }
});

// Buttons
el('generateBtn').addEventListener('click', generateMetadata);
el('publishBtn').addEventListener('click', () => publishShort({ simulate: false }));
el('simulateBtn').addEventListener('click', () => publishShort({ simulate: true }));
el('channelBtn').addEventListener('click', openSettingsModal);
el('settingsBtn').addEventListener('click', openSettingsModal);
el('closeSettingsBtn').addEventListener('click', closeSettingsModal);
el('settingsModal').addEventListener('click', (e) => {
  if (e.target === el('settingsModal')) closeSettingsModal();
});
el('saveSettingsBtn').addEventListener('click', () => saveSettings({ connectAfter: false }));
el('connectYtBtn').addEventListener('click', () => saveSettings({ connectAfter: true }));
el('disconnectBtn').addEventListener('click', async () => {
  await fetch('/api/auth/disconnect', { method: 'POST' });
  await loadStatus();
  toast('Disconnected YouTube channel.', 'info');
});

// Handle OAuth redirect feedback
const params = new URLSearchParams(window.location.search);
if (params.get('connected') === 'true') {
  toast('YouTube channel connected! You can now publish in one click.', 'success');
  window.history.replaceState({}, '', '/');
} else if (params.get('auth_error')) {
  toast(`Google sign-in failed: ${params.get('auth_error')}`, 'error');
  window.history.replaceState({}, '', '/');
}

// Init
renderHashtags();
loadStatus();
loadHistory();
