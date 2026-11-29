/* ==========================================================================
   ToolsBlox Creator Suite Controller
   Tab 1: QR Code & UTM Link Builder
   Tab 2: Client-Side HTML5 Canvas Image Compressor & WebP Converter
   Tab 3: JSON Formatter & JWT Decoder
   Tab 4: YouTube / TikTok Hook & Title A/B Previewer
   ========================================================================== */

(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', () => {
    const TB = window.ToolsBlox;
    if (!TB) return;

    const tabs = document.querySelectorAll('.suite-tab');
    const panes = document.querySelectorAll('.suite-pane');
    let activeTab = 'qr';

    function switchTab(tabId, updateUrl = true) {
      if (!document.getElementById(`pane-${tabId}`)) tabId = 'qr';
      activeTab = tabId;
      tabs.forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tabId));
      panes.forEach((pane) => pane.classList.toggle('active', pane.id === `pane-${tabId}`));

      const recentMap = { qr: 'qr-builder', image: 'img-compress', json: 'json-jwt', hook: 'hook-ab' };
      TB.recordRecentTool(recentMap[tabId] || 'qr-builder');

      if (updateUrl) {
        const url = new URL(window.location.href);
        url.searchParams.set('tab', tabId);
        window.history.replaceState({}, '', url.toString());
      }
    }

    tabs.forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    /* ======================================================================
       TAB 1: QR CODE & UTM LINK BUILDER
       ====================================================================== */
    const qrBaseUrl = document.getElementById('qr-base-url');
    const utmSource = document.getElementById('utm-source');
    const utmMedium = document.getElementById('utm-medium');
    const utmCampaign = document.getElementById('utm-campaign');
    const utmContent = document.getElementById('utm-content');
    const qrEcc = document.getElementById('qr-ecc');
    const qrFg = document.getElementById('qr-fg');
    const qrFinalUrl = document.getElementById('qr-final-url');
    const qrPaper = document.getElementById('qr-svg-host');
    const qrMeta = document.getElementById('qr-meta-readout');

    let latestQrSvg = '';

    function buildUtmUrl() {
      const raw = (qrBaseUrl.value || '').trim();
      if (!raw) return '';
      try {
        const normalized = /^https?:\/\//i.test(raw) ? raw : 'https://' + raw;
        const u = new URL(normalized);
        if (utmSource.value.trim()) u.searchParams.set('utm_source', utmSource.value.trim());
        if (utmMedium.value.trim()) u.searchParams.set('utm_medium', utmMedium.value.trim());
        if (utmCampaign.value.trim()) u.searchParams.set('utm_campaign', utmCampaign.value.trim());
        if (utmContent.value.trim()) u.searchParams.set('utm_content', utmContent.value.trim());
        return u.toString();
      } catch {
        return raw;
      }
    }

    function renderQR() {
      const target = buildUtmUrl() || 'https://toolsblox.app';
      if (qrFinalUrl) qrFinalUrl.value = target;
      if (!window.ToolsBloxQR || !qrPaper) return;

      const res = window.ToolsBloxQR.toSVG(target, {
        ecc: qrEcc ? qrEcc.value : 'M',
        fg: qrFg ? qrFg.value : '#141413',
        bg: '#FFFFFF',
        quiet: 4
      });
      latestQrSvg = res.svg;
      qrPaper.innerHTML = res.svg;
      if (qrMeta) {
        qrMeta.textContent = `VERSION ${res.version} · ${res.size}×${res.size} MODULES · ECC ${res.level} · ${target.length} CHARS`;
      }
    }

    [qrBaseUrl, utmSource, utmMedium, utmCampaign, utmContent, qrEcc, qrFg].forEach((el) => {
      if (el) el.addEventListener('input', renderQR);
    });

    const btnQrPaste = document.getElementById('btn-qr-paste');
    if (btnQrPaste) {
      btnQrPaste.addEventListener('click', () => TB.pasteFromClipboard(qrBaseUrl, renderQR));
    }

    const btnCopyUtm = document.getElementById('btn-copy-utm');
    if (btnCopyUtm) {
      btnCopyUtm.addEventListener('click', () => {
        TB.recordTelemetry({ linksFormatted: 1 });
        TB.copyText(qrFinalUrl.value, 'Copied tagged UTM URL to clipboard');
      });
    }

    const btnDlSvg = document.getElementById('btn-qr-dl-svg');
    if (btnDlSvg) {
      btnDlSvg.addEventListener('click', () => {
        if (!latestQrSvg) return;
        TB.downloadTextFile(latestQrSvg, 'toolsblox-qr-code.svg', 'image/svg+xml;charset=utf-8');
        TB.recordTelemetry({ assetsInspected: 1 });
        TB.toast('Downloaded vector toolsblox-qr-code.svg', 'ok');
      });
    }

    const btnDlPng = document.getElementById('btn-qr-dl-png');
    if (btnDlPng) {
      btnDlPng.addEventListener('click', () => {
        if (!latestQrSvg) return;
        const img = new Image();
        const svgBlob = new Blob([latestQrSvg], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(svgBlob);
        img.onload = () => {
          const canvas = document.createElement('canvas');
          canvas.width = 1024;
          canvas.height = 1024;
          const ctx = canvas.getContext('2d');
          ctx.imageSmoothingEnabled = false;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, 1024, 1024);
          ctx.drawImage(img, 0, 0, 1024, 1024);
          URL.revokeObjectURL(url);
          canvas.toBlob((blob) => {
            if (!blob) return;
            TB.downloadBlob(blob, 'toolsblox-qr-1024px.png');
            TB.recordTelemetry({ assetsInspected: 1 });
            TB.toast('Downloaded crisp 1024×1024 PNG QR code', 'ok');
          }, 'image/png');
        };
        img.src = url;
      });
    }

    document.querySelectorAll('[data-utm-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [src, med, camp] = btn.dataset.utmPreset.split('|');
        if (utmSource) utmSource.value = src;
        if (utmMedium) utmMedium.value = med;
        if (utmCampaign) utmCampaign.value = camp;
        renderQR();
        TB.toast(`Applied ${src} UTM preset`, 'ok');
      });
    });

    /* ======================================================================
       TAB 2: CLIENT-SIDE IMAGE COMPRESSOR & WEBP CONVERTER
       ====================================================================== */
    const dropzone = document.getElementById('img-dropzone');
    const fileInput = document.getElementById('img-file-input');
    const sampleImgBtn = document.getElementById('btn-img-sample');
    const formatSelect = document.getElementById('img-format');
    const qualitySlider = document.getElementById('img-quality');
    const qualityValEl = document.getElementById('img-quality-val');
    const maxWidthSelect = document.getElementById('img-max-width');
    const imgWorkspace = document.getElementById('img-results');
    const origPreview = document.getElementById('img-orig-preview');
    const outPreview = document.getElementById('img-out-preview');
    const origMetaEl = document.getElementById('img-orig-meta');
    const outMetaEl = document.getElementById('img-out-meta');
    const savingsBanner = document.getElementById('img-savings-banner');
    const downloadImgBtn = document.getElementById('btn-img-download');

    let imgState = {
      sourceImage: null,
      originalName: 'asset.png',
      originalBytes: 0,
      outputBlob: null,
      outputUrl: null,
      lastRecordedSavings: 0
    };

    function compressCurrentImage(recordStats = false) {
      if (!imgState.sourceImage) return;
      const img = imgState.sourceImage;
      const mime = formatSelect.value;
      const quality = Number(qualitySlider.value) / 100;
      const maxW = Number(maxWidthSelect.value);

      let targetW = img.naturalWidth || img.width;
      let targetH = img.naturalHeight || img.height;
      if (maxW > 0 && targetW > maxW) {
        const ratio = maxW / targetW;
        targetW = Math.round(targetW * ratio);
        targetH = Math.round(targetH * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (mime === 'image/jpeg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, targetW, targetH);
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);

      canvas.toBlob(
        (blob) => {
          if (!blob) return;
          if (imgState.outputUrl) URL.revokeObjectURL(imgState.outputUrl);
          imgState.outputBlob = blob;
          imgState.outputUrl = URL.createObjectURL(blob);

          if (outPreview) outPreview.src = imgState.outputUrl;
          const ext = mime.split('/')[1].toUpperCase();
          if (outMetaEl) {
            outMetaEl.textContent = `${ext} · ${targetW}×${targetH}px · ${TB.formatBytes(blob.size)}`;
          }

          const diff = imgState.originalBytes - blob.size;
          const pct = imgState.originalBytes > 0 ? Math.round((diff / imgState.originalBytes) * 100) : 0;

          if (savingsBanner) {
            if (diff >= 0) {
              savingsBanner.style.backgroundColor = 'var(--status-ok-bg)';
              savingsBanner.style.borderColor = '#B7E0C9';
              savingsBanner.style.color = 'var(--status-ok)';
              savingsBanner.innerHTML = `<span>SAVED ${TB.formatBytes(diff)} (−${pct}% SMALLER)</span><span>${TB.formatBytes(imgState.originalBytes)} → ${TB.formatBytes(blob.size)}</span>`;
            } else {
              savingsBanner.style.backgroundColor = 'var(--status-warn-bg)';
              savingsBanner.style.borderColor = '#E9CFA0';
              savingsBanner.style.color = 'var(--status-warn)';
              savingsBanner.innerHTML = `<span>OUTPUT LARGER BY ${TB.formatBytes(Math.abs(diff))} — TRY WEBP OR LOWER QUALITY</span><span>${TB.formatBytes(imgState.originalBytes)} → ${TB.formatBytes(blob.size)}</span>`;
            }
          }

          if (recordStats && diff > 0) {
            TB.recordTelemetry({ assetsInspected: 1, bytesCompressed: diff });
            imgState.lastRecordedSavings = diff;
          }
        },
        mime,
        quality
      );
    }

    function loadImageFile(file) {
      if (!file || !file.type.startsWith('image/')) {
        TB.toast('Please upload a valid PNG, JPEG, or WebP image.', 'err');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          imgState.sourceImage = img;
          imgState.originalName = file.name || 'image.png';
          imgState.originalBytes = file.size;

          if (origPreview) origPreview.src = reader.result;
          if (origMetaEl) {
            origMetaEl.textContent = `${file.name} · ${img.naturalWidth}×${img.naturalHeight}px · ${TB.formatBytes(file.size)}`;
          }
          if (imgWorkspace) imgWorkspace.style.display = 'block';
          compressCurrentImage(true);
          TB.toast(`Loaded ${file.name} (${TB.formatBytes(file.size)})`, 'ok');
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    }

    if (dropzone && fileInput) {
      dropzone.addEventListener('click', () => fileInput.click());
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dragover');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dragover');
        if (e.dataTransfer.files && e.dataTransfer.files[0]) {
          loadImageFile(e.dataTransfer.files[0]);
        }
      });
      fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files[0]) loadImageFile(fileInput.files[0]);
      });
    }

    if (sampleImgBtn) {
      sampleImgBtn.addEventListener('click', () => {
        // Generate a crisp high-detail editorial test poster PNG via Canvas so users can test real compression immediately
        const c = document.createElement('canvas');
        c.width = 1600;
        c.height = 1000;
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#F8F7F4';
        ctx.fillRect(0, 0, 1600, 1000);
        // Subtle Swiss registration grid & textured halftone dots for realistic PNG entropy
        for (let y = 40; y < 960; y += 24) {
          for (let x = 40; x < 1560; x += 24) {
            const r = ((x * 7 + y * 13) % 5) + 1.5;
            ctx.fillStyle = (x + y) % 48 === 0 ? '#E63B19' : '#D5D2C8';
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.fillStyle = '#141413';
        ctx.fillRect(80, 110, 620, 310);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 74px sans-serif';
        ctx.fillText('TOOLSBLOX', 120, 230);
        ctx.fillStyle = '#E63B19';
        ctx.fillRect(120, 265, 220, 10);
        ctx.fillStyle = '#F8F7F4';
        ctx.font = '28px monospace';
        ctx.fillText('1600×1000 SAMPLE PNG ASSET', 120, 345);

        c.toBlob((blob) => {
          if (!blob) return;
          const file = new File([blob], 'swiss-editorial-poster.png', { type: 'image/png' });
          loadImageFile(file);
        }, 'image/png');
      });
    }

    if (qualitySlider) {
      qualitySlider.addEventListener('input', () => {
        if (qualityValEl) qualityValEl.textContent = `${qualitySlider.value}%`;
        compressCurrentImage(false);
      });
    }
    if (formatSelect) formatSelect.addEventListener('change', () => compressCurrentImage(false));
    if (maxWidthSelect) maxWidthSelect.addEventListener('change', () => compressCurrentImage(false));

    if (downloadImgBtn) {
      downloadImgBtn.addEventListener('click', () => {
        if (!imgState.outputBlob) {
          TB.toast('Upload or generate an image first.', 'err');
          return;
        }
        const ext = formatSelect.value.split('/')[1];
        const stem = imgState.originalName.replace(/\.[^.]+$/, '');
        TB.downloadBlob(imgState.outputBlob, `${stem}-compressed.${ext}`);
        TB.toast(`Downloaded ${stem}-compressed.${ext}`, 'ok');
      });
    }

    /* ======================================================================
       TAB 3: JSON FORMATTER & JWT DECODER
       ====================================================================== */
    const jsonInput = document.getElementById('json-input');
    const jsonOutput = document.getElementById('json-output');
    const jsonStatus = document.getElementById('json-status');
    const jsonIndent = document.getElementById('json-indent');

    const jwtInput = document.getElementById('jwt-input');
    const jwtHeaderOut = document.getElementById('jwt-header-out');
    const jwtPayloadOut = document.getElementById('jwt-payload-out');
    const jwtStatusBadge = document.getElementById('jwt-status-badge');
    const jwtTimeMeta = document.getElementById('jwt-time-meta');

    function highlightJson(prettyText) {
      const escaped = TB.escapeHtml(prettyText);
      return escaped.replace(
        /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g,
        (match) => {
          let cls = 'tok-num';
          if (/^"/.test(match)) {
            cls = /:$/.test(match) ? 'tok-key' : 'tok-str';
          } else if (/true|false/.test(match)) {
            cls = 'tok-bool';
          } else if (/null/.test(match)) {
            cls = 'tok-null';
          }
          return `<span class="${cls}">${match}</span>`;
        }
      );
    }

    function countKeys(obj) {
      if (!obj || typeof obj !== 'object') return 0;
      if (Array.isArray(obj)) return obj.reduce((acc, item) => acc + countKeys(item), 0);
      return Object.keys(obj).length + Object.values(obj).reduce((acc, v) => acc + countKeys(v), 0);
    }

    let lastFormattedJson = '';

    function formatJson(minify = false) {
      if (!jsonInput || !jsonOutput) return;
      const raw = jsonInput.value.trim();
      if (!raw) {
        jsonOutput.innerHTML = '// Paste JSON on the left to validate and highlight.';
        if (jsonStatus) {
          jsonStatus.className = 'badge';
          jsonStatus.textContent = 'WAITING FOR INPUT';
        }
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        const spaces = minify ? 0 : Number(jsonIndent ? jsonIndent.value : 2);
        const formatted = JSON.stringify(parsed, null, spaces);
        lastFormattedJson = formatted;
        jsonOutput.innerHTML = highlightJson(formatted);
        const bytes = new Blob([formatted]).size;
        const keys = countKeys(parsed);
        if (jsonStatus) {
          jsonStatus.className = 'badge badge-ok';
          jsonStatus.textContent = `VALID JSON · ${keys} KEYS · ${TB.formatBytes(bytes)}`;
        }
        TB.recordTelemetry({ assetsInspected: 1 });
      } catch (err) {
        if (jsonStatus) {
          jsonStatus.className = 'badge badge-err';
          jsonStatus.textContent = `SYNTAX ERROR · ${err.message}`;
        }
        jsonOutput.textContent = `Parse Error:\n${err.message}`;
      }
    }

    function decodeBase64Url(segment) {
      const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
      const bin = atob(padded);
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return new TextDecoder().decode(bytes);
    }

    function decodeJwt() {
      if (!jwtInput || !jwtHeaderOut || !jwtPayloadOut) return;
      const token = jwtInput.value.trim();
      if (!token) {
        jwtHeaderOut.textContent = '{}';
        jwtPayloadOut.textContent = '{}';
        if (jwtStatusBadge) {
          jwtStatusBadge.className = 'badge';
          jwtStatusBadge.textContent = 'PASTE JWT TO DECODE';
        }
        return;
      }
      const parts = token.split('.');
      if (parts.length < 2) {
        if (jwtStatusBadge) {
          jwtStatusBadge.className = 'badge badge-err';
          jwtStatusBadge.textContent = 'INVALID JWT STRUCTURE (NEED 3 SEGMENTS)';
        }
        return;
      }
      try {
        const header = JSON.parse(decodeBase64Url(parts[0]));
        const payload = JSON.parse(decodeBase64Url(parts[1]));
        jwtHeaderOut.innerHTML = highlightJson(JSON.stringify(header, null, 2));
        jwtPayloadOut.innerHTML = highlightJson(JSON.stringify(payload, null, 2));

        const now = Math.floor(Date.now() / 1000);
        if (payload.exp) {
          const expired = payload.exp < now;
          if (jwtStatusBadge) {
            jwtStatusBadge.className = expired ? 'badge badge-err' : 'badge badge-ok';
            jwtStatusBadge.textContent = expired
              ? `EXPIRED · ALG ${header.alg || 'UNKNOWN'}`
              : `ACTIVE TOKEN · ALG ${header.alg || 'UNKNOWN'}`;
          }
        } else if (jwtStatusBadge) {
          jwtStatusBadge.className = 'badge badge-ok';
          jwtStatusBadge.textContent = `DECODED · ALG ${header.alg || 'UNKNOWN'}`;
        }

        const timeLines = [];
        if (payload.iat) timeLines.push(`IAT: ${new Date(payload.iat * 1000).toISOString()}`);
        if (payload.exp) timeLines.push(`EXP: ${new Date(payload.exp * 1000).toISOString()}`);
        if (payload.sub) timeLines.push(`SUB: ${payload.sub}`);
        if (jwtTimeMeta) {
          jwtTimeMeta.textContent = timeLines.length ? timeLines.join('  ·  ') : 'No standard iat/exp claims found.';
        }
        TB.recordTelemetry({ assetsInspected: 1 });
      } catch (err) {
        if (jwtStatusBadge) {
          jwtStatusBadge.className = 'badge badge-err';
          jwtStatusBadge.textContent = `DECODE FAILED · ${err.message}`;
        }
      }
    }

    const btnJsonFormat = document.getElementById('btn-json-format');
    const btnJsonMinify = document.getElementById('btn-json-minify');
    const btnJsonCopy = document.getElementById('btn-json-copy');
    const btnJsonPaste = document.getElementById('btn-json-paste');
    const btnJwtPaste = document.getElementById('btn-jwt-paste');
    const btnJwtSample = document.getElementById('btn-jwt-sample');

    if (btnJsonFormat) btnJsonFormat.addEventListener('click', () => formatJson(false));
    if (btnJsonMinify) btnJsonMinify.addEventListener('click', () => formatJson(true));
    if (jsonIndent) jsonIndent.addEventListener('change', () => formatJson(false));
    if (jsonInput) jsonInput.addEventListener('input', () => formatJson(false));
    if (btnJsonCopy) {
      btnJsonCopy.addEventListener('click', () => {
        if (!lastFormattedJson) return;
        TB.copyText(lastFormattedJson, 'Copied formatted JSON to clipboard');
      });
    }
    if (btnJsonPaste) {
      btnJsonPaste.addEventListener('click', () => TB.pasteFromClipboard(jsonInput, () => formatJson(false)));
    }
    if (jwtInput) jwtInput.addEventListener('input', decodeJwt);
    if (btnJwtPaste) {
      btnJwtPaste.addEventListener('click', () => TB.pasteFromClipboard(jwtInput, decodeJwt));
    }
    if (btnJwtSample) {
      btnJwtSample.addEventListener('click', () => {
        const header = btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).replace(/=+$/, '');
        const now = Math.floor(Date.now() / 1000);
        const payload = btoa(
          JSON.stringify({
            sub: 'usr_9482104',
            name: 'ToolsBlox Creator',
            role: 'pro_developer',
            iat: now - 120,
            exp: now + 86400
          })
        ).replace(/=+$/, '');
        jwtInput.value = `${header}.${payload}.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c`;
        decodeJwt();
        TB.toast('Loaded sample active JWT token', 'ok');
      });
    }

    /* ======================================================================
       TAB 4: YOUTUBE / TIKTOK HOOK & TITLE A/B PREVIEWER
       ====================================================================== */
    const titleA = document.getElementById('hook-title-a');
    const titleB = document.getElementById('hook-title-b');
    const channelInput = document.getElementById('hook-channel');
    const thumbIdInput = document.getElementById('hook-yt-thumb');

    function truncateVisual(str, limit) {
      const s = (str || '').trim();
      if (s.length <= limit) return TB.escapeHtml(s);
      const visible = TB.escapeHtml(s.slice(0, limit));
      const cut = TB.escapeHtml(s.slice(limit));
      return `${visible}<span class="trunc-highlight" title="Truncated on this surface">${cut}</span>`;
    }

    function scoreTitle(str) {
      const s = (str || '').trim();
      const len = s.length;
      let score = 55;
      const notes = [];
      if (len >= 35 && len <= 58) {
        score += 20;
        notes.push('Optimal length (35–58)');
      } else if (len > 60) {
        score -= 10;
        notes.push('Truncates on mobile');
      } else if (len < 20) {
        score -= 8;
        notes.push('Too short for context');
      }
      if (/\d/.test(s)) {
        score += 10;
        notes.push('Specific number');
      }
      if (/\b(how|why|stop|free|secret|mistake|fast|tested|built|real|without|actually)\b/i.test(s)) {
        score += 10;
        notes.push('Curiosity / utility trigger');
      }
      const upperRatio = len ? (s.replace(/[^A-Z]/g, '').length / len) : 0;
      if (upperRatio > 0.55) {
        score -= 12;
        notes.push('Excessive ALL-CAPS');
      }
      return { score: Math.max(10, Math.min(99, score)), notes };
    }

    function renderHookPreview() {
      const chan = (channelInput && channelInput.value.trim()) || 'ToolsBlox Studio';
      const ytThumbId = thumbIdInput ? thumbIdInput.value.trim() : '';
      const thumbImgUrl = /^[a-zA-Z0-9_-]{11}$/.test(ytThumbId)
        ? `https://i.ytimg.com/vi/${ytThumbId}/hqdefault.jpg`
        : '';

      [
        { key: 'a', val: titleA ? titleA.value : '' },
        { key: 'b', val: titleB ? titleB.value : '' }
      ].forEach(({ key, val }) => {
        const dEl = document.getElementById(`hook-${key}-desktop`);
        const mEl = document.getElementById(`hook-${key}-mobile`);
        const tEl = document.getElementById(`hook-${key}-tiktok`);
        const cEl = document.getElementById(`hook-${key}-meta`);
        const sEl = document.getElementById(`hook-${key}-score`);
        const imgEl = document.getElementById(`hook-${key}-thumb`);

        if (dEl) dEl.innerHTML = truncateVisual(val, 60);
        if (mEl) mEl.innerHTML = truncateVisual(val, 48);
        if (tEl) tEl.innerHTML = `${truncateVisual(val, 38)} <span style="color:#A6A49C;">...more</span>`;
        if (cEl) cEl.textContent = `${chan} · 142K views · 2 hours ago`;

        const audit = scoreTitle(val);
        if (sEl) {
          sEl.textContent = `CTR SCORE ${audit.score}/100 · ${val.length} CHARS · ${audit.notes.join(' · ') || 'Baseline'}`;
        }
        if (imgEl) {
          if (thumbImgUrl) {
            imgEl.innerHTML = `<img src="${thumbImgUrl}" alt="Thumbnail preview" /><span class="feed-duration">11:42</span>`;
          } else {
            imgEl.innerHTML = `<span class="mono" style="font-size:0.74rem;color:var(--ink-muted);">16:9 THUMBNAIL · VARIANT ${key.toUpperCase()}</span><span class="feed-duration">11:42</span>`;
          }
        }
      });
    }

    [titleA, titleB, channelInput, thumbIdInput].forEach((el) => {
      if (el) el.addEventListener('input', renderHookPreview);
    });

    const btnShareSuite = document.getElementById('btn-suite-share');
    if (btnShareSuite) {
      btnShareSuite.addEventListener('click', () => {
        if (activeTab === 'qr') {
          TB.copyShareLink({
            tab: 'qr',
            url: qrBaseUrl.value,
            utm_source: utmSource.value,
            utm_medium: utmMedium.value,
            utm_campaign: utmCampaign.value
          });
        } else if (activeTab === 'hook') {
          TB.copyShareLink({
            tab: 'hook',
            a: titleA.value,
            b: titleB.value,
            ch: channelInput.value
          });
        } else {
          TB.copyShareLink({ tab: activeTab });
        }
      });
    }

    // Hydrate from URL query parameters
    const params = new URLSearchParams(window.location.search);
    if (params.get('url') && qrBaseUrl) qrBaseUrl.value = params.get('url');
    if (params.get('utm_source') && utmSource) utmSource.value = params.get('utm_source');
    if (params.get('utm_medium') && utmMedium) utmMedium.value = params.get('utm_medium');
    if (params.get('utm_campaign') && utmCampaign) utmCampaign.value = params.get('utm_campaign');
    if (params.get('a') && titleA) titleA.value = params.get('a');
    if (params.get('b') && titleB) titleB.value = params.get('b');
    if (params.get('ch') && channelInput) channelInput.value = params.get('ch');

    switchTab(params.get('tab') || 'qr', false);
    renderQR();
    formatJson(false);
    decodeJwt();
    renderHookPreview();

    if (params.get('focus') === 'utm' && utmSource) {
      setTimeout(() => utmSource.focus(), 100);
    }
  });
})();
