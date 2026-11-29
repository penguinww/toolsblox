/* ==========================================================================
   ToolsBlox Instagram Reel & Carousel Saver + Caption/Hashtag Extractor
   ========================================================================== */

(function () {
  'use strict';

  function parseInstagramUrl(raw) {
    if (!raw) return null;
    const trimmed = raw.trim();
    try {
      const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : 'https://' + trimmed;
      const url = new URL(normalized);
      const host = url.hostname.replace(/^(www|m)\./, '').toLowerCase();
      if (!host.endsWith('instagram.com') && host !== 'instagr.am') return null;

      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length < 2) return null;

      // Handle /username/reel/CODE or /reel/CODE
      let kind = 'POST';
      let code = '';
      let username = '';

      if (parts[0] === 'stories' && parts.length >= 2) {
        kind = 'STORY';
        username = parts[1];
        code = parts[2] || 'active-story';
      } else if (['reel', 'reels', 'p', 'tv'].includes(parts[0])) {
        kind = parts[0] === 'p' ? 'CAROUSEL / POST' : parts[0] === 'tv' ? 'IGTV' : 'REEL';
        code = parts[1];
      } else if (parts.length >= 3 && ['reel', 'reels', 'p', 'tv'].includes(parts[1])) {
        username = parts[0];
        kind = parts[1] === 'p' ? 'CAROUSEL / POST' : 'REEL';
        code = parts[2];
      } else {
        return null;
      }

      if (!code || !/^[a-zA-Z0-9_-]{5,}$/.test(code)) return null;

      const canonicalPath =
        kind === 'STORY'
          ? `/stories/${username}/${code}/`
          : kind === 'REEL'
            ? `/reel/${code}/`
            : `/p/${code}/`;

      return {
        kind,
        code,
        username: username ? `@${username}` : '@creator',
        canonicalUrl: `https://www.instagram.com${canonicalPath}`,
        defaultRatio: kind === 'REEL' || kind === 'STORY' ? '9:16' : '4:5'
      };
    } catch {
      return null;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const TB = window.ToolsBlox;
    if (!TB) return;

    TB.recordRecentTool('ig-saver');

    const urlInput = document.getElementById('ig-url-input');
    const pasteBtn = document.getElementById('btn-ig-paste');
    const parseBtn = document.getElementById('btn-ig-parse');
    const shareBtn = document.getElementById('btn-ig-share');
    const tickerEl = document.getElementById('ig-progress');

    const frameEl = document.getElementById('ig-frame');
    const ratioBtns = document.querySelectorAll('[data-ig-ratio]');
    const safeToggle = document.getElementById('ig-safe-toggle');

    const frameTypeBadge = document.getElementById('ig-frame-type');
    const frameCodeEl = document.getElementById('ig-frame-code');
    const frameHandleEl = document.getElementById('ig-frame-handle');
    const frameDimEl = document.getElementById('ig-frame-dim');

    const metaKind = document.getElementById('ig-meta-kind');
    const metaCode = document.getElementById('ig-meta-code');
    const metaUser = document.getElementById('ig-meta-user');
    const metaCanonical = document.getElementById('ig-meta-canonical');

    const captionInput = document.getElementById('ig-caption-input');
    const hashtagBank = document.getElementById('ig-hashtag-bank');
    const mentionBank = document.getElementById('ig-mention-bank');
    const capStats = document.getElementById('ig-caption-stats');
    const copyCleanBtn = document.getElementById('btn-ig-copy-clean');
    const copyTagsBtn = document.getElementById('btn-ig-copy-tags');
    const exportManifestBtn = document.getElementById('btn-ig-export');

    const RATIO_DIMS = {
      '9:16': '1080 × 1920 px · REEL / STORY',
      '4:5': '1080 × 1350 px · PORTRAIT FEED',
      '1:1': '1080 × 1080 px · SQUARE CAROUSEL',
      '16:9': '1920 × 1080 px · LANDSCAPE'
    };

    let state = {
      parsed: null,
      ratio: '9:16',
      hashtags: [],
      mentions: [],
      cleanCaption: ''
    };

    function setRatio(ratio) {
      if (!RATIO_DIMS[ratio]) return;
      state.ratio = ratio;
      if (frameEl) frameEl.setAttribute('data-ratio', ratio);
      if (frameDimEl) frameDimEl.textContent = RATIO_DIMS[ratio];
      ratioBtns.forEach((b) => b.classList.toggle('btn-primary', b.dataset.igRatio === ratio));
    }

    function analyzeCaption() {
      if (!captionInput) return;
      const text = captionInput.value || '';
      const rawTags = text.match(/#[a-zA-Z0-9_]+/g) || [];
      const rawMentions = text.match(/@[a-zA-Z0-9._]+/g) || [];
      state.hashtags = [...new Set(rawTags)];
      state.mentions = [...new Set(rawMentions)];
      state.cleanCaption = text
        .replace(/#[a-zA-Z0-9_]+/g, '')
        .replace(/[ \t]{2,}/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

      const chars = text.length;
      const words = text.trim() ? text.trim().split(/\s+/).length : 0;
      const foldStatus = chars > 125 ? 'TRUNCATED AT 125 CHARS ("...more")' : 'ABOVE MOBILE FOLD';

      if (capStats) {
        capStats.textContent = `${chars}/2200 CHARS · ${words} WORDS · ${state.hashtags.length} HASHTAGS · ${foldStatus}`;
      }

      if (hashtagBank) {
        if (!state.hashtags.length) {
          hashtagBank.innerHTML = '<span class="mono" style="font-size:0.74rem;color:var(--ink-muted);">No #hashtags detected yet.</span>';
        } else {
          hashtagBank.innerHTML = state.hashtags
            .map((t) => `<button type="button" class="hashtag-chip" data-copy-token="${TB.escapeHtml(t)}">${TB.escapeHtml(t)}</button>`)
            .join('');
        }
      }

      if (mentionBank) {
        if (!state.mentions.length) {
          mentionBank.innerHTML = '<span class="mono" style="font-size:0.74rem;color:var(--ink-muted);">No @mentions detected.</span>';
        } else {
          mentionBank.innerHTML = state.mentions
            .map((m) => `<button type="button" class="hashtag-chip" data-copy-token="${TB.escapeHtml(m)}">${TB.escapeHtml(m)}</button>`)
            .join('');
        }
      }
    }

    function inspectUrl(rawVal) {
      const val = (rawVal !== undefined ? rawVal : urlInput.value).trim();
      const parsed = parseInstagramUrl(val);
      if (!parsed) {
        TB.toast('Invalid Instagram link. Use /reel/, /p/, /tv/, or /stories/ URLs.', 'err');
        urlInput.focus();
        return;
      }

      TB.runMonospaceProgress(
        tickerEl,
        [
          { pct: 30, label: `SHORTCODE EXTRACTED: ${parsed.code}`, delay: 80 },
          { pct: 68, label: `DETECTED FORMAT: ${parsed.kind}`, delay: 95 },
          { pct: 100, label: 'PROFILES & ASPECT FRAME LOCKED', delay: 75 }
        ],
        () => {
          state.parsed = parsed;
          if (metaKind) metaKind.textContent = parsed.kind;
          if (metaCode) metaCode.textContent = parsed.code;
          if (metaUser) metaUser.textContent = parsed.username;
          if (metaCanonical) metaCanonical.textContent = parsed.canonicalUrl;

          if (frameTypeBadge) frameTypeBadge.textContent = parsed.kind;
          if (frameCodeEl) frameCodeEl.textContent = parsed.code;
          if (frameHandleEl) frameHandleEl.textContent = parsed.username;

          setRatio(parsed.defaultRatio);
          TB.recordTelemetry({ assetsInspected: 1, linksFormatted: 1 });
          TB.toast(`Parsed Instagram ${parsed.kind}: ${parsed.code}`, 'ok');
        }
      );
    }

    // Bind events
    if (pasteBtn) {
      pasteBtn.addEventListener('click', () => {
        TB.pasteFromClipboard(urlInput, (txt) => inspectUrl(txt));
      });
    }

    if (parseBtn) parseBtn.addEventListener('click', () => inspectUrl());

    if (urlInput) {
      urlInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          inspectUrl();
        }
      });
    }

    ratioBtns.forEach((btn) => {
      btn.addEventListener('click', () => setRatio(btn.dataset.igRatio));
    });

    if (safeToggle && frameEl) {
      safeToggle.addEventListener('change', () => {
        frameEl.classList.toggle('show-safe', safeToggle.checked);
      });
    }

    if (captionInput) {
      captionInput.addEventListener('input', analyzeCaption);
    }

    document.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-copy-token]');
      if (chip) {
        TB.copyText(chip.dataset.copyToken, `Copied ${chip.dataset.copyToken}`);
      }
      const resBtn = e.target.closest('[data-ig-media-action]');
      if (resBtn) {
        const profile = resBtn.dataset.igMediaAction;
        if (!state.parsed) {
          TB.toast('Paste an Instagram link above first.', 'err');
          return;
        }
        const cmd = `yt-dlp "${state.parsed.canonicalUrl}" -o "ig_${state.parsed.code}_%(id)s.%(ext)s"`;
        TB.copyText(cmd, `Copied ${profile} command for ${state.parsed.code}`);
      }
    });

    if (copyCleanBtn) {
      copyCleanBtn.addEventListener('click', () => {
        if (!state.cleanCaption) {
          TB.toast('Enter or paste a caption first.', 'err');
          return;
        }
        TB.copyText(state.cleanCaption, 'Copied clean caption (without hashtags)');
      });
    }

    if (copyTagsBtn) {
      copyTagsBtn.addEventListener('click', () => {
        if (!state.hashtags.length) {
          TB.toast('No #hashtags found to copy.', 'err');
          return;
        }
        TB.copyText(state.hashtags.join(' '), `Copied ${state.hashtags.length} hashtags`);
      });
    }

    if (exportManifestBtn) {
      exportManifestBtn.addEventListener('click', () => {
        const out = {
          tool: 'ToolsBlox Instagram Media Saver',
          exportedAt: new Date().toISOString(),
          parsed: state.parsed,
          activeAspectRatio: state.ratio,
          cleanCaption: state.cleanCaption,
          hashtags: state.hashtags,
          mentions: state.mentions
        };
        const code = state.parsed ? state.parsed.code : 'draft';
        TB.downloadTextFile(JSON.stringify(out, null, 2), `instagram-${code}-kit.json`, 'application/json');
        TB.toast(`Downloaded instagram-${code}-kit.json`, 'ok');
      });
    }

    if (shareBtn) {
      shareBtn.addEventListener('click', () => {
        if (!state.parsed) {
          TB.toast('Parse an Instagram URL before sharing.', 'err');
          return;
        }
        TB.copyShareLink({ url: state.parsed.canonicalUrl, ratio: state.ratio }, `Copied deep-link for ${state.parsed.code}`);
      });
    }

    document.querySelectorAll('[data-ig-sample]').forEach((btn) => {
      btn.addEventListener('click', () => {
        urlInput.value = btn.dataset.igSample;
        if (btn.dataset.igSampleCaption && captionInput) {
          captionInput.value = btn.dataset.igSampleCaption;
          analyzeCaption();
        }
        inspectUrl(btn.dataset.igSample);
      });
    });

    // Hydrate query params
    const params = new URLSearchParams(window.location.search);
    if (params.get('ratio')) setRatio(params.get('ratio'));
    if (params.get('url')) {
      urlInput.value = params.get('url');
      inspectUrl(params.get('url'));
    }
    if (params.get('focus') === 'caption' && captionInput) {
      setTimeout(() => captionInput.focus(), 120);
    }

    analyzeCaption();
  });
})();
