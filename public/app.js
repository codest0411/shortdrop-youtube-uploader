const state = {
  queue: [],
  activeId: null,
  tone: 'hype',
  hashtags: ['#Shorts', '#Viral', '#Trending'],
  tags: ['shorts', 'viral', 'trending'],
  titleSuggestions: [],
  status: {
    storageMode: 'server',
    geminiConfigured: false,
    oauthConfigured: false,
    youtubeConnected: false,
    channel: null,
    channels: [],
    googleRedirectUri: 'http://localhost:3000/api/auth/google/callback',
    niches: []
  },
  selectedChannelIds: new Set(),
  analyticsData: null,
  isLoadingAnalytics: false,
  isGenerating: false,
  isBatchGenerating: false,
  isPublishing: false,
  isQueuePublishing: false,
  stopQueueRequested: false,
  retryNowRequested: false
};

const el = (id) => document.getElementById(id);
const BROWSER_HISTORY_KEY = 'shortdrop_history_v1';

function uid() {
  return `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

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
  }, 3800);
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

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getActiveItem() {
  return state.queue.find((item) => item.id === state.activeId) || null;
}

// ---------- Sync Form <-> Active Queue Item ----------

function saveActiveItemFromForm() {
  const item = getActiveItem();
  if (!item) return;
  item.title = el('titleInput').value;
  item.description = el('descInput').value;
  item.hashtags = [...state.hashtags];
  item.tags = [...state.tags];
  item.titleSuggestions = [...state.titleSuggestions];
  item.niche = el('nicheSelect').value || 'general';
  item.tone = state.tone;
  item.topic = el('topicInput').value;
  item.notes = el('notesInput').value;
  item.privacyStatus = el('privacySelect').value;
  item.categoryId = el('categorySelect').value;
  item.madeForKids = el('kidsToggle').checked;
}

function loadItemIntoForm(item) {
  if (!item) {
    el('titleInput').value = '';
    el('descInput').value = '';
    el('topicInput').value = '';
    el('notesInput').value = '';
    state.hashtags = ['#Shorts', '#Viral', '#Trending'];
    state.tags = ['shorts', 'viral', 'trending'];
    state.titleSuggestions = [];
    renderSuggestions();
    renderHashtags();
    updateCountersAndPreview();
    return;
  }

  el('titleInput').value = item.title || '';
  el('descInput').value = item.description || '';
  el('topicInput').value = item.topic || '';
  el('notesInput').value = item.notes || '';
  if (item.niche && el('nicheSelect').querySelector(`option[value="${item.niche}"]`)) {
    el('nicheSelect').value = item.niche;
  }
  state.tone = item.tone || 'hype';
  document.querySelectorAll('#tonePills .pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.tone === state.tone);
  });
  el('privacySelect').value = item.privacyStatus || 'public';
  el('categorySelect').value = item.categoryId || '24';
  el('kidsToggle').checked = Boolean(item.madeForKids);

  state.hashtags = Array.isArray(item.hashtags) && item.hashtags.length ? [...item.hashtags] : ['#Shorts', '#Viral', '#Trending'];
  state.tags = Array.isArray(item.tags) ? [...item.tags] : [];
  state.titleSuggestions = Array.isArray(item.titleSuggestions) ? [...item.titleSuggestions] : [];

  // Update phone preview
  const videoEl = el('videoPreview');
  if (videoEl.src !== item.videoUrl) {
    videoEl.src = item.videoUrl;
  }
  updateVideoMetaStrip(item);
  renderSuggestions();
  renderHashtags();
  updateCountersAndPreview();

  // Show item's latest result/error card if any
  if (item.status === 'published' && item.videoRecord) {
    renderPublishResult({ simulated: false, video: item.videoRecord });
  } else if (item.status === 'simulated' && item.videoRecord) {
    renderPublishResult({ simulated: true, video: item.videoRecord });
  } else if (item.status === 'failed' && item.error) {
    showPublishError(item.error);
  } else {
    el('resultCard').classList.add('hidden');
  }
}

function updateVideoMetaStrip(item) {
  el('metaName').textContent = item.file.name;
  el('metaSize').textContent = formatBytes(item.file.size);

  if (item.width && item.height) {
    const isVertical = item.height >= item.width;
    const resChip = el('metaResolution');
    resChip.textContent = `${item.width}×${item.height}${isVertical ? ' (9:16 ✓)' : ' (Horizontal)'}`;
    resChip.className = `meta-chip ${isVertical ? 'good' : 'warn'}`;

    const durChip = el('metaDuration');
    durChip.textContent = formatDuration(item.duration);
    durChip.className = `meta-chip ${item.duration <= 180 ? 'good' : 'warn'}`;

    const warnings = [];
    if (!isVertical) {
      warnings.push('This video is horizontal. YouTube Shorts perform best in vertical 9:16 aspect ratio.');
    }
    if (item.duration > 180) {
      warnings.push('Videos longer than 3 minutes may not be classified as a YouTube Short.');
    }
    const warnBanner = el('videoWarning');
    if (warnings.length) {
      warnBanner.textContent = warnings.join(' ');
      warnBanner.classList.remove('hidden');
    } else {
      warnBanner.classList.add('hidden');
    }
  } else {
    el('metaResolution').textContent = 'Analyzing…';
    el('metaResolution').className = 'meta-chip';
    el('metaDuration').textContent = '—';
    el('metaDuration').className = 'meta-chip';
    el('videoWarning').classList.add('hidden');
  }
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
      saveActiveItemFromForm();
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
      saveActiveItemFromForm();
      renderSuggestions();
      updateCountersAndPreview();
      renderQueue();
    });
    list.appendChild(btn);
  });
}

// ---------- Queue Rendering ----------

function statusLabel(item) {
  switch (item.status) {
    case 'generating': return 'Generating…';
    case 'ready': return 'Ready';
    case 'queued': return 'Queued';
    case 'uploading': return `${item.progress || 0}%`;
    case 'retrying': return item.retryLabel || 'Retrying…';
    case 'published': return 'Published';
    case 'simulated': return 'Simulated';
    case 'failed': return 'Failed';
    default: return 'Draft';
  }
}

function getPendingItems() {
  return state.queue.filter((item) => item.status !== 'published' && item.status !== 'simulated');
}

function getLinkedChannels() {
  return Array.isArray(state.status.channels) ? state.status.channels : [];
}

function getSelectedChannels() {
  const linked = getLinkedChannels();
  return linked.filter((ch) => state.selectedChannelIds.has(ch.id));
}

function renderTargetChannels() {
  const linked = getLinkedChannels();
  const card = el('targetChannelsCard');
  const list = el('targetChannelsList');

  if (!linked.length) {
    card.classList.add('hidden');
    return;
  }

  card.classList.remove('hidden');
  list.innerHTML = '';

  linked.forEach((ch) => {
    const selected = state.selectedChannelIds.has(ch.id);
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = `channel-chip${selected ? ' selected' : ''}`;
    const avatarHtml = ch.avatar
      ? `<img src="${escapeHtml(ch.avatar)}" alt="" />`
      : escapeHtml((ch.title || 'Y').charAt(0).toUpperCase());
    chip.innerHTML = `
      <span class="channel-chip-avatar">${avatarHtml}</span>
      <span>${escapeHtml(ch.title)}</span>
      <span class="channel-chip-check">${selected ? '✓' : '+'}</span>
    `;
    chip.addEventListener('click', () => {
      if (state.selectedChannelIds.has(ch.id)) {
        state.selectedChannelIds.delete(ch.id);
      } else {
        state.selectedChannelIds.add(ch.id);
      }
      renderTargetChannels();
      renderQueue();
    });
    list.appendChild(chip);
  });
}

function renderLinkedChannelsInSettings() {
  const linked = getLinkedChannels();
  const list = el('linkedChannelsList');
  if (!linked.length) {
    list.classList.add('hidden');
    list.innerHTML = '';
    return;
  }

  list.classList.remove('hidden');
  list.innerHTML = linked.map((ch) => {
    const avatarSrc = ch.avatar ? escapeHtml(ch.avatar) : '';
    const avatarEl = avatarSrc
      ? `<img src="${avatarSrc}" alt="" />`
      : `<div class="channel-chip-avatar" style="width:40px;height:40px;font-size:15px;">${escapeHtml((ch.title || 'Y').charAt(0).toUpperCase())}</div>`;
    return `
      <div class="connected-card">
        <div class="connected-info">
          ${avatarEl}
          <div>
            <strong>${escapeHtml(ch.title)}</strong>
            <span>${escapeHtml(ch.handle ? `${ch.handle} • ` : '')}${escapeHtml(formatSubs(ch.subscriberCount))}</span>
          </div>
        </div>
        <button type="button" class="btn btn-ghost danger btn-sm" data-disconnect-id="${escapeHtml(ch.id)}">Disconnect</button>
      </div>
    `;
  }).join('');

  list.querySelectorAll('[data-disconnect-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.getAttribute('data-disconnect-id');
      await fetch('/api/auth/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: id })
      });
      state.selectedChannelIds.delete(id);
      await loadStatus();
      toast('Disconnected channel.', 'info');
    });
  });
}

function renderQueue() {
  const hasVideos = state.queue.length > 0;
  const hasMultiple = state.queue.length > 1;
  const pendingCount = getPendingItems().length;
  const selectedChannels = getSelectedChannels();
  const chCount = selectedChannels.length;

  el('dropzone').classList.toggle('hidden', hasVideos);
  el('previewWrapper').classList.toggle('hidden', !hasVideos);
  el('addMoreVideosBtn').classList.toggle('hidden', !hasVideos);
  el('clearQueueBtn').classList.toggle('hidden', !hasVideos);
  el('queueCard').classList.toggle('hidden', !hasVideos);
  el('queuePublishBar').classList.toggle('hidden', !hasMultiple);

  const publishedCount = state.queue.filter((i) => i.status === 'published' || i.status === 'simulated').length;
  el('queueSummary').textContent = `${state.queue.length} video${state.queue.length === 1 ? '' : 's'} • ${publishedCount} done`;

  const genAllBtn = el('generateAllBtn');
  genAllBtn.disabled = state.isBatchGenerating || state.isQueuePublishing || pendingCount === 0;
  if (!state.isBatchGenerating) {
    el('generateAllText').textContent = pendingCount > 1 ? `Auto-Generate All (${pendingCount})` : 'Auto-Generate All';
  }

  const pubQueueBtn = el('publishQueueBtn');
  const simQueueBtn = el('simulateQueueBtn');
  const stopBtn = el('stopQueueBtn');

  stopBtn.classList.toggle('hidden', !state.isQueuePublishing);
  pubQueueBtn.disabled = state.isQueuePublishing || state.isPublishing || pendingCount === 0;
  simQueueBtn.disabled = state.isQueuePublishing || state.isPublishing || pendingCount === 0;
  simQueueBtn.classList.toggle('hidden', state.status.youtubeConnected || !hasMultiple);

  if (state.status.youtubeConnected) {
    if (chCount > 1) {
      el('publishQueueBtnText').textContent = `Publish Queue (${pendingCount} × ${chCount} ch)`;
      el('publishBtnText').textContent = hasMultiple
        ? `Publish Selected to All ${chCount} Channels`
        : `Publish to All ${chCount} Channels`;
    } else if (chCount === 1) {
      el('publishQueueBtnText').textContent = `Publish Queue (${pendingCount})`;
      el('publishBtnText').textContent = hasMultiple
        ? `Publish Selected to ${selectedChannels[0].title}`
        : `Publish Short to ${selectedChannels[0].title}`;
    } else {
      el('publishQueueBtnText').textContent = `Select a Channel`;
      el('publishBtnText').textContent = 'Select at Least 1 Channel';
    }
  } else {
    el('publishQueueBtnText').textContent = `Connect & Publish Queue (${pendingCount})`;
    el('publishBtnText').textContent = hasMultiple ? 'Connect & Publish Selected' : 'Connect YouTube & Publish';
  }

  const list = el('queueList');
  list.innerHTML = '';

  state.queue.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = `queue-item${item.id === state.activeId ? ' active' : ''}`;
    row.addEventListener('click', () => {
      if (item.id === state.activeId) return;
      saveActiveItemFromForm();
      state.activeId = item.id;
      loadItemIntoForm(item);
      renderQueue();
    });

    const displayTitle = (item.title || '').trim() || item.file.name;
    const progressBar = item.status === 'uploading'
      ? `<div class="queue-mini-progress"><div style="width:${item.progress || 0}%"></div></div>`
      : '';

    row.innerHTML = `
      <div class="queue-index">${idx + 1}</div>
      <div class="queue-body">
        <div class="queue-title-line" title="${escapeHtml(displayTitle)}">${escapeHtml(displayTitle)}</div>
        <div class="queue-sub-line">
          <span>${escapeHtml(item.duration ? formatDuration(item.duration) : '—')}</span>
          <span>•</span>
          <span>${escapeHtml(formatBytes(item.file.size))}</span>
        </div>
        ${progressBar}
      </div>
      <span class="queue-status ${escapeHtml(item.status)}">${escapeHtml(statusLabel(item))}</span>
      <button type="button" class="queue-remove" aria-label="Remove video" ${item.status === 'uploading' ? 'disabled' : ''}>×</button>
    `;

    row.querySelector('.queue-remove').addEventListener('click', (e) => {
      e.stopPropagation();
      removeQueueItem(item.id);
    });

    list.appendChild(row);
  });
}

function removeQueueItem(id) {
  const idx = state.queue.findIndex((i) => i.id === id);
  if (idx === -1) return;
  const [removed] = state.queue.splice(idx, 1);
  if (removed?.videoUrl) URL.revokeObjectURL(removed.videoUrl);

  if (state.activeId === id) {
    const next = state.queue[idx] || state.queue[idx - 1] || null;
    state.activeId = next ? next.id : null;
    loadItemIntoForm(next);
  }
  renderQueue();
}

function clearQueue() {
  if (state.isQueuePublishing) {
    return toast('Stop the active upload queue before clearing.', 'info');
  }
  state.queue.forEach((item) => {
    if (item.videoUrl) URL.revokeObjectURL(item.videoUrl);
  });
  state.queue = [];
  state.activeId = null;
  el('videoPreview').removeAttribute('src');
  el('resultCard').classList.add('hidden');
  el('progressWrap').classList.add('hidden');
  loadItemIntoForm(null);
  renderQueue();
}

// ---------- Offscreen Video Metadata & Keyframe Extraction ----------

function extractFramesFromVideoEl(videoEl, count = 3) {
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
    let index = 0;

    const captureNext = () => {
      if (index >= timestamps.length) {
        return resolve(frames);
      }

      const timer = setTimeout(() => {
        index += 1;
        captureNext();
      }, 1500);

      videoEl.addEventListener('seeked', () => {
        clearTimeout(timer);
        try {
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL('image/jpeg', 0.72));
        } catch {
          // ignore decode/taint failures
        }
        index += 1;
        captureNext();
      }, { once: true });

      videoEl.currentTime = timestamps[index];
    };

    captureNext();
  });
}

function probeVideoItem(item) {
  if (item._probePromise) return item._probePromise;

  item._probePromise = new Promise((resolve) => {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.playsInline = true;
    v.src = item.videoUrl;

    const done = () => {
      v.removeAttribute('src');
      v.load();
      resolve(item);
    };

    const failTimer = setTimeout(done, 8000);

    v.onloadedmetadata = async () => {
      item.width = v.videoWidth;
      item.height = v.videoHeight;
      item.duration = v.duration;

      if (item.id === state.activeId) {
        updateVideoMetaStrip(item);
      }
      renderQueue();

      if (state.status.geminiConfigured) {
        item.frames = await extractFramesFromVideoEl(v, 3);
      }
      clearTimeout(failTimer);
      done();
    };

    v.onerror = () => {
      clearTimeout(failTimer);
      done();
    };
  });

  return item._probePromise;
}

// ---------- Adding Files ----------

async function handleVideoFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;

  saveActiveItemFromForm();

  const added = [];
  for (const file of files) {
    if (!file.type || !file.type.startsWith('video/')) {
      toast(`Skipped "${file.name}" (not a video file).`, 'error');
      continue;
    }
    if (file.size > 256 * 1024 * 1024) {
      toast(`Skipped "${file.name}" (exceeds 256 MB limit).`, 'error');
      continue;
    }

    const item = {
      id: uid(),
      file,
      videoUrl: URL.createObjectURL(file),
      duration: 0,
      width: 0,
      height: 0,
      frames: [],
      niche: el('nicheSelect').value || 'general',
      tone: state.tone,
      topic: files.length === 1 ? el('topicInput').value.trim() : '',
      notes: files.length === 1 ? el('notesInput').value.trim() : '',
      title: '',
      description: '',
      hashtags: ['#Shorts', '#Viral', '#Trending'],
      tags: ['shorts', 'viral', 'trending'],
      titleSuggestions: [],
      privacyStatus: el('privacySelect').value || 'public',
      categoryId: el('categorySelect').value || '24',
      madeForKids: el('kidsToggle').checked,
      status: 'draft',
      progress: 0,
      error: '',
      videoRecord: null
    };

    state.queue.push(item);
    added.push(item);
  }

  if (!added.length) return;

  if (!state.activeId) {
    state.activeId = added[0].id;
    loadItemIntoForm(added[0]);
  }
  renderQueue();

  // Probe dimensions, duration & frames in parallel/sequence
  for (const item of added) {
    await probeVideoItem(item);
  }

  if (added.length > 1) {
    toast(`Added ${added.length} videos to the upload queue!`, 'success');
  }

  if (el('autoGenToggle').checked) {
    if (added.length === 1) {
      generateMetadataForItem(added[0]);
    } else {
      generateAllMetadata(added);
    }
  }
}

// ---------- AI Metadata Generation (Single & Batch) ----------

async function generateMetadataForItem(item, { silent = false } = {}) {
  if (!item) return;

  // Ensure frames/metadata are extracted first
  await probeVideoItem(item);

  item.status = 'generating';
  item.error = '';
  renderQueue();

  const resp = await fetch('/api/generate-metadata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filename: item.file.name,
      topic: item.topic || '',
      niche: item.niche || el('nicheSelect').value || 'general',
      tone: item.tone || state.tone,
      notes: item.notes || '',
      duration: item.duration,
      width: item.width,
      height: item.height,
      frames: item.frames
    })
  });

  const data = await resp.json();
  if (!resp.ok) {
    item.status = 'draft';
    renderQueue();
    throw new Error(data.error || 'Generation failed');
  }

  item.titleSuggestions = Array.isArray(data.titles) ? data.titles : [data.title];
  item.title = data.title || '';
  item.description = data.description || '';
  item.hashtags = Array.isArray(data.hashtags) ? data.hashtags : ['#Shorts'];
  item.tags = Array.isArray(data.tags) ? data.tags : [];
  if (data.categoryId) item.categoryId = data.categoryId;
  item.status = 'ready';

  if (item.id === state.activeId) {
    loadItemIntoForm(item);
  }
  renderQueue();

  if (!silent) {
    if (data.warning) {
      toast(data.warning, 'error');
    } else if (data.source === 'gemini') {
      toast(`Generated viral metadata with ${data.model}!`, 'success');
    } else {
      toast('Generated viral title, description & hashtags!', 'success');
    }
  }
  return data;
}

async function generateSelectedMetadata() {
  if (state.isGenerating || state.isBatchGenerating) return;
  const active = getActiveItem();

  state.isGenerating = true;
  const btn = el('generateBtn');
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<svg class="spin" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg><span>Generating…</span>`;

  try {
    if (active) {
      saveActiveItemFromForm();
      await generateMetadataForItem(active);
    } else {
      const resp = await fetch('/api/generate-metadata', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: '',
          topic: el('topicInput').value.trim(),
          niche: el('nicheSelect').value,
          tone: state.tone,
          notes: el('notesInput').value.trim()
        })
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Generation failed');
      state.titleSuggestions = Array.isArray(data.titles) ? data.titles : [data.title];
      el('titleInput').value = data.title || '';
      el('descInput').value = data.description || '';
      state.hashtags = Array.isArray(data.hashtags) ? data.hashtags : ['#Shorts'];
      state.tags = Array.isArray(data.tags) ? data.tags : [];
      if (data.categoryId) el('categorySelect').value = data.categoryId;
      renderSuggestions();
      renderHashtags();
      updateCountersAndPreview();
      toast(data.source === 'gemini' ? `Generated with ${data.model}!` : 'Generated viral metadata!', 'success');
    }
  } catch (err) {
    toast(err.message || 'Could not generate metadata.', 'error');
  } finally {
    state.isGenerating = false;
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

async function generateAllMetadata(targetItems = null) {
  if (state.isBatchGenerating || state.isQueuePublishing) return;
  saveActiveItemFromForm();

  const items = (targetItems || getPendingItems()).filter(
    (i) => i.status !== 'published' && i.status !== 'simulated'
  );
  if (!items.length) return toast('No draft videos left to generate.', 'info');

  state.isBatchGenerating = true;
  el('generateAllBtn').disabled = true;
  el('generateBtn').disabled = true;

  let doneCount = 0;
  let failCount = 0;
  let warnedRateLimit = false;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    el('generateAllText').textContent = `Generating ${i + 1}/${items.length}…`;
    try {
      const data = await generateMetadataForItem(item, { silent: true });
      doneCount += 1;
      if (data?.rateLimited && !warnedRateLimit) {
        warnedRateLimit = true;
        toast('Gemini quota hit — finished remaining Shorts with the built-in smart generator.', 'info');
      }
      // Small pacing delay only when Gemini is active & not rate-limited
      if (i < items.length - 1 && data?.source === 'gemini') {
        await sleep(800);
      }
    } catch (err) {
      failCount += 1;
      console.warn(`Generation failed for ${item.file.name}:`, err.message);
    }
  }

  state.isBatchGenerating = false;
  el('generateBtn').disabled = false;
  renderQueue();

  if (failCount) {
    toast(`Generated metadata for ${doneCount} videos (${failCount} failed).`, 'error');
  } else {
    toast(`Auto-generated titles, descriptions & hashtags for all ${doneCount} Shorts!`, 'success');
  }
}

// ---------- History Helpers ----------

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

function renderMultiChannelResults(results) {
  const card = el('resultCard');
  const anyOk = results.some((r) => r.ok);
  const allOk = results.every((r) => r.ok);
  card.classList.remove('hidden', 'simulated', 'error');
  if (!anyOk) card.classList.add('error');
  else if (results.every((r) => r.simulated)) card.classList.add('simulated');

  const rows = results.map((r) => {
    if (r.ok && r.simulated) {
      return `
        <div class="multi-result-row">
          <div>
            <strong>${escapeHtml(r.channelTitle || 'Test Mode')}</strong>
            <span>Simulated locally</span>
          </div>
          <span class="status-badge sim">Simulated</span>
        </div>
      `;
    }
    if (r.ok) {
      return `
        <div class="multi-result-row">
          <div>
            <strong>${escapeHtml(r.video.channelTitle)}</strong>
            <span>${escapeHtml(r.video.privacyStatus)}</span>
          </div>
          <a class="result-link" href="${escapeHtml(r.video.url)}" target="_blank" rel="noreferrer">Open Short ↗</a>
        </div>
      `;
    }
    return `
      <div class="multi-result-row">
        <div>
          <strong>${escapeHtml(r.channelTitle || 'Channel')}</strong>
          <span style="color:#ff99a8;">${escapeHtml(r.error || 'Failed')}</span>
        </div>
        <span class="queue-status failed">Failed</span>
      </div>
    `;
  }).join('');

  card.innerHTML = `<div class="multi-result-list">${allOk ? '<strong>Published to all selected channels!</strong>' : '<strong>Channel Upload Summary</strong>'}${rows}</div>`;
}

// ---------- Single & Multi-Channel Queue Publishing ----------

function publishSingleItem(item, { simulate = false, labelPrefix = '', channel = null } = {}) {
  return new Promise(async (resolve) => {
    const channelId = channel?.id || '';
    const channelTitle = channel?.title || (simulate ? 'Test Mode (Not Uploaded)' : 'YouTube Channel');
    const title = (item.title || '').trim();
    if (!title) {
      item.status = 'failed';
      item.error = 'Missing title. Click Auto-Generate first.';
      renderQueue();
      return resolve({ ok: false, error: item.error, channelId, channelTitle });
    }

    item.status = 'uploading';
    item.progress = 5;
    item.error = '';
    renderQueue();

    el('progressWrap').classList.remove('hidden');
    el('progressBar').style.width = '5%';
    el('progressPct').textContent = '5%';
    el('progressLabel').textContent = simulate
      ? `${labelPrefix}Running test publish…`
      : `${labelPrefix}Preparing upload for ${channelTitle}…`;

    try {
      const initResp = await fetch('/api/publish/init', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          description: (item.description || '').trim(),
          hashtags: item.hashtags || ['#Shorts'],
          tags: item.tags || [],
          privacyStatus: item.privacyStatus || 'public',
          categoryId: item.categoryId || '24',
          madeForKids: Boolean(item.madeForKids),
          contentType: item.file.type || 'video/mp4',
          fileSize: item.file.size,
          filename: item.file.name,
          channelId,
          channelTitle,
          simulate
        })
      });

      const initData = await initResp.json().catch(() => ({}));
      if (!initResp.ok || !initData.ok) {
        const errMsg = initData.error || 'Could not start YouTube upload.';
        return resolve({
          ok: false,
          error: errMsg,
          code: initData.code,
          reason: initData.reason,
          channelId,
          channelTitle
        });
      }

      if (initData.simulated) {
        if (state.status.storageMode === 'browser') {
          saveBrowserHistory([initData.video, ...readBrowserHistory()]);
        }
        el('progressBar').style.width = '100%';
        el('progressPct').textContent = '100%';
        el('progressLabel').textContent = `${labelPrefix}Test publish complete!`;
        loadHistory();
        return resolve({ ok: true, simulated: true, video: initData.video, channelId, channelTitle });
      }

      el('progressLabel').textContent = `${labelPrefix}Uploading to ${channelTitle}…`;
      const xhr = new XMLHttpRequest();
      xhr.open('PUT', initData.uploadUrl);
      xhr.setRequestHeader('Content-Type', item.file.type || 'video/mp4');

      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
          const pct = Math.min(98, Math.round((e.loaded / e.total) * 98));
          item.progress = pct;
          el('progressBar').style.width = `${pct}%`;
          el('progressPct').textContent = `${pct}%`;
          renderQueue();
        }
      };

      xhr.onload = async () => {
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
            channelId: initData.metadata.channelId || channelId,
            channelTitle: initData.metadata.channelTitle || channelTitle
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
          el('progressLabel').textContent = `${labelPrefix}Published to ${videoRecord.channelTitle}!`;
          loadHistory();
          resolve({ ok: true, simulated: false, video: videoRecord, channelId, channelTitle: videoRecord.channelTitle });
        } else {
          const msg = `[${channelTitle}] ${ytData?.error?.message || `YouTube upload failed (${xhr.status}).`}`;
          resolve({ ok: false, error: msg, channelId, channelTitle });
        }
      };

      xhr.onerror = () => {
        resolve({ ok: false, error: `[${channelTitle}] Network/CORS error uploading to YouTube.`, channelId, channelTitle });
      };

      xhr.send(item.file);
    } catch (err) {
      resolve({ ok: false, error: `[${channelTitle}] ${err.message || 'Network error.'}`, channelId, channelTitle });
    }
  });
}

async function publishSelected({ simulate = false } = {}) {
  if (state.isPublishing || state.isQueuePublishing) return;
  const item = getActiveItem();
  if (!item) return toast('Upload a video Short first!', 'error');

  saveActiveItemFromForm();
  if (!(item.title || '').trim()) {
    el('titleInput').focus();
    return toast('Add a title or click Auto-Generate first.', 'error');
  }

  let targets = [null];
  if (!simulate) {
    if (!state.status.youtubeConnected) {
      openSettingsModal();
      return toast('Connect your YouTube channel first to publish live.', 'info');
    }
    targets = getSelectedChannels();
    if (!targets.length) {
      return toast('Select at least 1 linked YouTube channel.', 'error');
    }
  }

  state.isPublishing = true;
  el('publishBtn').disabled = true;
  el('simulateBtn').disabled = true;
  el('resultCard').classList.add('hidden');

  const results = [];
  for (let c = 0; c < targets.length; c++) {
    const ch = targets[c];
    const prefix = targets.length > 1 ? `[Ch ${c + 1}/${targets.length}] ` : '';
    const res = await publishSingleItem(item, { simulate, labelPrefix: prefix, channel: ch });
    results.push(res);
  }

  const okResults = results.filter((r) => r.ok);
  const failResults = results.filter((r) => !r.ok);

  if (okResults.length) {
    const lastOk = okResults[okResults.length - 1];
    item.status = lastOk.simulated ? 'simulated' : 'published';
    item.progress = 100;
    item.videoRecord = lastOk.video;
    item.error = failResults.length ? failResults.map((f) => f.error).join(' | ') : '';
  } else {
    item.status = 'failed';
    item.progress = 0;
    item.error = failResults[0]?.error || 'Publish failed.';
    el('progressWrap').classList.add('hidden');
  }

  state.isPublishing = false;
  el('publishBtn').disabled = false;
  el('simulateBtn').disabled = false;
  renderQueue();

  if (results.length > 1) {
    renderMultiChannelResults(results);
    toast(
      failResults.length
        ? `Published to ${okResults.length}/${results.length} channels (${failResults.length} failed).`
        : `Published Short to all ${okResults.length} linked channels!`,
      failResults.length ? 'error' : 'success'
    );
  } else if (okResults.length) {
    renderPublishResult(okResults[0]);
    toast(okResults[0].simulated ? 'Test publish saved locally!' : `Published to ${okResults[0].channelTitle}!`, 'success');
  } else {
    showPublishError(failResults[0]?.error || 'Publish failed.');
    toast(failResults[0]?.error || 'Publish failed.', 'error');
    if (failResults[0]?.code === 'OAUTH_NOT_CONFIGURED' || failResults[0]?.code === 'NOT_CONNECTED') {
      openSettingsModal();
    }
  }
}

async function waitWithQueueControls(seconds, onTick) {
  let remainingMs = seconds * 1000;
  let lastShown = -1;
  while (remainingMs > 0 && !state.stopQueueRequested && !state.retryNowRequested) {
    const secs = Math.ceil(remainingMs / 1000);
    if (secs !== lastShown) {
      lastShown = secs;
      if (onTick) onTick(secs);
    }
    await sleep(250);
    remainingMs -= 250;
  }
}

async function publishQueue({ simulate = false } = {}) {
  if (state.isQueuePublishing || state.isPublishing) return;
  saveActiveItemFromForm();

  const pending = getPendingItems();
  if (!pending.length) {
    return toast('All queued Shorts have already been published!', 'info');
  }

  let targets = [null];
  if (!simulate) {
    if (!state.status.youtubeConnected) {
      openSettingsModal();
      return toast('Connect your YouTube channel first to publish the queue.', 'info');
    }
    targets = getSelectedChannels();
    if (!targets.length) {
      return toast('Select at least 1 linked YouTube channel.', 'error');
    }
  }

  pending.forEach((item) => {
    item.status = 'queued';
    item.error = '';
    item.retryLabel = '';
    if (!Array.isArray(item.publishedChannelIds)) item.publishedChannelIds = [];
  });

  state.isQueuePublishing = true;
  state.stopQueueRequested = false;
  state.retryNowRequested = false;
  el('publishBtn').disabled = true;
  el('simulateBtn').disabled = true;
  el('retryNowBtn').classList.add('hidden');
  el('stopQueueBtn').disabled = false;
  renderQueue();

  const delaySec = Number(el('queueDelaySelect').value || 0);
  const retryUntilDone = el('queueRetryModeSelect').value !== 'skip';
  let successUploads = 0;
  let failUploads = 0;
  let stoppedForAuth = false;

  outer:
  for (let i = 0; i < pending.length; i++) {
    if (state.stopQueueRequested) {
      pending.slice(i).forEach((rest) => {
        if (rest.status === 'queued') rest.status = rest.title ? 'ready' : 'draft';
      });
      toast('Queue paused by user.', 'info');
      break;
    }

    const item = pending[i];
    state.activeId = item.id;
    loadItemIntoForm(item);
    renderQueue();

    if (!(item.title || '').trim()) {
      el('progressWrap').classList.remove('hidden');
      el('progressLabel').textContent = `[${i + 1}/${pending.length}] Auto-generating viral title…`;
      try {
        await generateMetadataForItem(item, { silent: true });
      } catch {
        // handled below
      }
    }

    const itemResults = [];
    for (let c = 0; c < targets.length; c++) {
      if (state.stopQueueRequested) break;
      const ch = targets[c];

      // Skip channels that already succeeded for this specific video on a prior run
      if (ch && item.publishedChannelIds.includes(ch.id)) {
        itemResults.push({
          ok: true,
          simulated: false,
          channelId: ch.id,
          channelTitle: ch.title,
          video: item.videoRecord || { channelTitle: ch.title, privacyStatus: item.privacyStatus, url: '' }
        });
        continue;
      }

      const basePrefix = targets.length > 1
        ? `[Video ${i + 1}/${pending.length} • Ch ${c + 1}/${targets.length}] `
        : `[${i + 1}/${pending.length}] `;

      let attempt = 0;
      let res = null;

      // Keep retrying THIS exact (video, channel) until pushed when retryUntilDone is ON
      while (!state.stopQueueRequested) {
        attempt += 1;
        const attemptTag = attempt > 1 ? `Retry #${attempt - 1} — ` : '';
        item.retryLabel = attempt > 1 ? `Retry #${attempt - 1}` : '';
        res = await publishSingleItem(item, {
          simulate,
          labelPrefix: `${basePrefix}${attemptTag}`,
          channel: ch
        });

        if (res.ok) {
          item.retryLabel = '';
          if (ch && !res.simulated && !item.publishedChannelIds.includes(ch.id)) {
            item.publishedChannelIds.push(ch.id);
          }
          break;
        }

        // Unrecoverable auth/config errors — stop immediately so user can fix in Settings
        if (res.code === 'OAUTH_NOT_CONFIGURED' || res.code === 'NOT_CONNECTED') {
          stoppedForAuth = true;
          item.status = 'failed';
          item.progress = 0;
          item.error = res.error;
          item.retryLabel = '';
          pending.slice(i + 1).forEach((rest) => {
            if (rest.status === 'queued') rest.status = rest.title ? 'ready' : 'draft';
          });
          toast(res.error || 'Channel disconnected — queue stopped.', 'error');
          openSettingsModal();
          break outer;
        }

        // Project-wide daily YouTube API quota reset only happens at midnight PT — stop cleanly instead of spamming
        if (res.reason === 'rateLimitExceeded' || res.reason === 'quotaExceeded' || /daily YouTube upload quota reached/i.test(res.error || '')) {
          stoppedForAuth = true;
          item.status = 'failed';
          item.progress = 0;
          item.error = res.error;
          item.retryLabel = '';
          showPublishError(res.error);
          pending.slice(i + 1).forEach((rest) => {
            if (rest.status === 'queued') rest.status = rest.title ? 'ready' : 'draft';
          });
          toast('Queue paused: Google Cloud daily YouTube upload quota reached (resets midnight PT / ~1:30 PM IST).', 'error');
          break outer;
        }

        if (!retryUntilDone) {
          break;
        }

        // Hold queue on THIS video/channel and retry after backoff countdown
        const isLimit = res.reason === 'uploadLimitExceeded' || /daily upload limit/i.test(res.error || '');
        const waitSec = isLimit ? 60 : Math.min(30, attempt * 5);

        item.status = 'retrying';
        item.progress = 0;
        item.error = res.error || 'Upload failed — retrying…';
        el('retryNowBtn').classList.remove('hidden');
        showPublishError(`${res.error || 'Upload failed.'} — Holding queue and retrying automatically (attempt #${attempt + 1})…`);
        if (attempt === 1) {
          toast(`Upload failed — queue stopped on "${item.title || item.file.name}" and retrying until it succeeds.`, 'error');
        }
        renderQueue();

        state.retryNowRequested = false;
        await waitWithQueueControls(waitSec, (secs) => {
          item.retryLabel = `Retry #${attempt} in ${secs}s`;
          el('progressWrap').classList.remove('hidden');
          el('progressBar').style.width = '0%';
          el('progressPct').textContent = `${secs}s`;
          el('progressLabel').textContent = `${basePrefix}Failed — retrying same video in ${secs}s (attempt #${attempt + 1})…`;
          renderQueue();
        });
        el('retryNowBtn').classList.add('hidden');

        if (state.stopQueueRequested) {
          item.status = 'failed';
          item.retryLabel = '';
          break;
        }
      }

      if (res) {
        itemResults.push(res);
        if (res.ok) {
          successUploads += 1;
        } else {
          failUploads += 1;
        }
      }

      if (state.stopQueueRequested) {
        pending.slice(i + 1).forEach((rest) => {
          if (rest.status === 'queued') rest.status = rest.title ? 'ready' : 'draft';
        });
        toast('Queue stopped. Click Publish Queue anytime to retry from this failed video.', 'info');
        break outer;
      }
    }

    const okForItem = itemResults.filter((r) => r.ok);
    const failForItem = itemResults.filter((r) => !r.ok);
    if (okForItem.length === targets.length && okForItem.length > 0) {
      const lastOk = okForItem[okForItem.length - 1];
      item.status = lastOk.simulated ? 'simulated' : 'published';
      item.progress = 100;
      item.videoRecord = lastOk.video;
      item.error = '';
    } else if (okForItem.length > 0 && !retryUntilDone) {
      const lastOk = okForItem[okForItem.length - 1];
      item.status = lastOk.simulated ? 'simulated' : 'published';
      item.progress = 100;
      item.videoRecord = lastOk.video;
      item.error = failForItem.map((f) => f.error).join(' | ');
    } else {
      item.status = 'failed';
      item.progress = 0;
      item.error = failForItem[0]?.error || 'Upload failed.';
    }

    if (targets.length > 1) renderMultiChannelResults(itemResults);
    else if (okForItem.length) renderPublishResult(okForItem[0]);
    else if (failForItem.length) showPublishError(failForItem[0].error);
    renderQueue();

    // Wait gap ONLY before moving to next video
    if (i < pending.length - 1 && delaySec > 0 && !state.stopQueueRequested) {
      await waitWithQueueControls(delaySec, (secs) => {
        el('progressLabel').textContent = `Waiting ${secs}s before next video (${i + 2}/${pending.length})…`;
      });
    }
  }

  state.isQueuePublishing = false;
  state.stopQueueRequested = false;
  state.retryNowRequested = false;
  el('retryNowBtn').classList.add('hidden');
  el('publishBtn').disabled = false;
  el('simulateBtn').disabled = false;
  renderQueue();

  if (!stoppedForAuth && !failUploads) {
    const label = simulate ? 'simulated' : 'published';
    toast(`Queue complete! ${successUploads} upload${successUploads === 1 ? '' : 's'} ${label}.`, 'success');
  } else if (!stoppedForAuth && failUploads) {
    toast(`Queue finished: ${successUploads} done, ${failUploads} failed.`, 'error');
  }
}

// ---------- Status & Settings ----------

async function loadStatus() {
  try {
    const resp = await fetch('/api/status');
    const data = await resp.json();
    state.status = data;

    const nicheSelect = el('nicheSelect');
    if (nicheSelect.options.length === 0 && Array.isArray(data.niches)) {
      data.niches.forEach((n) => {
        const opt = document.createElement('option');
        opt.value = n.id;
        opt.textContent = n.label;
        nicheSelect.appendChild(opt);
      });
    }

    const linked = getLinkedChannels();
    // Auto-select all newly linked channels on first load or when new channels appear
    linked.forEach((ch) => {
      if (!state._seenChannelIds) state._seenChannelIds = new Set();
      if (!state._seenChannelIds.has(ch.id)) {
        state._seenChannelIds.add(ch.id);
        state.selectedChannelIds.add(ch.id);
      }
    });
    // Prune disconnected IDs
    for (const id of [...state.selectedChannelIds]) {
      if (!linked.some((ch) => ch.id === id)) {
        state.selectedChannelIds.delete(id);
      }
    }

    const dot = el('statusDot');
    const label = el('channelLabel');
    const previewHandle = el('previewHandle');
    const previewAvatar = el('previewAvatar');

    if (linked.length > 0) {
      const primary = linked[0];
      dot.classList.add('connected');
      label.textContent = linked.length === 1 ? primary.title : `${linked.length} Channels`;
      previewHandle.textContent = linked.length === 1
        ? (primary.handle || primary.title)
        : `${linked.length} YouTube channels`;
      if (primary.avatar) {
        previewAvatar.innerHTML = `<img src="${escapeHtml(primary.avatar)}" alt="" />`;
      } else {
        previewAvatar.textContent = (primary.title || 'Y').charAt(0).toUpperCase();
      }
      el('simulateBtn').classList.add('hidden');
      el('publishNote').textContent = linked.length > 1
        ? 'Select channels above to cross-post in one click across all linked YouTube accounts.'
        : 'Ready for one-click uploads. Click "+ Link account" to connect more YouTube channels.';
    } else {
      dot.classList.remove('connected');
      label.textContent = 'Connect YouTube';
      previewHandle.textContent = '@yourchannel';
      previewAvatar.textContent = 'Y';
      el('simulateBtn').classList.remove('hidden');
      el('publishNote').textContent = 'Connect one or more YouTube channels in Settings for one-click cross-posting.';
    }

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

    el('redirectUriText').textContent = data.googleRedirectUri || '';
    if (linked.length > 0) {
      el('ytStatusBadge').textContent = `${linked.length} Connected`;
      el('ytStatusBadge').classList.add('ok');
      el('oauthConfigArea').classList.toggle('hidden', data.oauthConfigured);
      el('connectYtBtn').classList.remove('hidden');
      el('connectYtBtn').textContent = '+ Link Another YouTube Account';
    } else {
      el('ytStatusBadge').textContent = data.oauthConfigured ? 'Ready to Connect' : 'Not Configured';
      el('ytStatusBadge').classList.remove('ok');
      el('oauthConfigArea').classList.remove('hidden');
      el('connectYtBtn').classList.remove('hidden');
      el('connectYtBtn').textContent = 'Connect YouTube Channel';
    }

    renderLinkedChannelsInSettings();
    renderTargetChannels();

    if (data.googleClientIdHint) {
      el('googleClientIdInput').placeholder = `Saved: ${data.googleClientIdHint}`;
    }
    if (data.geminiKeyHint) {
      el('geminiKeyInput').placeholder = `Saved: ${data.geminiKeyHint}`;
    }

    renderQueue();
  } catch {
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
    if (!resp.ok) return toast('Failed to save settings.', 'error');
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
              ${item.channelTitle ? `<span class="channel-badge-sm">${escapeHtml(item.channelTitle)}</span>` : ''}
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

// ---------- Multi-Channel Analytics Dashboard ----------

function formatCompact(n) {
  const num = Number(n || 0);
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return num.toLocaleString();
}

function populateAnalyticsChannelFilter() {
  const select = el('analyticsChannelFilter');
  const prev = select.value;
  const linked = getLinkedChannels();
  select.innerHTML = `<option value="">All Linked Channels</option>` +
    linked.map((ch) => `<option value="${escapeHtml(ch.id)}">${escapeHtml(ch.title)}</option>`).join('');
  if (linked.some((ch) => ch.id === prev)) {
    select.value = prev;
  }
}

function sortAnalyticsVideos(videos, mode) {
  const copy = [...videos];
  switch (mode) {
    case 'likes': return copy.sort((a, b) => b.likes - a.likes);
    case 'comments': return copy.sort((a, b) => b.comments - a.comments);
    case 'engagement': return copy.sort((a, b) => b.engagementRate - a.engagementRate);
    case 'newest': return copy.sort((a, b) => new Date(b.publishedAt || 0) - new Date(a.publishedAt || 0));
    default: return copy.sort((a, b) => b.views - a.views);
  }
}

function renderAnalytics() {
  const data = state.analyticsData;
  const empty = el('analyticsEmpty');
  const kpiGrid = el('kpiGrid');
  const breakdownSec = el('channelBreakdownSection');
  const chartSec = el('topChartSection');
  const tableSec = el('videosTableSection');

  if (!data || !data.channels || !data.channels.length) {
    empty.classList.remove('hidden');
    empty.textContent = 'Connect at least one YouTube channel in Settings to view live channel & Shorts analytics.';
    kpiGrid.classList.add('hidden');
    breakdownSec.classList.add('hidden');
    chartSec.classList.add('hidden');
    tableSec.classList.add('hidden');
    return;
  }

  empty.classList.add('hidden');
  kpiGrid.classList.remove('hidden');
  breakdownSec.classList.remove('hidden');

  const t = data.totals;
  el('kpiViews').textContent = formatCompact(t.totalViews);
  el('kpiViewsSub').textContent = `Across ${t.channels} channel${t.channels === 1 ? '' : 's'}`;
  el('kpiSubs').textContent = formatCompact(t.subscribers);
  el('kpiSubsSub').textContent = `${t.subscribers.toLocaleString()} total subscribers`;
  el('kpiEngagement').textContent = `${t.engagementRate}%`;
  el('kpiLikesSub').textContent = `${formatCompact(t.recentLikes)} likes • ${formatCompact(t.recentComments)} comments`;
  el('kpiVideos').textContent = t.totalVideos.toLocaleString();
  const avgViews = data.videos.length ? Math.round(t.recentViews / data.videos.length) : 0;
  el('kpiAvgSub').textContent = `Avg ${formatCompact(avgViews)} views / recent video`;

  el('analyticsUpdated').textContent = `Updated ${new Date(data.updatedAt).toLocaleTimeString()} • Showing latest up to 25 uploads per channel`;

  // Channel Breakdown cards
  const chGrid = el('channelStatsGrid');
  chGrid.innerHTML = data.channels.map((ch) => {
    const avatarHtml = ch.avatar
      ? `<img src="${escapeHtml(ch.avatar)}" alt="" />`
      : `<div class="channel-stat-avatar">${escapeHtml((ch.title || 'Y').charAt(0).toUpperCase())}</div>`;
    const errHtml = ch.error
      ? `<div class="warning-banner" style="padding:8px 10px;font-size:11.5px;">${escapeHtml(ch.error)}</div>`
      : '';
    return `
      <div class="channel-stat-card${ch.error ? ' has-error' : ''}">
        <div class="channel-stat-top">
          <div class="channel-stat-id">
            ${avatarHtml}
            <div style="min-width:0;">
              <strong>${escapeHtml(ch.title)}</strong>
              <span>${escapeHtml(ch.handle || 'YouTube Channel')}</span>
            </div>
          </div>
          <a class="mini-copy" href="${escapeHtml(ch.url)}" target="_blank" rel="noreferrer" style="text-decoration:none;">Open ↗</a>
        </div>
        ${errHtml}
        <div class="channel-mini-kpis">
          <div class="channel-mini-kpi"><strong>${formatCompact(ch.subscriberCount)}</strong><span>Subs</span></div>
          <div class="channel-mini-kpi"><strong>${formatCompact(ch.viewCount)}</strong><span>Views</span></div>
          <div class="channel-mini-kpi"><strong>${formatCompact(ch.videoCount)}</strong><span>Videos</span></div>
          <div class="channel-mini-kpi"><strong>${ch.engagementRate}%</strong><span>Engage</span></div>
        </div>
      </div>
    `;
  }).join('');

  // Videos & Top Chart
  const videos = sortAnalyticsVideos(data.videos || [], el('analyticsSortSelect').value);
  if (!videos.length) {
    chartSec.classList.add('hidden');
    tableSec.classList.remove('hidden');
    el('analyticsVideoCount').textContent = '0 videos';
    el('analyticsVideoList').innerHTML = `<div class="history-empty">No uploaded videos found yet on the selected channel(s). Publish your first Short in Studio!</div>`;
    return;
  }

  chartSec.classList.remove('hidden');
  tableSec.classList.remove('hidden');
  el('analyticsVideoCount').textContent = `${videos.length} video${videos.length === 1 ? '' : 's'}`;

  const topSix = [...videos].sort((a, b) => b.views - a.views).slice(0, 6);
  const maxViews = Math.max(1, ...topSix.map((v) => v.views));
  el('topBarsCard').innerHTML = topSix.map((v) => {
    const pct = Math.max(v.views > 0 ? 4 : 0, Math.round((v.views / maxViews) * 100));
    return `
      <div class="bar-row" title="${escapeHtml(`${v.title} — ${v.views.toLocaleString()} views`)}">
        <div class="bar-meta">
          <span class="bar-title">${escapeHtml(v.title)} <span style="color:var(--text-muted);font-weight:400;">(${escapeHtml(v.channelTitle)})</span></span>
          <span class="bar-val">${formatCompact(v.views)} views</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
      </div>
    `;
  }).join('');

  el('analyticsVideoList').innerHTML = videos.map((v) => {
    const date = v.publishedAt ? new Date(v.publishedAt).toLocaleDateString() : '';
    const typeBadge = v.isShort
      ? `<span class="status-badge sim">Short • ${escapeHtml(formatDuration(v.durationSec))}</span>`
      : `<span class="channel-badge-sm">${escapeHtml(formatDuration(v.durationSec))}</span>`;
    return `
      <article class="analytics-video-row">
        <img class="analytics-thumb" src="${escapeHtml(v.thumbnail)}" alt="" loading="lazy" />
        <div class="analytics-video-info">
          <h4 title="${escapeHtml(v.title)}">${escapeHtml(v.title)}</h4>
          <div class="history-meta" style="margin-bottom:0;">
            <span class="channel-badge-sm">${escapeHtml(v.channelTitle)}</span>
            ${typeBadge}
            <span>${escapeHtml(v.privacyStatus)}</span>
            <span>${escapeHtml(date)}</span>
          </div>
        </div>
        <div class="analytics-video-metrics">
          <div class="metric-pill"><strong>${formatCompact(v.views)}</strong><span>Views</span></div>
          <div class="metric-pill"><strong>${formatCompact(v.likes)}</strong><span>Likes</span></div>
          <div class="metric-pill"><strong>${formatCompact(v.comments)}</strong><span>Comments</span></div>
          <div class="metric-pill"><strong>${v.engagementRate}%</strong><span>Engage</span></div>
        </div>
        <a class="btn btn-secondary btn-sm" href="${escapeHtml(v.url)}" target="_blank" rel="noreferrer">Watch ↗</a>
      </article>
    `;
  }).join('');
}

async function loadAnalytics() {
  if (state.isLoadingAnalytics) return;
  populateAnalyticsChannelFilter();

  if (!getLinkedChannels().length) {
    state.analyticsData = { channels: [], videos: [], totals: {} };
    renderAnalytics();
    return;
  }

  state.isLoadingAnalytics = true;
  const btn = el('refreshAnalyticsBtn');
  const orig = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<svg class="spin" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg><span>Loading…</span>`;

  try {
    const channelId = el('analyticsChannelFilter').value;
    const qs = channelId ? `?channelId=${encodeURIComponent(channelId)}` : '';
    const resp = await fetch(`/api/analytics${qs}`);
    const data = await resp.json();
    if (!resp.ok || !data.ok) throw new Error(data.error || 'Could not load analytics.');
    state.analyticsData = data;
    renderAnalytics();
  } catch (err) {
    toast(err.message || 'Could not load analytics.', 'error');
    el('analyticsEmpty').classList.remove('hidden');
    el('analyticsEmpty').textContent = err.message || 'Could not load analytics.';
  } finally {
    state.isLoadingAnalytics = false;
    btn.disabled = false;
    btn.innerHTML = orig;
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
  if (tab === 'analytics') loadAnalytics();
}

// ---------- Event Listeners ----------

document.querySelectorAll('.nav-tab').forEach((tab) => {
  tab.addEventListener('click', () => switchTab(tab.dataset.tab));
});
el('backToStudioBtn').addEventListener('click', () => switchTab('studio'));

const dropzone = el('dropzone');
const videoInput = el('videoInput');

dropzone.addEventListener('click', () => videoInput.click());
dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') videoInput.click();
});
el('addMoreVideosBtn').addEventListener('click', () => videoInput.click());
el('clearQueueBtn').addEventListener('click', clearQueue);

videoInput.addEventListener('change', (e) => {
  if (e.target.files?.length) {
    handleVideoFiles(e.target.files);
    videoInput.value = '';
  }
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
  if (e.dataTransfer?.files?.length) {
    handleVideoFiles(e.dataTransfer.files);
  }
});

// Keep active queue item synced with every form edit
el('titleInput').addEventListener('input', () => {
  saveActiveItemFromForm();
  updateCountersAndPreview();
  renderSuggestions();
  renderQueue();
});
el('descInput').addEventListener('input', () => {
  saveActiveItemFromForm();
  updateCountersAndPreview();
});
el('topicInput').addEventListener('input', saveActiveItemFromForm);
el('notesInput').addEventListener('input', saveActiveItemFromForm);
el('privacySelect').addEventListener('change', saveActiveItemFromForm);
el('categorySelect').addEventListener('change', saveActiveItemFromForm);
el('kidsToggle').addEventListener('change', saveActiveItemFromForm);

document.querySelectorAll('#tonePills .pill').forEach((pill) => {
  pill.addEventListener('click', () => {
    document.querySelectorAll('#tonePills .pill').forEach((p) => p.classList.remove('active'));
    pill.classList.add('active');
    state.tone = pill.dataset.tone;
    saveActiveItemFromForm();
  });
});

el('nicheSelect').addEventListener('change', () => {
  const found = state.status.niches.find((n) => n.id === el('nicheSelect').value);
  if (found?.categoryId) {
    el('categorySelect').value = found.categoryId;
  }
  saveActiveItemFromForm();
});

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
    saveActiveItemFromForm();
    renderHashtags();
  }
});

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

el('generateBtn').addEventListener('click', generateSelectedMetadata);
el('generateAllBtn').addEventListener('click', () => generateAllMetadata());
el('publishBtn').addEventListener('click', () => publishSelected({ simulate: false }));
el('simulateBtn').addEventListener('click', () => publishSelected({ simulate: true }));
el('publishQueueBtn').addEventListener('click', () => publishQueue({ simulate: false }));
el('simulateQueueBtn').addEventListener('click', () => publishQueue({ simulate: true }));
el('retryNowBtn').addEventListener('click', () => {
  state.retryNowRequested = true;
  el('retryNowBtn').classList.add('hidden');
});
el('stopQueueBtn').addEventListener('click', () => {
  state.stopQueueRequested = true;
  el('stopQueueBtn').disabled = true;
  el('retryNowBtn').classList.add('hidden');
  toast('Stopping queue…', 'info');
});

el('refreshAnalyticsBtn').addEventListener('click', loadAnalytics);
el('analyticsChannelFilter').addEventListener('change', loadAnalytics);
el('analyticsSortSelect').addEventListener('change', renderAnalytics);

el('selectAllChannelsBtn').addEventListener('click', () => {
  getLinkedChannels().forEach((ch) => state.selectedChannelIds.add(ch.id));
  renderTargetChannels();
  renderQueue();
});
el('selectNoneChannelsBtn').addEventListener('click', () => {
  state.selectedChannelIds.clear();
  renderTargetChannels();
  renderQueue();
});
el('quickAddChannelBtn').addEventListener('click', () => {
  if (!state.status.oauthConfigured) return openSettingsModal();
  window.location.href = '/api/auth/google';
});

el('channelBtn').addEventListener('click', openSettingsModal);
el('settingsBtn').addEventListener('click', openSettingsModal);
el('closeSettingsBtn').addEventListener('click', closeSettingsModal);
el('settingsModal').addEventListener('click', (e) => {
  if (e.target === el('settingsModal')) closeSettingsModal();
});
el('saveSettingsBtn').addEventListener('click', () => saveSettings({ connectAfter: false }));
el('connectYtBtn').addEventListener('click', () => saveSettings({ connectAfter: true }));

// Handle OAuth redirect feedback
const params = new URLSearchParams(window.location.search);
if (params.get('connected') === 'true') {
  const chName = params.get('channel');
  toast(chName ? `Linked "${chName}"! You can link more accounts anytime.` : 'YouTube channel linked!', 'success');
  window.history.replaceState({}, '', '/');
} else if (params.get('auth_error')) {
  toast(`Google sign-in failed: ${params.get('auth_error')}`, 'error');
  window.history.replaceState({}, '', '/');
}

// Init
renderHashtags();
loadStatus();
loadHistory();
