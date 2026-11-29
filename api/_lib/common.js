/* ==========================================================================
   ToolsBlox Shared Vercel Serverless Helpers (Zero External Dependencies)
   Supports: Apify Actor (streamers/youtube-video-downloader), Cobalt, Innertube, Render fallback
   ========================================================================== */

'use strict';

const SERVER_VERSION = '2.7.0';
const DEFAULT_UPSTREAM_ENGINE = 'https://toolsblox.onrender.com';
const DEFAULT_APIFY_ACTOR = 'streamers~youtube-video-downloader';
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

function getApifyConfig() {
  const token = (process.env.APIFY_API_TOKEN || '').trim();
  const actor = (process.env.APIFY_ACTOR_ID || DEFAULT_APIFY_ACTOR).trim().replace('/', '~');
  return { token, actor, enabled: Boolean(token) };
}

function appendAttachmentParam(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.hostname === 'api.apify.com' && u.pathname.includes('/key-value-stores/')) {
      u.searchParams.set('attachment', 'true');
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

function buildApifyInput(videoId, format) {
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const input = {
    videos: [{ url }],
    storeInKVStore: true,
    preferredQuality: '1080p',
    preferredFormat: 'mp4',
    filenameTemplateParts: ['title'],
    transcriptionAndSubtitle: 'NONE'
  };

  if (format === 'mp4-720') {
    input.preferredQuality = '720p';
    input.preferredFormat = 'mp4';
  } else if (format === 'mp4-4k') {
    input.preferredQuality = '2160p';
    input.preferredFormat = 'mp4';
  } else if (format === 'mp3-320') {
    input.preferredQuality = '720p';
    input.preferredFormat = 'mp3';
  } else if (format === 'srt-en') {
    input.preferredQuality = '360p';
    input.preferredFormat = 'mp4';
    input.transcriptionAndSubtitle = 'ALWAYS_SUBTITLES';
  }

  return input;
}

/**
 * Starts an Apify streamers/youtube-video-downloader run and waits up to waitSec seconds.
 */
async function startApifyRun(videoId, format, waitSec = 25) {
  const { token, actor, enabled } = getApifyConfig();
  if (!enabled) return null;

  const input = buildApifyInput(videoId, format);
  const endpoint = `https://api.apify.com/v2/acts/${encodeURIComponent(actor)}/runs?waitForFinish=${waitSec}`;

  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    signal: AbortSignal.timeout((waitSec + 10) * 1000),
    body: JSON.stringify(input)
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Apify start HTTP ${resp.status}: ${errText.slice(0, 180)}`);
  }

  const json = await resp.json();
  return json && json.data ? json.data : json;
}

/**
 * Fetches current state of an existing Apify run (optionally waiting up to waitSec).
 */
async function getApifyRun(runId, waitSec = 0) {
  const { token, enabled } = getApifyConfig();
  if (!enabled) throw new Error('APIFY_API_TOKEN is not configured');

  const qs = waitSec > 0 ? `?waitForFinish=${waitSec}` : '';
  const resp = await fetch(`https://api.apify.com/v2/actor-runs/${encodeURIComponent(runId)}${qs}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout((waitSec + 10) * 1000)
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Apify run status HTTP ${resp.status}: ${errText.slice(0, 180)}`);
  }
  const json = await resp.json();
  return json && json.data ? json.data : json;
}

function findMediaUrlInObject(obj, preferSubtitle) {
  if (!obj || typeof obj !== 'object') return null;

  if (preferSubtitle) {
    for (const k of ['subtitlesUrl', 'subtitleUrl', 'srtUrl', 'transcriptUrl', 'subtitles']) {
      const val = obj[k];
      if (typeof val === 'string' && /^https?:\/\//i.test(val)) return val;
    }
  }

  // Known direct download field names across Apify YouTube downloader actors
  for (const k of ['downloadUrl', 'download_url', 'videoUrl', 'fileUrl', 'kvStoreUrl', 'outputUrl', 'mediaUrl']) {
    const val = obj[k];
    if (typeof val === 'string' && /^https?:\/\//i.test(val)) return val;
  }

  // Any value pointing to Apify Key-Value Store records
  for (const val of Object.values(obj)) {
    if (typeof val === 'string' && /api\.apify\.com\/v2\/key-value-stores\/.+\/records\//i.test(val)) {
      return val;
    }
    if (val && typeof val === 'object') {
      const nested = findMediaUrlInObject(val, preferSubtitle);
      if (nested) return nested;
    }
  }
  return null;
}

/**
 * Given a SUCCEEDED Apify run object, extracts the direct download URL from its dataset
 * or falls back to inspecting the run's default Key-Value Store keys.
 */
async function resolveApifyRunDownload(run, format) {
  const { token } = getApifyConfig();
  const preferSubtitle = format === 'srt-en';

  // 1. Check default dataset items
  if (run.defaultDatasetId) {
    const dsResp = await fetch(
      `https://api.apify.com/v2/datasets/${encodeURIComponent(run.defaultDatasetId)}/items?clean=true&limit=5`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000)
      }
    );
    if (dsResp.ok) {
      const items = await dsResp.json();
      if (Array.isArray(items) && items.length > 0) {
        const first = items[0];
        if (first && first.error && !findMediaUrlInObject(first, preferSubtitle)) {
          throw new Error(String(first.error));
        }
        const foundUrl = findMediaUrlInObject(first, preferSubtitle);
        if (foundUrl) {
          return {
            downloadUrl: appendAttachmentParam(foundUrl),
            ext: format === 'mp3-320' ? 'mp3' : format === 'srt-en' ? 'srt' : 'mp4',
            source: 'apify'
          };
        }
      }
    }
  }

  // 2. Fallback: inspect run's default Key-Value Store keys directly
  if (run.defaultKeyValueStoreId) {
    const kvResp = await fetch(
      `https://api.apify.com/v2/key-value-stores/${encodeURIComponent(run.defaultKeyValueStoreId)}/keys?limit=25`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(10000)
      }
    );
    if (kvResp.ok) {
      const kvJson = await kvResp.json();
      const keys = (kvJson && kvJson.data && kvJson.data.items) || [];
      const mediaKey = keys.find((k) => {
        const name = String(k.key || '');
        if (name === 'INPUT' || name === 'OUTPUT' || name === 'SDK_SESSION_POOL_STATE') return false;
        if (preferSubtitle) return /\.(srt|vtt|txt)$/i.test(name);
        return /\.(mp4|mp3|m4a|webm|mkv|mov|avi|ogg|wav)$/i.test(name);
      }) || keys.find((k) => k.key && k.key !== 'INPUT' && Number(k.size || 0) > 10000);

      if (mediaKey && mediaKey.key) {
        const recordUrl = `https://api.apify.com/v2/key-value-stores/${encodeURIComponent(run.defaultKeyValueStoreId)}/records/${encodeURIComponent(mediaKey.key)}?attachment=true`;
        const extMatch = String(mediaKey.key).match(/\.([a-z0-9]+)$/i);
        return {
          downloadUrl: recordUrl,
          ext: extMatch ? extMatch[1].toLowerCase() : format === 'mp3-320' ? 'mp3' : 'mp4',
          size: Number(mediaKey.size || 0),
          source: 'apify-kv'
        };
      }
    }
  }

  throw new Error('Apify run succeeded but no downloadable video file was found in storage.');
}

function getCookieHeader() {
  const raw = (process.env.YOUTUBE_COOKIE || '').trim();
  if (raw) return raw;
  const b64 = (process.env.YOUTUBE_COOKIES_B64 || '').trim();
  if (!b64) return '';
  try {
    const text = Buffer.from(b64, 'base64').toString('utf8');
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

  if (!resp.ok) throw new Error(`Cobalt HTTP ${resp.status}`);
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
    if (cookieHeader && c.name === 'WEB') headers.Cookie = cookieHeader;

    try {
      const resp = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({ videoId, context: { client: c.ctx } })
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
  getApifyConfig,
  startApifyRun,
  getApifyRun,
  resolveApifyRunDownload,
  getCookieHeader,
  extractViaCobalt,
  extractViaInnertube
};
