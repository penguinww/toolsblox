/* ==========================================================================
   ToolsBlox Shared Vercel Serverless Helpers (Zero External Dependencies)
   ========================================================================== */

'use strict';

const SERVER_VERSION = '2.6.0';
const DEFAULT_UPSTREAM_ENGINE = 'https://toolsblox.onrender.com';
const VERCEL_SAFE_STREAM_BYTES = 3.8 * 1024 * 1024; // Stay safely under Vercel Hobby 4.5MB response cap

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Disposition, Content-Length, X-ToolsBlox-Client, X-ToolsBlox-Format, X-ToolsBlox-Runtime'
  );
}

function handleOptions(req, res) {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}

function sendJson(res, status, obj) {
  setCors(res);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.status(status).send(JSON.stringify(obj));
}

function validateVideoId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(id);
}

function sanitizeFilename(raw, fallback) {
  const clean = String(raw || fallback || 'video')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 60);
  return clean || fallback || 'video';
}

function getUpstreamBase() {
  const envUrl = (process.env.MEDIA_ENGINE_URL || process.env.RENDER_BACKEND_URL || DEFAULT_UPSTREAM_ENGINE).trim();
  return envUrl ? envUrl.replace(/\/$/, '') : '';
}

function getCookieHeader() {
  const raw = (process.env.YOUTUBE_COOKIE || '').trim();
  if (raw) return raw;
  const b64 = (process.env.YOUTUBE_COOKIES_B64 || '').trim();
  if (!b64) return '';
  try {
    const text = Buffer.from(b64, 'base64').toString('utf8');
    // Convert Netscape cookies.txt lines into Cookie header key=value pairs
    const pairs = [];
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split('\t');
      if (parts.length >= 7 && parts[5] && parts[6]) {
        pairs.push(`${parts[5]}=${parts[6]}`);
      }
    }
    return pairs.length ? pairs.join('; ') : text.trim();
  } catch {
    return '';
  }
}

/**
 * Layer 1: Optional Cobalt API extraction (self-hosted or managed Cobalt URL via COBALT_API_URL)
 */
async function extractViaCobalt(videoId, format) {
  const cobaltUrl = (process.env.COBALT_API_URL || '').trim();
  if (!cobaltUrl) return null;

  const isAudio = format === 'mp3-320';
  const qualityMap = { 'mp4-4k': '2160', 'mp4-1080': '1080', 'mp4-720': '720' };
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json'
  };
  if (process.env.COBALT_API_KEY) {
    headers.Authorization = `Api-Key ${process.env.COBALT_API_KEY.trim()}`;
  }

  const resp = await fetch(cobaltUrl, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(15000),
    body: JSON.stringify({
      url: `https://www.youtube.com/watch?v=${videoId}`,
      downloadMode: isAudio ? 'audio' : 'auto',
      videoQuality: qualityMap[format] || '1080',
      audioFormat: 'mp3',
      audioBitrate: '320',
      filenameStyle: 'basic'
    })
  });

  if (!resp.ok) {
    throw new Error(`Cobalt HTTP ${resp.status}`);
  }
  const data = await resp.json();
  if ((data.status === 'tunnel' || data.status === 'redirect') && data.url) {
    return {
      url: data.url,
      ext: isAudio ? 'mp3' : 'mp4',
      contentType: isAudio ? 'audio/mpeg' : 'video/mp4',
      source: 'cobalt'
    };
  }
  throw new Error(`Cobalt status: ${data.status || 'unknown'} (${data.error?.code || 'no url'})`);
}

/**
 * Layer 2: Direct YouTube Innertube API (works natively on Vercel with optional YOUTUBE_COOKIE / YOUTUBE_COOKIES_B64)
 */
async function extractViaInnertube(videoId, format) {
  const cookieHeader = getCookieHeader();
  const maxHeight = format === 'mp4-720' ? 720 : format === 'mp4-4k' ? 2160 : 1080;
  const wantAudio = format === 'mp3-320';

  const clients = [
    {
      name: 'ANDROID_VR',
      ua: 'com.google.android.apps.youtube.vr.oculus/1.56.21 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
      ctx: {
        clientName: 'ANDROID_VR',
        clientVersion: '1.56.21',
        deviceMake: 'Oculus',
        deviceModel: 'Quest 3',
        androidSdkVersion: 32,
        osName: 'Android',
        osVersion: '12L',
        hl: 'en',
        gl: 'US'
      }
    },
    {
      name: 'IOS',
      ua: 'com.google.ios.youtube/19.29.1 (iPhone16,2; U; CPU iOS 17_5_1 like Mac OS X;)',
      ctx: {
        clientName: 'IOS',
        clientVersion: '19.29.1',
        deviceMake: 'Apple',
        deviceModel: 'iPhone16,2',
        osName: 'iPhone',
        osVersion: '17.5.1.21F90',
        hl: 'en',
        gl: 'US'
      }
    },
    {
      name: 'WEB',
      ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      ctx: {
        clientName: 'WEB',
        clientVersion: '2.20250101.01.00',
        hl: 'en',
        gl: 'US'
      }
    }
  ];

  let lastReason = 'No playable direct formats returned';

  for (const c of clients) {
    const headers = {
      'Content-Type': 'application/json',
      'User-Agent': c.ua
    };
    if (cookieHeader && c.name === 'WEB') {
      headers.Cookie = cookieHeader;
    }

    try {
      const resp = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          videoId,
          context: { client: c.ctx }
        })
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const status = data.playabilityStatus?.status;
      if (status && status !== 'OK') {
        lastReason = `${c.name}: ${status} (${data.playabilityStatus?.reason || 'blocked'})`;
        continue;
      }

      const formats = data.streamingData?.formats || [];
      const adaptive = data.streamingData?.adaptiveFormats || [];

      if (wantAudio) {
        const audioCandidates = adaptive
          .filter((f) => f.url && /audio\/mp4|audio\/webm/i.test(f.mimeType || ''))
          .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
        if (audioCandidates[0]) {
          const isM4a = /audio\/mp4/i.test(audioCandidates[0].mimeType || '');
          return {
            url: audioCandidates[0].url,
            ext: isM4a ? 'm4a' : 'webm',
            contentType: isM4a ? 'audio/mp4' : 'audio/webm',
            contentLength: Number(audioCandidates[0].contentLength || 0),
            source: `innertube:${c.name}`
          };
        }
      }

      const videoCandidates = formats
        .filter((f) => f.url && /video\/mp4/i.test(f.mimeType || '') && (f.height || 0) <= maxHeight)
        .sort((a, b) => (b.height || 0) - (a.height || 0));

      const chosen = videoCandidates[0] || formats.find((f) => f.url);
      if (chosen && chosen.url) {
        return {
          url: chosen.url,
          ext: 'mp4',
          contentType: 'video/mp4',
          contentLength: Number(chosen.contentLength || 0),
          source: `innertube:${c.name}`
        };
      }
    } catch (err) {
      lastReason = `${c.name}: ${err.message}`;
    }
  }

  return { blocked: true, reason: lastReason };
}

module.exports = {
  SERVER_VERSION,
  VERCEL_SAFE_STREAM_BYTES,
  setCors,
  handleOptions,
  sendJson,
  validateVideoId,
  sanitizeFilename,
  getUpstreamBase,
  getCookieHeader,
  extractViaCobalt,
  extractViaInnertube
};
