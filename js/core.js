/* ==========================================================================
   ToolsBlox Core Runtime
   Shared registry, Cmd+K switcher, telemetry bar, toasts, clipboard, deep-links
   ========================================================================== */

(function () {
  'use strict';

  const TELEMETRY_KEY = 'toolsblox_telemetry_v1';
  const RECENT_KEY = 'toolsblox_recent_v1';

  const TOOL_CATALOG = [
    {
      id: 'yt-video',
      num: '01',
      name: 'YouTube Video Downloader (Gallery)',
      shortName: 'YouTube Downloader',
      category: 'Media',
      href: 'youtube-downloader.html',
      shortcut: '1',
      featured: true,
      span: 6,
      badge: 'MP4 · GALLERY',
      description: 'Paste any YouTube URL to parse metadata, pick 1080p/4K MP4 or 320kbps MP3, and save video files directly to your device gallery.'
    },
    {
      id: 'ig-saver',
      num: '02',
      name: 'Instagram Reel & Carousel Saver',
      shortName: 'Instagram Saver',
      category: 'Media',
      href: 'instagram-downloader.html',
      shortcut: '2',
      featured: true,
      span: 6,
      badge: 'REEL · 9:16',
      description: 'Parse Reels, Posts, and Stories with 1-click clipboard detection, safe-zone aspect-ratio frames, and HD resolution cards.'
    },
    {
      id: 'roblox-pass',
      num: '03',
      name: 'Roblox GamePass & Universe Inspector',
      shortName: 'Roblox Inspector',
      category: 'Gaming',
      href: 'roblox-gamepass-fetcher.html',
      shortcut: '3',
      featured: true,
      span: 4,
      badge: 'ROPROXY API',
      description: 'Query any Roblox User ID or Universe ID for GamePasses, icons, Robux net payouts, and instant Lua MarketplaceService code.'
    },
    {
      id: 'yt-thumb',
      num: '04',
      name: 'YouTube 4K Thumbnail Extractor',
      shortName: 'YT Thumbnails',
      category: 'Media',
      href: 'youtube-downloader.html?mode=thumbnail',
      shortcut: '4',
      span: 4,
      badge: 'MAXRES · JPG',
      description: 'Extract and save maxresdefault (1280x720), sddefault, and hqdefault cover frames directly into your photo library.'
    },
    {
      id: 'yt-audio',
      num: '05',
      name: 'YouTube MP3 & SRT Caption Ripper',
      shortName: 'YT Audio & SRT',
      category: 'Media',
      href: 'youtube-downloader.html?mode=audio',
      shortcut: '5',
      span: 4,
      badge: '320KBPS · SRT',
      description: 'Isolate high-bitrate 320kbps audio tracks or clean SRT subtitle files for podcasts, edits, and transcripts.'
    },
    {
      id: 'ig-caption',
      num: '06',
      name: 'Instagram Caption & Hashtag Extractor',
      shortName: 'IG Hashtags',
      category: 'Text',
      href: 'instagram-downloader.html?focus=caption',
      shortcut: '6',
      span: 4,
      badge: '#TAGS · COPY',
      description: 'Separate clean body copy from #hashtags and @mentions, audit character limits, and copy formatted blocks in one click.'
    },
    {
      id: 'roblox-lua',
      num: '07',
      name: 'Roblox Lua MarketplaceService Builder',
      shortName: 'Lua Snippet Gen',
      category: 'Gaming',
      href: 'roblox-gamepass-fetcher.html?mode=lua',
      shortcut: '7',
      span: 4,
      badge: 'LUAU · STUDIO',
      description: 'Generate production-safe Luau LocalScript and ServerScript purchase handlers pre-populated with verified GamePass IDs.'
    },
    {
      id: 'qr-builder',
      num: '08',
      name: 'SVG QR Code Studio',
      shortName: 'QR Generator',
      category: 'Dev',
      href: 'creator-suite.html?tab=qr',
      shortcut: '8',
      span: 4,
      badge: 'ISO SVG · PNG',
      description: 'Zero-dependency scannable QR code generator with error correction control, vector SVG export, and crisp print PNGs.'
    },
    {
      id: 'utm-builder',
      num: '09',
      name: 'Campaign UTM Link Tagger',
      shortName: 'UTM Builder',
      category: 'Text',
      href: 'creator-suite.html?tab=qr&focus=utm',
      shortcut: '9',
      span: 4,
      badge: 'GA4 · UTM',
      description: 'Construct clean Google Analytics 4 UTM URLs with creator presets for YouTube descriptions, IG bios, and newsletters.'
    },
    {
      id: 'img-compress',
      num: '10',
      name: 'Client-Side WebP Image Compressor',
      shortName: 'WebP Compressor',
      category: 'Media',
      href: 'creator-suite.html?tab=image',
      shortcut: '0',
      span: 4,
      badge: 'CANVAS · WEBP',
      description: 'Compress and convert PNG/JPEG assets to WebP directly in your browser using HTML5 Canvas—zero uploads, instant savings.'
    },
    {
      id: 'json-jwt',
      num: '11',
      name: 'JSON Formatter & JWT Decoder',
      shortName: 'JSON / JWT',
      category: 'Dev',
      href: 'creator-suite.html?tab=json',
      shortcut: 'J',
      span: 4,
      badge: 'RFC 8259 · JWT',
      description: 'Validate, pretty-print, or minify JSON payloads with syntax highlighting and inspect JWT header/payload expiry timestamps.'
    },
    {
      id: 'hook-ab',
      num: '12',
      name: 'YouTube & TikTok Hook A/B Previewer',
      shortName: 'Hook A/B Tester',
      category: 'Text',
      href: 'creator-suite.html?tab=hook',
      shortcut: 'H',
      span: 4,
      badge: 'CTR · MOBILE',
      description: 'Test title variants side-by-side against exact YouTube desktop/mobile truncation lines and TikTok caption fold cutoffs.'
    }
  ];

  function loadJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Ignore private-mode storage quota errors
    }
  }

  function getTelemetry() {
    return Object.assign(
      { assetsInspected: 0, bytesCompressed: 0, linksFormatted: 0 },
      loadJSON(TELEMETRY_KEY, {})
    );
  }

  function recordTelemetry(delta) {
    const data = getTelemetry();
    if (delta.assetsInspected) data.assetsInspected += delta.assetsInspected;
    if (delta.bytesCompressed) data.bytesCompressed += delta.bytesCompressed;
    if (delta.linksFormatted) data.linksFormatted += delta.linksFormatted;
    saveJSON(TELEMETRY_KEY, data);
    renderTelemetry();
    return data;
  }

  function resetTelemetry() {
    const clean = { assetsInspected: 0, bytesCompressed: 0, linksFormatted: 0 };
    saveJSON(TELEMETRY_KEY, clean);
    renderTelemetry();
    toast('Local telemetry counters reset to zero.');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    let val = bytes;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val < 10 && i > 0 ? val.toFixed(2) : val.toFixed(i > 0 ? 1 : 0)} ${units[i]}`;
  }

  function estimateTimeSaved(data) {
    // Rough realistic estimate: ~18s saved per asset inspected, ~12s per link formatted, ~25s per MB compressed
    const totalSec =
      data.assetsInspected * 18 +
      data.linksFormatted * 12 +
      Math.round((data.bytesCompressed / (1024 * 1024)) * 25);
    if (totalSec < 60) return `${totalSec}s`;
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    if (mins < 60) return `${mins}m ${secs}s`;
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }

  function renderTelemetry() {
    const data = getTelemetry();
    const elAssets = document.getElementById('stat-assets');
    const elBytes = document.getElementById('stat-bytes');
    const elLinks = document.getElementById('stat-links');
    const elTime = document.getElementById('stat-time');
    if (elAssets) elAssets.textContent = data.assetsInspected.toLocaleString();
    if (elBytes) elBytes.textContent = formatBytes(data.bytesCompressed);
    if (elLinks) elLinks.textContent = data.linksFormatted.toLocaleString();
    if (elTime) elTime.textContent = estimateTimeSaved(data);
  }

  /* Recently Used Tracker */
  function getRecentTools() {
    return loadJSON(RECENT_KEY, []);
  }

  function recordRecentTool(toolId) {
    const found = TOOL_CATALOG.find((t) => t.id === toolId);
    if (!found) return;
    const list = getRecentTools().filter((item) => item.id !== toolId);
    list.unshift({
      id: found.id,
      name: found.shortName,
      href: found.href,
      category: found.category,
      ts: Date.now()
    });
    saveJSON(RECENT_KEY, list.slice(0, 6));
  }

  function relativeTime(ts) {
    const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  /* Toast Notification System */
  function ensureToastStack() {
    let stack = document.getElementById('tb-toast-stack');
    if (!stack) {
      stack = document.createElement('div');
      stack.id = 'tb-toast-stack';
      stack.className = 'toast-stack';
      stack.setAttribute('aria-live', 'polite');
      document.body.appendChild(stack);
    }
    return stack;
  }

  function toast(message, type = 'default', duration = 3000) {
    const stack = ensureToastStack();
    const el = document.createElement('div');
    el.className = `toast${type === 'ok' ? ' toast-ok' : type === 'err' ? ' toast-err' : ''}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'opacity 160ms ease, transform 160ms ease';
      setTimeout(() => el.remove(), 180);
    }, duration);
  }

  /* Clipboard Helpers */
  async function copyText(text, successMsg) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast(successMsg || 'Copied to clipboard', 'ok');
      return true;
    } catch {
      toast('Clipboard write blocked by browser permissions.', 'err');
      return false;
    }
  }

  async function pasteFromClipboard(inputEl, onValue) {
    try {
      if (!navigator.clipboard || !navigator.clipboard.readText) {
        throw new Error('Clipboard read API unavailable');
      }
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        toast('Clipboard is empty. Copy a link first.', 'err');
        if (inputEl) inputEl.focus();
        return null;
      }
      if (inputEl) {
        inputEl.value = text;
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      toast('Link pasted from clipboard', 'ok');
      if (typeof onValue === 'function') onValue(text);
      return text;
    } catch {
      if (inputEl) {
        inputEl.focus();
        inputEl.select();
      }
      toast('Browser blocked clipboard read — press Cmd/Ctrl+V in the input.', 'err', 3800);
      return null;
    }
  }

  /* Deep-Link Helper */
  function copyShareLink(paramsObj, label) {
    const url = new URL(window.location.href);
    url.search = '';
    Object.entries(paramsObj).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        url.searchParams.set(k, String(v));
      }
    });
    window.history.replaceState({}, '', url.toString());
    recordTelemetry({ linksFormatted: 1 });
    return copyText(url.toString(), label || 'Shareable deep-link copied to clipboard');
  }

  /* Monospace Progress Ticker */
  function runMonospaceProgress(tickerEl, steps, onComplete) {
    if (!tickerEl) {
      if (onComplete) onComplete();
      return;
    }
    const barEl = tickerEl.querySelector('.progress-ticks-bar');
    const msgEl = tickerEl.querySelector('.progress-ticks-msg');
    tickerEl.classList.add('active');

    let stepIdx = 0;
    const totalBlocks = 12;

    function tick() {
      const step = steps[stepIdx];
      const pct = step.pct;
      const filled = Math.round((pct / 100) * totalBlocks);
      const bar = `[${'▓'.repeat(filled)}${'░'.repeat(totalBlocks - filled)}] ${String(pct).padStart(3, ' ')}%`;
      if (barEl) barEl.textContent = bar;
      if (msgEl) msgEl.textContent = step.label;

      stepIdx++;
      if (stepIdx < steps.length) {
        setTimeout(tick, step.delay || 110);
      } else {
        setTimeout(() => {
          tickerEl.classList.remove('active');
          if (onComplete) onComplete();
        }, 160);
      }
    }
    tick();
  }

  /* Download Helpers */
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function downloadTextFile(text, filename, mime = 'text/plain;charset=utf-8') {
    downloadBlob(new Blob([text], { type: mime }), filename);
  }

  /* Cmd+K / Quick-Tool Switcher Modal */
  function initCommandPalette() {
    const backdrop = document.createElement('div');
    backdrop.id = 'tb-cmd-backdrop';
    backdrop.className = 'cmd-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', 'Quick tool switcher');
    backdrop.innerHTML = `
      <div class="cmd-dialog">
        <div class="cmd-input-row">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path>
          </svg>
          <input id="tb-cmd-input" class="cmd-input" type="text" placeholder="Jump to any ToolsBlox utility (e.g. youtube, roblox, qr, webp, json)..." autocomplete="off" />
          <kbd class="kbd">ESC</kbd>
        </div>
        <div id="tb-cmd-results" class="cmd-results"></div>
        <div class="cmd-footer">
          <span>↑↓ Navigate · ↵ Launch · ESC Close</span>
          <span>12 UTILITIES INDEXED</span>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const input = backdrop.querySelector('#tb-cmd-input');
    const resultsEl = backdrop.querySelector('#tb-cmd-results');
    let filtered = [...TOOL_CATALOG];
    let activeIdx = 0;

    function renderList() {
      if (filtered.length === 0) {
        resultsEl.innerHTML = `<div style="padding:20px;text-align:center;font-family:var(--font-mono);font-size:0.78rem;color:var(--ink-muted);">No utilities matching "${escapeHtml(input.value)}"</div>`;
        return;
      }
      resultsEl.innerHTML = filtered
        .map(
          (tool, idx) => `
        <button type="button" class="cmd-item${idx === activeIdx ? ' active' : ''}" data-href="${tool.href}" data-idx="${idx}">
          <div>
            <div class="cmd-item-title">${escapeHtml(tool.name)}</div>
            <div class="cmd-item-sub">${tool.num} · ${tool.category.toUpperCase()} · ${tool.badge}</div>
          </div>
          <kbd class="kbd">${tool.shortcut}</kbd>
        </button>`
        )
        .join('');
    }

    function open() {
      backdrop.classList.add('open');
      input.value = '';
      filtered = [...TOOL_CATALOG];
      activeIdx = 0;
      renderList();
      setTimeout(() => input.focus(), 10);
    }

    function close() {
      backdrop.classList.remove('open');
    }

    input.addEventListener('input', () => {
      const q = input.value.trim().toLowerCase();
      filtered = TOOL_CATALOG.filter(
        (t) =>
          t.name.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q) ||
          t.description.toLowerCase().includes(q) ||
          t.badge.toLowerCase().includes(q)
      );
      activeIdx = 0;
      renderList();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (filtered.length) {
          activeIdx = (activeIdx + 1) % filtered.length;
          renderList();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (filtered.length) {
          activeIdx = (activeIdx - 1 + filtered.length) % filtered.length;
          renderList();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (filtered[activeIdx]) {
          window.location.href = filtered[activeIdx].href;
        }
      } else if (e.key === 'Escape') {
        close();
      }
    });

    resultsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('.cmd-item');
      if (btn && btn.dataset.href) {
        window.location.href = btn.dataset.href;
      }
    });

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) close();
    });

    document.querySelectorAll('[data-open-cmd]').forEach((btn) => {
      btn.addEventListener('click', open);
    });

    document.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        backdrop.classList.contains('open') ? close() : open();
        return;
      }

      if (e.key === '/' && !isEditable) {
        const homeSearch = document.getElementById('tool-search');
        if (homeSearch) {
          e.preventDefault();
          homeSearch.focus();
        } else {
          e.preventDefault();
          open();
        }
      }
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function initMobileNav() {
    const btn = document.getElementById('mobile-menu-btn');
    const nav = document.getElementById('primary-nav');
    if (btn && nav) {
      btn.addEventListener('click', () => {
        nav.classList.toggle('mobile-open');
        btn.setAttribute('aria-expanded', nav.classList.contains('mobile-open') ? 'true' : 'false');
      });
    }
  }

  function initTelemetryControls() {
    renderTelemetry();
    const resetBtn = document.getElementById('btn-reset-telemetry');
    if (resetBtn) {
      resetBtn.addEventListener('click', resetTelemetry);
    }
  }

  /* Initialize on DOM ready */
  document.addEventListener('DOMContentLoaded', () => {
    initCommandPalette();
    initMobileNav();
    initTelemetryControls();
  });

  window.ToolsBlox = {
    TOOL_CATALOG,
    getTelemetry,
    recordTelemetry,
    resetTelemetry,
    formatBytes,
    getRecentTools,
    recordRecentTool,
    relativeTime,
    toast,
    copyText,
    pasteFromClipboard,
    copyShareLink,
    runMonospaceProgress,
    downloadBlob,
    downloadTextFile,
    escapeHtml
  };
})();
