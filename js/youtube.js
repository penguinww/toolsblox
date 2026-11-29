/* ==========================================================================
   ToolsBlox YouTube Video Downloader (Gallery) & Thumbnail Inspector
   URL parser, oEmbed + backend API integration, HD thumbnail saver, deep-links
   ========================================================================== */

(function () {
  'use strict';

  const BACKEND_STORAGE_KEY = 'toolsblox_yt_backend_url';
  const DEFAULT_CLOUD_BACKEND = 'https://toolsblox.onrender.com';

  const FORMATS = [
    {
      id: 'mp4-1080',
      label: 'MP4 · 1080p Full HD',
      desc: 'H.264 + AAC · Gallery-Ready Container (iOS / Android / Desktop)',
      badge: 'GALLERY BEST',
      ext: 'mp4',
      ytDlpArgs: '-f "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/mp4" --merge-output-format mp4'
    },
    {
      id: 'mp4-720',
      label: 'MP4 · 720p Mobile Gallery',
      desc: 'Compact H.264 Stream · Fastest Save to Camera Roll / Photos',
      badge: 'FAST MOBILE',
      ext: 'mp4',
      ytDlpArgs: '-f "best[height<=720][ext=mp4]/mp4"'
    },
    {
      id: 'mp4-4k',
      label: 'MP4 · 4K UHD (2160p)',
      desc: 'High-Bitrate Master Video + AAC Audio Merge',
      badge: '2160P UHD',
      ext: 'mp4',
      ytDlpArgs: '-f "bestvideo[height<=2160][ext=mp4]+bestaudio[ext=m4a]/bestvideo+bestaudio" --merge-output-format mp4'
    },
    {
      id: 'mp3-320',
      label: 'MP3 · 320kbps Audio',
      desc: 'Studio-Grade Extracted Stereo Audio Track',
      badge: 'AUDIO ONLY',
      ext: 'mp3',
      ytDlpArgs: '-x --audio-format mp3 --audio-quality 0'
    },
    {
      id: 'srt-en',
      label: 'SRT · Captions & Subtitles',
      desc: 'Timecoded SubRip (.srt) Transcript Package',
      badge: 'SUBTITLES',
      ext: 'srt',
      ytDlpArgs: '--write-auto-sub --sub-lang en --convert-subs srt --skip-download'
    }
  ];

  function extractYouTubeId(raw) {
    if (!raw) return null;
    const str = raw.trim();
    if (/^[a-zA-Z0-9_-]{11}$/.test(str)) return str;

    try {
      const normalized = /^https?:\/\//i.test(str) ? str : 'https://' + str;
      const url = new URL(normalized);
      const host = url.hostname.replace(/^www\./, '').toLowerCase();

      if (host === 'youtu.be') {
        const seg = url.pathname.split('/').filter(Boolean)[0];
        if (seg && /^[a-zA-Z0-9_-]{11}$/.test(seg)) return seg;
      }

      if (host.endsWith('youtube.com') || host === 'youtube-nocookie.com') {
        const vParam = url.searchParams.get('v');
        if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;

        const parts = url.pathname.split('/').filter(Boolean);
        if (parts.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(parts[0])) {
          if (/^[a-zA-Z0-9_-]{11}$/.test(parts[1])) return parts[1];
        }
      }
    } catch {
      // Fallback regex
    }

    const match = str.match(/(?:v=|\/shorts\/|\/embed\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
    return match ? match[1] : null;
  }

  function parseFilenameFromDisposition(header, fallback) {
    if (!header) return fallback;
    const m = header.match(/filename="?([^";\n]+)"?/i);
    return m && m[1] ? m[1] : fallback;
  }

  function friendlyServerError(code, fallbackMessage) {
    if (code === 'YOUTUBE_BLOCKED') {
      return 'YouTube blocked this download from the server — try another video or try again later.';
    }
    if (code === 'VIDEO_UNAVAILABLE') {
      return 'This YouTube video is unavailable, private, or region-restricted.';
    }
    if (code === 'CAPTIONS_UNAVAILABLE') {
      return 'No English captions were found for this video.';
    }
    if (code === 'YT_DLP_MISSING') {
      return 'The media server does not have yt-dlp installed.';
    }
    return fallbackMessage || 'Download failed on the media server — try another format or try again later.';
  }

  document.addEventListener('DOMContentLoaded', () => {
    const TB = window.ToolsBlox;
    if (!TB) return;

    TB.recordRecentTool('yt-video');

    const urlInput = document.getElementById('yt-url-input');
    const pasteBtn = document.getElementById('btn-yt-paste');
    const inspectBtn = document.getElementById('btn-yt-inspect');
    const shareBtn = document.getElementById('btn-yt-share');
    const tickerEl = document.getElementById('yt-progress');
    const engineBadge = document.getElementById('yt-engine-badge');
    const resultsWrap = document.getElementById('yt-results');
    const emptyWrap = document.getElementById('yt-empty');

    const previewImg = document.getElementById('yt-preview-img');
    const previewResPill = document.getElementById('yt-res-pill');
    const thumbGrid = document.getElementById('yt-thumb-variants');

    const metaTitle = document.getElementById('yt-meta-title');
    const metaChannel = document.getElementById('yt-meta-channel');
    const metaId = document.getElementById('yt-meta-id');
    const metaType = document.getElementById('yt-meta-type');
    const metaDuration = document.getElementById('yt-meta-duration');
    const metaRatio = document.getElementById('yt-meta-ratio');

    const formatListEl = document.getElementById('yt-format-list');
    const downloadPrimaryBtn = document.getElementById('btn-yt-download-gallery');
    const dlLoaderBox = document.getElementById('yt-download-loader');
    const dlStatusText = document.getElementById('yt-dl-status-text');
    const dlSubText = document.getElementById('yt-dl-subtext');
    const dlTimerEl = document.getElementById('yt-dl-timer');
    const dlBarEl = document.getElementById('yt-dl-bar');
    const dlCancelBtn = document.getElementById('btn-yt-cancel-download');
    const downloadThumbBtn = document.getElementById('btn-yt-download-thumb');
    const exportJsonBtn = document.getElementById('btn-yt-export-json');
    const copyCliBtn = document.getElementById('btn-yt-copy-cli');
    const cliPreviewEl = document.getElementById('yt-cli-cmd');
    const backendInput = document.getElementById('yt-backend-input');
    const backendSaveBtn = document.getElementById('btn-yt-save-backend');
    const galleryNoteEl = document.getElementById('yt-gallery-note');

    let state = {
      videoId: null,
      canonicalUrl: '',
      isShorts: false,
      title: '',
      author: '',
      authorUrl: '',
      durationText: '—',
      aspectRatio: '16:9',
      selectedThumb: 'maxresdefault',
      selectedFormat: 'mp4-1080',
      backendOnline: false,
      ytDlpAvailable: false,
      downloading: false,
      abortController: null,
      timerHandle: null,
      dlStartTs: 0,
      dlPhase: 'connecting',
      dlBytes: 0,
      backendBase: localStorage.getItem(BACKEND_STORAGE_KEY) || '',
      resolvedApiBase: ''
    };

    if (backendInput) backendInput.value = state.backendBase;

    function getCandidateBases() {
      const candidates = [];
      if (state.backendBase) {
        candidates.push(state.backendBase.replace(/\/$/, ''));
        return candidates;
      }
      if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        candidates.push(window.location.origin);
      }
      if (window.location.origin !== DEFAULT_CLOUD_BACKEND) {
        candidates.push(DEFAULT_CLOUD_BACKEND);
      }
      return candidates;
    }

    function getApiBase() {
      if (state.resolvedApiBase) return state.resolvedApiBase;
      const list = getCandidateBases();
      return list[0] || '';
    }

    async function probeSingleBase(base, timeoutMs) {
      const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error('offline');
      const info = await res.json();
      if (!info || !info.ok) throw new Error('invalid health payload');
      return info;
    }

    async function probeBackend() {
      if (engineBadge) {
        engineBadge.className = 'badge';
        engineBadge.innerHTML = '<span class="tb-spinner" style="width:10px;height:10px;border-width:1.5px;" aria-hidden="true"></span>WAKING MEDIA ENGINE...';
      }
      const candidates = getCandidateBases();
      if (!candidates.length) {
        state.resolvedApiBase = '';
        updateEngineBadge(false, false);
        return false;
      }

      for (const base of candidates) {
        const isRemoteCloud = base === DEFAULT_CLOUD_BACKEND && window.location.origin !== DEFAULT_CLOUD_BACKEND;
        try {
          // Render free tier can take 15-45s to wake from sleep
          const info = await probeSingleBase(base, isRemoteCloud ? 50000 : 2500);
          state.resolvedApiBase = base;
          state.backendOnline = Boolean(info.ok);
          state.ytDlpAvailable = Boolean(info.ytDlp);
          updateEngineBadge(state.backendOnline, state.ytDlpAvailable);
          return state.backendOnline && state.ytDlpAvailable;
        } catch {
          // Try next candidate
        }
      }

      state.resolvedApiBase = '';
      state.backendOnline = false;
      state.ytDlpAvailable = false;
      updateEngineBadge(false, false);
      return false;
    }

    function updateEngineBadge(online, hasYtDlp) {
      if (!engineBadge) return;
      if (online && hasYtDlp) {
        engineBadge.className = 'badge badge-ok';
        engineBadge.innerHTML = '<span class="status-dot"></span>MEDIA ENGINE: DIRECT GALLERY DOWNLOAD READY';
      } else if (online) {
        engineBadge.className = 'badge badge-warn';
        engineBadge.innerHTML = '<span class="status-dot"></span>LOCAL SERVER ONLINE · INSTALL YT-DLP FOR MP4';
      } else {
        engineBadge.className = 'badge';
        engineBadge.innerHTML = '<span class="status-dot"></span>STATIC CLIENT MODE · THUMBNAIL + CLI READY';
      }
      updateGalleryCallout();
    }

    function updateGalleryCallout() {
      if (!galleryNoteEl) return;
      if (state.backendOnline && state.ytDlpAvailable) {
        galleryNoteEl.innerHTML =
          '<strong>Direct Gallery Save Active:</strong> Clicking the Vermilion button streams the real video directly as a browser download into your device Downloads / Camera Roll (with iOS &amp; Android Web Share support where available).';
      } else {
        galleryNoteEl.innerHTML =
          '<strong>Browser Sandbox Note:</strong> Browsers block cross-origin YouTube media streams in static HTML mode. Run <code class="mono">node server.js</code> with <code class="mono">yt-dlp</code> installed for direct 1-click MP4 gallery downloads—or save HD thumbnails, SRT templates, JSON metadata &amp; copy the pre-built <code class="mono">yt-dlp</code> command below.';
      }
    }

    function renderFormats() {
      if (!formatListEl) return;
      formatListEl.innerHTML = FORMATS.map((f) => {
        const sel = f.id === state.selectedFormat;
        return `
          <button type="button" class="format-option${sel ? ' selected' : ''}" data-format="${f.id}">
            <span class="format-radio" aria-hidden="true"></span>
            <div style="text-align:left;">
              <div class="format-name">${f.label}</div>
              <div class="format-desc">${f.desc}</div>
            </div>
            <span class="badge${sel ? ' badge-accent' : ''}">${f.badge}</span>
          </button>`;
      }).join('');
      updateActionLabels();
    }

    function updateActionLabels() {
      const fmt = FORMATS.find((f) => f.id === state.selectedFormat) || FORMATS[0];
      if (downloadPrimaryBtn && !state.downloading) {
        if (fmt.ext === 'mp4') {
          downloadPrimaryBtn.textContent = `Download ${fmt.label.split('·')[1].trim()} to Gallery`;
        } else if (fmt.ext === 'mp3') {
          downloadPrimaryBtn.textContent = 'Download MP3 (320kbps)';
        } else {
          downloadPrimaryBtn.textContent = 'Download SRT Captions';
        }
      }
      if (cliPreviewEl && state.videoId) {
        cliPreviewEl.textContent = `yt-dlp ${fmt.ytDlpArgs} -o "%(title)s.%(ext)s" "${state.canonicalUrl}"`;
      }
    }

    function thumbUrl(videoId, variant) {
      return `https://i.ytimg.com/vi/${videoId}/${variant}.jpg`;
    }

    function renderThumbnails() {
      if (!state.videoId) return;
      const variants = [
        { key: 'maxresdefault', label: 'MAXRES', dim: '1280×720' },
        { key: 'sddefault', label: 'STANDARD', dim: '640×480' },
        { key: 'hqdefault', label: 'HIGH HQ', dim: '480×360' }
      ];

      if (previewImg) {
        previewImg.src = thumbUrl(state.videoId, state.selectedThumb);
        previewImg.onerror = () => {
          if (state.selectedThumb === 'maxresdefault') {
            state.selectedThumb = 'hqdefault';
            previewImg.src = thumbUrl(state.videoId, 'hqdefault');
            if (previewResPill) previewResPill.textContent = 'HQDEFAULT · 480×360 (FALLBACK)';
          }
        };
      }
      const activeVar = variants.find((v) => v.key === state.selectedThumb) || variants[0];
      if (previewResPill) previewResPill.textContent = `${activeVar.label} · ${activeVar.dim}`;

      if (thumbGrid) {
        thumbGrid.innerHTML = variants
          .map(
            (v) => `
          <div class="thumb-card${v.key === state.selectedThumb ? ' active' : ''}" data-thumb="${v.key}">
            <img src="${thumbUrl(state.videoId, v.key)}" alt="${v.label} thumbnail preview" loading="lazy" />
            <div class="thumb-card-meta">
              <span>${v.label}</span>
              <span style="color:var(--ink-muted);">${v.dim}</span>
            </div>
          </div>`
          )
          .join('');
      }
    }

    async function fetchMetadata(videoId, canonicalUrl) {
      const base = getApiBase();
      if (state.backendOnline && base) {
        try {
          const res = await fetch(`${base}/api/yt/info?url=${encodeURIComponent(canonicalUrl)}`);
          if (res.ok) {
            const data = await res.json();
            if (data && data.title) {
              return {
                title: data.title,
                author: data.uploader || data.channel || 'YouTube Creator',
                authorUrl: data.channel_url || `https://www.youtube.com/watch?v=${videoId}`,
                durationText: data.duration_string || formatDuration(data.duration),
                aspectRatio: data.height > data.width ? '9:16 (Vertical)' : '16:9 (Widescreen)'
              };
            }
          }
        } catch {
          // Fall through to oEmbed
        }
      }

      try {
        const res = await fetch(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`,
          { signal: AbortSignal.timeout(4500) }
        );
        if (res.ok) {
          const oe = await res.json();
          const ratio =
            oe.width && oe.height
              ? oe.height > oe.width
                ? '9:16 (Shorts)'
                : `${oe.width}×${oe.height} (16:9)`
              : '16:9';
          return {
            title: oe.title || `YouTube Video (${videoId})`,
            author: oe.author_name || 'YouTube Channel',
            authorUrl: oe.author_url || canonicalUrl,
            durationText: state.isShorts ? '≤ 01:00 (Short)' : 'Available on stream',
            aspectRatio: ratio
          };
        }
      } catch {
        // Offline / CORS fallback
      }

      return {
        title: `YouTube Video — ${videoId}`,
        author: 'Metadata parsed locally',
        authorUrl: canonicalUrl,
        durationText: state.isShorts ? 'Shorts Clip' : 'Standard Stream',
        aspectRatio: state.isShorts ? '9:16' : '16:9'
      };
    }

    function formatDuration(sec) {
      if (!sec || isNaN(sec)) return '—';
      const s = Math.floor(sec % 60);
      const m = Math.floor((sec / 60) % 60);
      const h = Math.floor(sec / 3600);
      if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }

    async function inspectUrl(rawValue) {
      const val = (rawValue !== undefined ? rawValue : urlInput.value).trim();
      const videoId = extractYouTubeId(val);
      if (!videoId) {
        TB.toast('Invalid YouTube URL. Paste a watch, youtu.be, or Shorts link.', 'err');
        urlInput.focus();
        return;
      }

      const isShorts = /\/shorts\//i.test(val);
      const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;

      TB.runMonospaceProgress(
        tickerEl,
        [
          { pct: 24, label: `VALIDATED VIDEO ID: ${videoId}`, delay: 80 },
          { pct: 58, label: 'QUERYING OEMBED METADATA & THUMBNAIL CDN...', delay: 110 },
          { pct: 86, label: 'MAPPING MP4 / MP3 / SRT FORMAT PROFILES...', delay: 90 },
          { pct: 100, label: 'READY FOR GALLERY DOWNLOAD', delay: 70 }
        ],
        async () => {
          state.videoId = videoId;
          state.canonicalUrl = canonicalUrl;
          state.isShorts = isShorts;
          state.selectedThumb = 'maxresdefault';

          const meta = await fetchMetadata(videoId, canonicalUrl);
          state.title = meta.title;
          state.author = meta.author;
          state.authorUrl = meta.authorUrl;
          state.durationText = meta.durationText;
          state.aspectRatio = meta.aspectRatio;

          if (emptyWrap) emptyWrap.style.display = 'none';
          if (resultsWrap) resultsWrap.style.display = 'block';

          if (metaTitle) metaTitle.textContent = state.title;
          if (metaChannel) metaChannel.textContent = state.author;
          if (metaId) metaId.textContent = state.videoId;
          if (metaType) metaType.textContent = state.isShorts ? 'YOUTUBE SHORT' : 'STANDARD VIDEO';
          if (metaDuration) metaDuration.textContent = state.durationText;
          if (metaRatio) metaRatio.textContent = state.aspectRatio;

          renderThumbnails();
          renderFormats();
          updateActionLabels();

          TB.recordTelemetry({ assetsInspected: 1, linksFormatted: 1 });
          TB.toast(`Parsed YouTube ID: ${videoId}`, 'ok');
        }
      );
    }

    function updateDownloadLoader(phase, statusLabel, subLabel, pct) {
      state.dlPhase = phase;
      if (dlStatusText && statusLabel) dlStatusText.textContent = statusLabel;
      if (dlSubText && subLabel) dlSubText.textContent = subLabel;
      if (downloadPrimaryBtn && statusLabel) {
        downloadPrimaryBtn.innerHTML = `<span class="tb-spinner tb-spinner-light" aria-hidden="true"></span><span>${TB.escapeHtml(statusLabel)}</span>`;
      }
      if (dlBarEl) {
        if (typeof pct === 'number' && pct >= 0 && pct <= 100) {
          dlBarEl.classList.remove('indeterminate');
          dlBarEl.style.width = `${Math.max(4, Math.round(pct))}%`;
        } else {
          dlBarEl.classList.add('indeterminate');
          dlBarEl.style.width = '';
        }
      }
    }

    function setDownloadBusy(busy, initialLabel) {
      state.downloading = busy;
      if (state.timerHandle) {
        clearInterval(state.timerHandle);
        state.timerHandle = null;
      }

      if (busy) {
        state.dlStartTs = Date.now();
        state.dlBytes = 0;
        if (downloadPrimaryBtn) downloadPrimaryBtn.disabled = true;
        if (dlLoaderBox) dlLoaderBox.classList.add('active');
        if (dlTimerEl) dlTimerEl.textContent = '00:00';
        updateDownloadLoader(
          'connecting',
          initialLabel || 'CONNECTING TO MEDIA SERVER...',
          'Waking server & extracting YouTube stream — keep this tab open.'
        );
        state.timerHandle = setInterval(() => {
          const elapsed = Math.floor((Date.now() - state.dlStartTs) / 1000);
          if (dlTimerEl) dlTimerEl.textContent = formatDuration(elapsed);
          if (state.dlPhase === 'connecting' && elapsed >= 6 && dlSubText) {
            dlSubText.textContent = 'Server is extracting video (free tier may take 15–45s)...';
          }
        }, 1000);
      } else {
        state.abortController = null;
        if (downloadPrimaryBtn) downloadPrimaryBtn.disabled = false;
        if (dlLoaderBox) dlLoaderBox.classList.remove('active');
        updateActionLabels();
      }
    }

    async function readResponseWithProgress(resp) {
      const totalBytes = Number(resp.headers.get('content-length') || 0);
      if (!resp.body || typeof resp.body.getReader !== 'function') {
        return await resp.blob();
      }

      const reader = resp.body.getReader();
      const chunks = [];
      let received = 0;
      let lastUiUpdate = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(value);
          received += value.byteLength;
          state.dlBytes = received;

          const now = Date.now();
          if (now - lastUiUpdate > 140) {
            lastUiUpdate = now;
            if (totalBytes > 0) {
              const pct = Math.min(100, (received / totalBytes) * 100);
              updateDownloadLoader(
                'streaming',
                `DOWNLOADING · ${Math.round(pct)}%`,
                `${TB.formatBytes(received)} of ${TB.formatBytes(totalBytes)} received`,
                pct
              );
            } else {
              updateDownloadLoader(
                'streaming',
                `DOWNLOADING · ${TB.formatBytes(received)}`,
                `Streaming video from media engine (${TB.formatBytes(received)} received)...`
              );
            }
          }
        }
      }

      const mime = resp.headers.get('content-type') || 'application/octet-stream';
      return new Blob(chunks, { type: mime });
    }

    async function handlePrimaryDownload() {
      if (state.downloading) return;
      if (!state.videoId) {
        TB.toast('Paste and inspect a YouTube link first.', 'err');
        return;
      }
      const fmt = FORMATS.find((f) => f.id === state.selectedFormat) || FORMATS[0];
      const safeName =
        (state.title || state.videoId)
          .replace(/[^a-zA-Z0-9-_ ]/g, '')
          .trim()
          .slice(0, 52)
          .replace(/\s+/g, '_') || state.videoId;

      // If Render is still waking up or initial probe hadn't finished, wake it on demand
      if (!state.backendOnline || !state.ytDlpAvailable) {
        setDownloadBusy(true, 'Waking Media Server...');
        const ready = await probeBackend();
        if (!ready) {
          setDownloadBusy(false);
        }
      }

      // Real server-backed gallery video/audio/SRT download
      if (state.backendOnline && state.ytDlpAvailable) {
        const base = getApiBase();
        const dlUrl = `${base}/api/yt/download?v=${encodeURIComponent(state.videoId)}&format=${encodeURIComponent(fmt.id)}&filename=${encodeURIComponent(safeName)}&mode=json`;
        const controller = new AbortController();
        state.abortController = controller;

        if (!state.downloading) {
          setDownloadBusy(true, `Preparing ${fmt.label.split('·')[1].trim()}...`);
        } else {
          updateDownloadLoader('connecting', `Preparing ${fmt.label.split('·')[1].trim()}...`, 'Server awake — extracting YouTube stream...');
        }

        try {
          const resp = await fetch(dlUrl, { signal: controller.signal });
          const ctype = (resp.headers.get('content-type') || '').toLowerCase();

          if (!resp.ok || ctype.includes('application/json')) {
            let payload = null;
            try {
              payload = await resp.json();
            } catch {
              payload = null;
            }

            // Helper to start direct browser download from CDN/Apify URL
            function triggerDirectDownload(url, filename) {
              updateDownloadLoader('streaming', 'STARTING DOWNLOAD...', `Saving ${filename}...`);
              const a = document.createElement('a');
              a.href = url;
              a.download = filename;
              a.rel = 'noopener';
              document.body.appendChild(a);
              a.click();
              a.remove();
              TB.recordTelemetry({ assetsInspected: 1 });
              TB.toast(`Download started: ${filename}`, 'ok', 4000);
            }

            // Immediate redirect handoff (Apify fast finish / Cobalt / large stream)
            if (resp.ok && payload && payload.ok && payload.mode === 'redirect' && payload.downloadUrl) {
              triggerDirectDownload(payload.downloadUrl, payload.filename || `${safeName}.${fmt.ext}`);
              return;
            }

            // Async cloud processing poll (Apify Actor for longer 1080p/4K videos)
            if (resp.ok && payload && payload.ok && payload.mode === 'poll' && payload.runId) {
              const pollRunId = payload.runId;
              const pollName = payload.filename || `${safeName}.${fmt.ext}`;
              updateDownloadLoader(
                'polling',
                'PROCESSING ON APIFY CLOUD...',
                payload.statusMessage || 'Downloading & converting video in the cloud...'
              );

              const pollDeadline = Date.now() + 240000; // up to 4 minutes for 4K renders
              while (Date.now() < pollDeadline) {
                await new Promise((resolve, reject) => {
                  const t = setTimeout(resolve, 3000);
                  controller.signal.addEventListener(
                    'abort',
                    () => {
                      clearTimeout(t);
                      reject(new DOMException('Aborted', 'AbortError'));
                    },
                    { once: true }
                  );
                });

                const statusUrl = `${base}/api/yt/status?runId=${encodeURIComponent(pollRunId)}&format=${encodeURIComponent(fmt.id)}&filename=${encodeURIComponent(safeName)}`;
                const stResp = await fetch(statusUrl, { signal: controller.signal });
                const stData = await stResp.json().catch(() => null);

                if (!stResp.ok || !stData || !stData.ok) {
                  const errMsg = friendlyServerError(stData && stData.error, stData && stData.message);
                  TB.toast(errMsg, 'err', 5500);
                  return;
                }

                if (stData.mode === 'redirect' && stData.downloadUrl) {
                  triggerDirectDownload(stData.downloadUrl, stData.filename || pollName);
                  return;
                }

                updateDownloadLoader(
                  'polling',
                  `APIFY CLOUD · ${stData.status || 'RUNNING'}`,
                  stData.statusMessage || 'Still encoding video — almost ready...'
                );
              }

              TB.toast('Cloud download timed out after 4 minutes. Try 720p or a shorter video.', 'err', 5500);
              return;
            }

            const msg = friendlyServerError(payload && payload.error, payload && payload.message);
            TB.toast(msg, 'err', 5500);
            return;
          }

          updateDownloadLoader('streaming', 'STREAM CONNECTED · RECEIVING...', 'Downloading video bytes from server...');
          const blob = await readResponseWithProgress(resp);

          if (!blob || blob.size === 0) {
            TB.toast('Server returned a 0-byte file — YouTube may have blocked this download. Try another video.', 'err', 5500);
            return;
          }

          const finalFilename = parseFilenameFromDisposition(
            resp.headers.get('content-disposition'),
            `${safeName}.${fmt.ext}`
          );

          // On mobile with Web Share file support, offer direct Save to Gallery / Photos
          const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
          if (isMobile && navigator.canShare) {
            try {
              const file = new File([blob], finalFilename, { type: blob.type || 'video/mp4' });
              if (navigator.canShare({ files: [file] })) {
                await navigator.share({ files: [file], title: state.title });
                TB.recordTelemetry({ assetsInspected: 1 });
                TB.toast(`Saved to Gallery: ${finalFilename} (${TB.formatBytes(blob.size)})`, 'ok', 4000);
                return;
              }
            } catch (shareErr) {
              if (shareErr && shareErr.name === 'AbortError') {
                // User dismissed share sheet; fall through to standard file download
              }
            }
          }

          TB.downloadBlob(blob, finalFilename);
          TB.recordTelemetry({ assetsInspected: 1 });
          TB.toast(`Downloaded ${finalFilename} (${TB.formatBytes(blob.size)})`, 'ok', 4000);
        } catch (err) {
          if (err && err.name === 'AbortError') {
            TB.toast('Download cancelled.', 'default');
            return;
          }
          TB.toast(
            'Could not reach the media server (it may be waking up or blocked). Please try again in a few seconds.',
            'err',
            5500
          );
        } finally {
          setDownloadBusy(false);
        }
        return;
      }

      // In static mode, SRT exports cleanly as a starter caption file with metadata header
      if (fmt.ext === 'srt') {
        const srtContent = `1\n00:00:00,000 --> 00:00:04,500\n${state.title}\n\n2\n00:00:04,500 --> 00:00:08,500\nSource: ${state.canonicalUrl} · Channel: ${state.author}\n`;
        TB.downloadTextFile(srtContent, `${safeName}.srt`, 'application/x-subrip;charset=utf-8');
        TB.toast(`Downloaded ${safeName}.srt`, 'ok');
        return;
      }

      // Static mode fallback: copy exact yt-dlp command & guide user
      const cmd = `yt-dlp ${fmt.ytDlpArgs} -o "%(title)s.%(ext)s" "${state.canonicalUrl}"`;
      await TB.copyText(
        cmd,
        'Static mode: copied yt-dlp gallery command! Run `node server.js` for 1-click MP4 downloads.'
      );
      const cliSection = document.getElementById('yt-cli-drawer');
      if (cliSection) {
        cliSection.open = true;
        cliSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }

    if (dlCancelBtn) {
      dlCancelBtn.addEventListener('click', () => {
        if (state.abortController) {
          state.abortController.abort();
        }
      });
    }

    async function handleDownloadThumbnail() {
      if (!state.videoId) return;
      const imgUrl = thumbUrl(state.videoId, state.selectedThumb);
      const filename = `toolsblox-${state.videoId}-${state.selectedThumb}.jpg`;

      try {
        const res = await fetch(imgUrl, { mode: 'cors' });
        if (!res.ok) throw new Error('Fetch failed');
        const blob = await res.blob();
        TB.downloadBlob(blob, filename);
        TB.recordTelemetry({ assetsInspected: 1 });
        TB.toast(`Saved thumbnail to gallery: ${filename}`, 'ok');
      } catch {
        window.open(imgUrl, '_blank', 'noopener');
        TB.toast('Opened HD thumbnail in new tab — Save Image to Gallery.', 'ok');
      }
    }

    function handleExportJson() {
      if (!state.videoId) return;
      const payload = {
        tool: 'ToolsBlox YouTube Media Inspector',
        inspectedAt: new Date().toISOString(),
        videoId: state.videoId,
        canonicalUrl: state.canonicalUrl,
        title: state.title,
        channel: state.author,
        channelUrl: state.authorUrl,
        aspectRatio: state.aspectRatio,
        selectedFormat: state.selectedFormat,
        thumbnails: {
          maxresdefault: thumbUrl(state.videoId, 'maxresdefault'),
          sddefault: thumbUrl(state.videoId, 'sddefault'),
          hqdefault: thumbUrl(state.videoId, 'hqdefault')
        }
      };
      TB.downloadTextFile(
        JSON.stringify(payload, null, 2),
        `youtube-${state.videoId}-metadata.json`,
        'application/json'
      );
      TB.toast(`Exported youtube-${state.videoId}-metadata.json`, 'ok');
    }

    // Event bindings
    if (pasteBtn) {
      pasteBtn.addEventListener('click', () => {
        TB.pasteFromClipboard(urlInput, (text) => inspectUrl(text));
      });
    }

    if (inspectBtn) {
      inspectBtn.addEventListener('click', () => inspectUrl());
    }

    if (urlInput) {
      urlInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          inspectUrl();
        }
      });
    }

    if (formatListEl) {
      formatListEl.addEventListener('click', (e) => {
        const opt = e.target.closest('.format-option');
        if (!opt) return;
        state.selectedFormat = opt.dataset.format;
        renderFormats();
      });
    }

    if (thumbGrid) {
      thumbGrid.addEventListener('click', (e) => {
        const card = e.target.closest('.thumb-card');
        if (!card) return;
        state.selectedThumb = card.dataset.thumb;
        renderThumbnails();
      });
    }

    if (downloadPrimaryBtn) downloadPrimaryBtn.addEventListener('click', handlePrimaryDownload);
    if (downloadThumbBtn) downloadThumbBtn.addEventListener('click', handleDownloadThumbnail);
    if (exportJsonBtn) exportJsonBtn.addEventListener('click', handleExportJson);
    if (copyCliBtn) {
      copyCliBtn.addEventListener('click', () => {
        if (cliPreviewEl && cliPreviewEl.textContent) {
          TB.copyText(cliPreviewEl.textContent, 'Copied yt-dlp command to clipboard');
        }
      });
    }

    if (shareBtn) {
      shareBtn.addEventListener('click', () => {
        if (!state.videoId) {
          TB.toast('Inspect a video first to generate a shareable link.', 'err');
          return;
        }
        TB.copyShareLink({ v: state.videoId, fmt: state.selectedFormat }, `Copied deep-link for video ${state.videoId}`);
      });
    }

    if (backendSaveBtn && backendInput) {
      backendSaveBtn.addEventListener('click', () => {
        state.backendBase = backendInput.value.trim();
        state.resolvedApiBase = '';
        if (state.backendBase) {
          localStorage.setItem(BACKEND_STORAGE_KEY, state.backendBase);
        } else {
          localStorage.removeItem(BACKEND_STORAGE_KEY);
        }
        probeBackend();
        TB.toast('Updated Media Engine endpoint and re-checked status.');
      });
    }

    document.querySelectorAll('[data-yt-sample]').forEach((btn) => {
      btn.addEventListener('click', () => {
        urlInput.value = btn.dataset.ytSample;
        inspectUrl(btn.dataset.ytSample);
      });
    });

    // Hydrate from URL query params (?v=...&fmt=...&mode=...)
    const params = new URLSearchParams(window.location.search);
    if (params.get('fmt') && FORMATS.some((f) => f.id === params.get('fmt'))) {
      state.selectedFormat = params.get('fmt');
    } else if (params.get('mode') === 'audio') {
      state.selectedFormat = 'mp3-320';
    }
    renderFormats();
    probeBackend();

    const initialV = params.get('v') || params.get('id') || params.get('url');
    if (initialV) {
      urlInput.value = initialV;
      inspectUrl(initialV);
    }
  });
})();
