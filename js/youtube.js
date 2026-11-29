/* ==========================================================================
   ToolsBlox YouTube Video Downloader (Gallery) & Thumbnail Inspector
   URL parser, oEmbed + backend API integration, HD thumbnail saver, deep-links
   ========================================================================== */

(function () {
  'use strict';

  const BACKEND_STORAGE_KEY = 'toolsblox_yt_backend_url';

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
      backendBase: localStorage.getItem(BACKEND_STORAGE_KEY) || ''
    };

    if (backendInput) backendInput.value = state.backendBase;

    function getApiBase() {
      if (state.backendBase) return state.backendBase.replace(/\/$/, '');
      if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
        return window.location.origin;
      }
      return '';
    }

    async function probeBackend() {
      const base = getApiBase();
      if (!base) {
        updateEngineBadge(false, false);
        return;
      }
      try {
        const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1800) });
        if (!res.ok) throw new Error('offline');
        const info = await res.json();
        state.backendOnline = Boolean(info.ok);
        state.ytDlpAvailable = Boolean(info.ytDlp);
        updateEngineBadge(state.backendOnline, state.ytDlpAvailable);
      } catch {
        state.backendOnline = false;
        state.ytDlpAvailable = false;
        updateEngineBadge(false, false);
      }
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
      if (downloadPrimaryBtn) {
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
      // 1. Try local/custom backend first for duration + stream list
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

      // 2. Public YouTube oEmbed endpoint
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

    async function handlePrimaryDownload() {
      if (!state.videoId) {
        TB.toast('Paste and inspect a YouTube link first.', 'err');
        return;
      }
      const fmt = FORMATS.find((f) => f.id === state.selectedFormat) || FORMATS[0];
      const safeName = (state.title || state.videoId)
        .replace(/[^a-zA-Z0-9-_ ]/g, '')
        .trim()
        .slice(0, 52)
        .replace(/\s+/g, '_') || state.videoId;

      // Real server-backed gallery video/audio download
      if (state.backendOnline && state.ytDlpAvailable) {
        const base = getApiBase();
        const dlUrl = `${base}/api/yt/download?v=${encodeURIComponent(state.videoId)}&format=${encodeURIComponent(fmt.id)}&filename=${encodeURIComponent(safeName)}`;

        TB.toast(`Preparing ${fmt.label} for device gallery...`, 'ok', 3500);

        // If on mobile with File Web Share support, allow saving directly to Photos/Gallery
        const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
        if (isMobile && navigator.canShare) {
          try {
            const resp = await fetch(dlUrl);
            if (!resp.ok) throw new Error('Stream error');
            const blob = await resp.blob();
            const file = new File([blob], `${safeName}.${fmt.ext}`, { type: blob.type || 'video/mp4' });
            if (navigator.canShare({ files: [file] })) {
              await navigator.share({ files: [file], title: state.title });
              TB.recordTelemetry({ assetsInspected: 1 });
              TB.toast('Shared to device Gallery / Photos!', 'ok');
              return;
            }
          } catch {
            // Fallback to direct file download below
          }
        }

        const a = document.createElement('a');
        a.href = dlUrl;
        a.download = `${safeName}.${fmt.ext}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        TB.recordTelemetry({ assetsInspected: 1 });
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
        // Fallback: open direct high-res image in new tab so user can long-press Save to Photos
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
        if (state.backendBase) {
          localStorage.setItem(BACKEND_STORAGE_KEY, state.backendBase);
        } else {
          localStorage.removeItem(BACKEND_STORAGE_KEY);
        }
        probeBackend();
        TB.toast('Updated Media Engine endpoint and re-checked status.');
      });
    }

    // Sample presets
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
