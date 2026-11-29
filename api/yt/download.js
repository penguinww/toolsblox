'use strict';

const {
  VERCEL_SAFE_STREAM_BYTES,
  setCors,
  handleOptions,
  sendJson,
  validateVideoId,
  sanitizeFilename,
  getUpstreamBase,
  getApifyConfig,
  startApifyRun,
  getApifyRun,
  resolveApifyRunDownload,
  extractViaCobalt,
  extractViaInnertube
} = require('../_lib/common');

async function deliverDirectUrl(req, res, extracted, safeName) {
  const filename = `${safeName}.${extracted.ext || 'mp4'}`;
  const preferJsonRedirect = req.query.mode === 'json';

  // For files known to exceed Vercel Hobby's 4.5MB response limit, redirect directly to the stream
  if (extracted.contentLength && extracted.contentLength > VERCEL_SAFE_STREAM_BYTES) {
    if (preferJsonRedirect) {
      return sendJson(res, 200, {
        ok: true,
        mode: 'redirect',
        downloadUrl: extracted.url,
        filename,
        contentType: extracted.contentType || 'video/mp4',
        source: extracted.source
      });
    }
    setCors(res);
    res.setHeader('Location', extracted.url);
    res.setHeader('X-ToolsBlox-Runtime', 'vercel-serverless');
    res.setHeader('X-ToolsBlox-Client', extracted.source);
    return res.status(302).end();
  }

  // Try streaming small files directly so Content-Disposition forces Gallery/Downloads save
  const upstream = await fetch(extracted.url, {
    signal: AbortSignal.timeout(25000),
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' }
  });

  if (!upstream.ok) {
    throw new Error(`Direct stream HTTP ${upstream.status}`);
  }

  const cLen = Number(upstream.headers.get('content-length') || 0);
  if (cLen > VERCEL_SAFE_STREAM_BYTES) {
    if (preferJsonRedirect) {
      return sendJson(res, 200, {
        ok: true,
        mode: 'redirect',
        downloadUrl: extracted.url,
        filename,
        contentType: upstream.headers.get('content-type') || extracted.contentType || 'video/mp4',
        source: extracted.source
      });
    }
    setCors(res);
    res.setHeader('Location', extracted.url);
    return res.status(302).end();
  }

  const buf = Buffer.from(await upstream.arrayBuffer());
  if (buf.length === 0) {
    throw new Error('Direct stream returned 0 bytes');
  }

  setCors(res);
  res.setHeader('Content-Type', upstream.headers.get('content-type') || extracted.contentType || 'video/mp4');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Length', String(buf.length));
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-ToolsBlox-Runtime', 'vercel-serverless');
  res.setHeader('X-ToolsBlox-Client', extracted.source);
  return res.status(200).send(buf);
}

module.exports = async function handler(req, res) {
  if (handleOptions(req, res)) return;

  const videoId = String(req.query.v || '').trim();
  const format = String(req.query.format || 'mp4-1080').trim();
  const safeName = sanitizeFilename(req.query.filename, videoId);

  if (!validateVideoId(videoId)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'INVALID_VIDEO_ID',
      message: 'Invalid 11-character YouTube Video ID.'
    });
  }

  const errors = [];

  // Layer 0: Apify streamers/youtube-video-downloader (if APIFY_API_TOKEN is set in Vercel env vars)
  const apify = getApifyConfig();
  if (apify.enabled) {
    try {
      let run = await startApifyRun(videoId, format, 25);
      let status = String((run && run.status) || '').toUpperCase();

      // For direct browser visits (non-JSON), wait one more window before returning poll status
      if ((status === 'READY' || status === 'RUNNING') && req.query.mode !== 'json' && run.id) {
        run = await getApifyRun(run.id, 25);
        status = String((run && run.status) || '').toUpperCase();
      }

      if (status === 'SUCCEEDED') {
        const resolved = await resolveApifyRunDownload(run, format);
        const filename = `${safeName}.${resolved.ext || 'mp4'}`;
        if (req.query.mode === 'json') {
          return sendJson(res, 200, {
            ok: true,
            mode: 'redirect',
            status: 'SUCCEEDED',
            downloadUrl: resolved.downloadUrl,
            filename,
            size: resolved.size || 0,
            source: resolved.source
          });
        }
        setCors(res);
        res.setHeader('Location', resolved.downloadUrl);
        res.setHeader('X-ToolsBlox-Runtime', 'vercel-serverless');
        res.setHeader('X-ToolsBlox-Client', resolved.source);
        return res.status(302).end();
      }

      if ((status === 'READY' || status === 'RUNNING') && run && run.id) {
        return sendJson(res, 200, {
          ok: true,
          mode: 'poll',
          runId: run.id,
          status,
          statusMessage: run.statusMessage || 'Downloading & converting video on Apify cloud...',
          filename: `${safeName}.${format === 'mp3-320' ? 'mp3' : format === 'srt-en' ? 'srt' : 'mp4'}`,
          source: 'apify'
        });
      }

      throw new Error(`Apify run ${status || 'FAILED'}: ${(run && run.statusMessage) || 'unknown error'}`);
    } catch (err) {
      console.error(`[Vercel /api/yt/download] Apify failed v=${videoId}:`, err.message);
      errors.push(`apify: ${err.message}`);
    }
  }

  // Layer 1: Cobalt API (if configured via COBALT_API_URL in Vercel Environment Variables)
  if ((process.env.COBALT_API_URL || '').trim() && format !== 'srt-en') {
    try {
      const cob = await extractViaCobalt(videoId, format);
      if (cob && cob.url) {
        return await deliverDirectUrl(req, res, cob, safeName);
      }
    } catch (err) {
      console.error(`[Vercel /api/yt/download] Cobalt failed v=${videoId}:`, err.message);
      errors.push(`cobalt: ${err.message}`);
    }
  }

  // Layer 2: Direct YouTube Innertube API (fast native serverless extraction; supports YOUTUBE_COOKIE / YOUTUBE_COOKIES_B64)
  if (format !== 'srt-en') {
    try {
      const inn = await extractViaInnertube(videoId, format);
      if (inn && inn.url) {
        return await deliverDirectUrl(req, res, inn, safeName);
      }
      if (inn && inn.reason) {
        errors.push(`innertube: ${inn.reason}`);
      }
    } catch (err) {
      console.error(`[Vercel /api/yt/download] Innertube failed v=${videoId}:`, err.message);
      errors.push(`innertube: ${err.message}`);
    }
  }

  // Layer 3: Fallback to upstream yt-dlp Media Engine (Render or custom MEDIA_ENGINE_URL)
  const upstreamBase = getUpstreamBase();
  if (upstreamBase) {
    const upstreamUrl = `${upstreamBase}/api/yt/download?v=${encodeURIComponent(videoId)}&format=${encodeURIComponent(format)}&filename=${encodeURIComponent(safeName)}`;

    try {
      const upResp = await fetch(upstreamUrl, { signal: AbortSignal.timeout(48000) });
      const upType = (upResp.headers.get('content-type') || '').toLowerCase();

      if (!upResp.ok || upType.includes('application/json')) {
        let upJson = null;
        try {
          upJson = await upResp.json();
        } catch {
          upJson = null;
        }
        return sendJson(res, upResp.status >= 400 ? upResp.status : 502, {
          ok: false,
          error: (upJson && upJson.error) || 'YOUTUBE_BLOCKED',
          message:
            (upJson && upJson.message) ||
            'YouTube blocked this download on both Vercel and the upstream media engine.',
          runtime: 'vercel-serverless',
          detail: (upJson && upJson.detail) || errors.join(' | ')
        });
      }

      // Check size safely under Vercel's 4.5MB response limit; if larger, return upstream redirect URL
      const upLen = Number(upResp.headers.get('content-length') || 0);
      if (upLen > VERCEL_SAFE_STREAM_BYTES) {
        if (req.query.mode === 'json') {
          return sendJson(res, 200, {
            ok: true,
            mode: 'redirect',
            downloadUrl: upstreamUrl,
            filename: `${safeName}.${format === 'mp3-320' ? 'mp3' : format === 'srt-en' ? 'srt' : 'mp4'}`,
            contentType: upType || 'video/mp4',
            source: 'upstream-engine'
          });
        }
        setCors(res);
        res.setHeader('Location', upstreamUrl);
        return res.status(302).end();
      }

      // Read first chunks safely up to VERCEL_SAFE_STREAM_BYTES so we NEVER return a 0-byte 200
      const reader = upResp.body && typeof upResp.body.getReader === 'function' ? upResp.body.getReader() : null;
      if (reader) {
        const chunks = [];
        let total = 0;
        let overflowed = false;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength > 0) {
            total += value.byteLength;
            if (total > VERCEL_SAFE_STREAM_BYTES) {
              overflowed = true;
              reader.cancel().catch(() => {});
              break;
            }
            chunks.push(Buffer.from(value));
          }
        }

        if (overflowed) {
          if (req.query.mode === 'json') {
            return sendJson(res, 200, {
              ok: true,
              mode: 'redirect',
              downloadUrl: upstreamUrl,
              filename: `${safeName}.${format === 'mp3-320' ? 'mp3' : 'mp4'}`,
              contentType: upType || 'video/mp4',
              source: 'upstream-engine'
            });
          }
          setCors(res);
          res.setHeader('Location', upstreamUrl);
          return res.status(302).end();
        }

        if (total === 0) {
          errors.push('upstream: returned HTTP 200 with 0 bytes (redeploy Render to v2.5+)');
        } else {
          const outBuf = Buffer.concat(chunks, total);
          setCors(res);
          res.setHeader('Content-Type', upResp.headers.get('content-type') || 'video/mp4');
          res.setHeader(
            'Content-Disposition',
            upResp.headers.get('content-disposition') || `attachment; filename="${safeName}.mp4"`
          );
          res.setHeader('Content-Length', String(outBuf.length));
          res.setHeader('Cache-Control', 'no-store');
          res.setHeader('X-ToolsBlox-Runtime', 'vercel-serverless');
          res.setHeader('X-ToolsBlox-Client', upResp.headers.get('x-toolsblox-client') || 'upstream-engine');
          return res.status(200).send(outBuf);
        }
      }
    } catch (err) {
      console.error(`[Vercel /api/yt/download] Upstream failed v=${videoId}:`, err.message);
      errors.push(`upstream: ${err.message}`);
    }
  }

  return sendJson(res, 502, {
    ok: false,
    error: 'YOUTUBE_BLOCKED',
    message:
      'YouTube blocked this download from cloud server IPs. Configure COBALT_API_URL or YOUTUBE_COOKIE in Vercel Environment Variables (or redeploy Render) for reliable downloads.',
    runtime: 'vercel-serverless',
    detail: errors.join(' | ') || 'All extraction layers returned 0 bytes.'
  });
};
