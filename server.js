#!/usr/bin/env node
/**
 * ToolsBlox Zero-Dependency Server & Media Engine (v2.5)
 * - Serves static HTML/CSS/JS files cleanly
 * - /api/health                 -> reports server version, yt-dlp version, ffmpeg & config flags
 * - /api/yt/debug               -> live diagnostic endpoint for troubleshooting Render deployments
 * - /api/yt/info                -> extracts live YouTube metadata (yt-dlp + oEmbed fallback)
 * - /api/yt/download            -> first-chunk-buffered streaming via yt-dlp with modern client cascade
 * - /api/roblox/*               -> CORS-safe proxy for public RoProxy endpoints
 *
 * Optional Environment Variables (configure in Render Dashboard -> Environment):
 * - YT_DLP_PROXY        : Optional HTTP/SOCKS5 proxy URL for yt-dlp (e.g. residential proxy)
 * - YOUTUBE_COOKIES_B64 : Optional base64-encoded Netscape cookies.txt to bypass cloud IP bot checks
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

const SERVER_VERSION = '2.5.0';
const PORT = Number(process.env.PORT || 8787);
const ROOT = __dirname;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

// Ordered cookieless player client groups optimized for Render's 0.1 vCPU budget:
// 1. default (lets modern yt-dlp use tv_samsung/tv/web_embedded + Node JS runtime)
// 2. android,ios (mobile Innertube clients that skip web JS challenges)
// 3. tv,tv_embedded,web_embedded (smart TV / embed fallbacks)
// 4. android_vr,mweb,web (VR + mobile web final fallback)
const CLIENT_GROUPS = [
  { name: 'default', extractorArgs: null },
  { name: 'android,ios', extractorArgs: 'youtube:player_client=android,ios' },
  { name: 'tv,web_embedded', extractorArgs: 'youtube:player_client=tv,tv_embedded,web_embedded' },
  { name: 'android_vr,mweb,web', extractorArgs: 'youtube:player_client=android_vr,mweb,web' }
];

const RETRY_DELAY_MS = 600;
const FIRST_CHUNK_TIMEOUT_MS = 22000;
const OVERALL_DOWNLOAD_BUDGET_MS = 75000;

function hasCommand(cmd) {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function detectYtDlpInfo() {
  if (!hasCommand('yt-dlp')) {
    return { ready: false, version: null, supportsJsRuntimes: false };
  }
  let version = 'unknown';
  let supportsJsRuntimes = false;
  try {
    version = execFileSync('yt-dlp', ['--version'], { encoding: 'utf8', timeout: 5000 }).trim();
  } catch {
    // Keep unknown
  }
  try {
    const help = execFileSync('yt-dlp', ['--help'], { encoding: 'utf8', timeout: 5000 });
    supportsJsRuntimes = help.includes('--js-runtimes');
  } catch {
    supportsJsRuntimes = false;
  }
  return { ready: true, version, supportsJsRuntimes };
}

function setupOptionalCookiesFile() {
  const b64 = (process.env.YOUTUBE_COOKIES_B64 || '').trim();
  if (!b64) return null;
  try {
    const decoded = Buffer.from(b64, 'base64').toString('utf8');
    if (!decoded.trim()) return null;
    const cookiePath = path.join(os.tmpdir(), 'toolsblox-yt-cookies.txt');
    fs.writeFileSync(cookiePath, decoded, { mode: 0o600 });
    return cookiePath;
  } catch (err) {
    console.error('[ToolsBlox] Failed to decode YOUTUBE_COOKIES_B64:', err.message);
    return null;
  }
}

const YT_DLP_INFO = detectYtDlpInfo();
const YT_DLP_READY = YT_DLP_INFO.ready;
const FFMPEG_READY = hasCommand('ffmpeg');
const COOKIES_FILE = setupOptionalCookiesFile();
const YT_DLP_PROXY = (process.env.YT_DLP_PROXY || '').trim() || null;

function corsHeaders(extra = {}) {
  return Object.assign(
    {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Expose-Headers': 'Content-Disposition, Content-Length, X-ToolsBlox-Client, X-ToolsBlox-Format'
    },
    extra
  );
}

function sendJson(res, status, obj) {
  if (res.headersSent) return;
  res.writeHead(status, corsHeaders({ 'Content-Type': 'application/json; charset=utf-8' }));
  res.end(JSON.stringify(obj));
}

function validateVideoId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(id);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function classifyYtDlpError(stderr) {
  const s = String(stderr || '');
  if (/video unavailable|private video|has been removed|this video is no longer available|members-only|incomplete youtube id/i.test(s)) {
    return {
      code: 'VIDEO_UNAVAILABLE',
      httpStatus: 404,
      fatal: true,
      message: 'This YouTube video is unavailable, private, or cannot be accessed.'
    };
  }
  if (/sign in to confirm|not a bot|http error 403|http error 429|po token|too many requests|blocked|captcha/i.test(s)) {
    return {
      code: 'YOUTUBE_BLOCKED',
      httpStatus: 502,
      fatal: false,
      message: 'YouTube blocked this download from the Render server IP (bot check). Try another video or configure YOUTUBE_COOKIES_B64 / YT_DLP_PROXY.'
    };
  }
  return {
    code: 'YT_DLP_FAILED',
    httpStatus: 502,
    fatal: false,
    message: 'The media server could not extract a playable stream for this video.'
  };
}

function extractLastErrorLine(stderr) {
  const lines = String(stderr || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const errLine = [...lines].reverse().find((l) => /error:/i.test(l));
  return (errLine || lines[lines.length - 1] || 'yt-dlp produced 0 bytes').slice(0, 280);
}

function buildBaseYtDlpArgs(extractorArgs) {
  const args = [
    '--no-playlist',
    '--no-part',
    '--no-warnings',
    '--force-ipv4',
    '--socket-timeout', '15',
    '--retries', '1'
  ];
  if (YT_DLP_INFO.supportsJsRuntimes) {
    args.push('--js-runtimes', 'node');
  }
  if (YT_DLP_PROXY) {
    args.push('--proxy', YT_DLP_PROXY);
  }
  if (COOKIES_FILE) {
    args.push('--cookies', COOKIES_FILE);
  }
  if (extractorArgs) {
    args.push('--extractor-args', extractorArgs);
  }
  return args;
}

function getStreamFormatSpec(format) {
  if (format === 'mp3-320') {
    if (FFMPEG_READY) {
      return {
        formatSelector: 'bestaudio[ext=m4a]/bestaudio/best',
        ext: 'mp3',
        contentType: 'audio/mpeg',
        transcodeMp3: true
      };
    }
    return {
      formatSelector: 'bestaudio[ext=m4a]/bestaudio/best',
      ext: 'm4a',
      contentType: 'audio/mp4',
      transcodeMp3: false
    };
  }
  // Prefer direct HTTP progressive MP4 streams (avoids ffmpeg non-seekable stdout crash on HLS)
  // while gracefully falling back to any combined stream if progressive isn't offered.
  if (format === 'mp4-720') {
    return {
      formatSelector:
        'best[height<=720][ext=mp4][vcodec!=none][acodec!=none][protocol^=http]/best[height<=720][ext=mp4][vcodec!=none][acodec!=none]/best[height<=720][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
      ext: 'mp4',
      contentType: 'video/mp4',
      transcodeMp3: false
    };
  }
  if (format === 'mp4-4k') {
    return {
      formatSelector:
        'best[height<=2160][ext=mp4][vcodec!=none][acodec!=none][protocol^=http]/best[height<=2160][ext=mp4][vcodec!=none][acodec!=none]/best[height<=2160][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
      ext: 'mp4',
      contentType: 'video/mp4',
      transcodeMp3: false
    };
  }
  // Default: mp4-1080
  return {
    formatSelector:
      'best[height<=1080][ext=mp4][vcodec!=none][acodec!=none][protocol^=http]/best[height<=1080][ext=mp4][vcodec!=none][acodec!=none]/best[height<=1080][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
    ext: 'mp4',
    contentType: 'video/mp4',
    transcodeMp3: false
  };
}

function killProcs(procs) {
  for (const p of procs) {
    if (p && !p.killed) {
      try {
        p.kill('SIGTERM');
      } catch {
        // Ignore already-exited process
      }
    }
  }
}

/**
 * Spawns yt-dlp (and optional ffmpeg for MP3) for a client group and waits until
 * at least one non-empty data chunk is emitted on stdout before resolving.
 * Guarantees we NEVER send HTTP 200 headers for a failed or 0-byte download.
 */
function attemptStreamWithClient(ytUrl, formatSpec, clientGroup, isClientGone) {
  return new Promise((resolve, reject) => {
    if (isClientGone()) {
      return reject({ aborted: true, stderr: 'Client disconnected', exitCode: -1 });
    }

    const ytArgs = [
      ...buildBaseYtDlpArgs(clientGroup.extractorArgs),
      '-f', formatSpec.formatSelector,
      '-o', '-',
      ytUrl
    ];

    const ytProc = spawn('yt-dlp', ytArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
    const procs = [ytProc];
    let outputStream = ytProc.stdout;
    let stderr = '';
    let settled = false;
    const initialChunks = [];

    if (formatSpec.transcodeMp3 && FFMPEG_READY) {
      const ffProc = spawn(
        'ffmpeg',
        ['-loglevel', 'error', '-i', 'pipe:0', '-vn', '-c:a', 'libmp3lame', '-b:a', '320k', '-f', 'mp3', 'pipe:1'],
        { stdio: ['pipe', 'pipe', 'pipe'] }
      );
      procs.push(ffProc);
      ytProc.stdout.pipe(ffProc.stdin);
      ytProc.stdout.on('error', () => {});
      ffProc.stdin.on('error', () => {});
      ffProc.stderr.on('data', (d) => {
        stderr += d.toString();
        if (stderr.length > 8000) stderr = stderr.slice(-8000);
      });
      ffProc.on('error', (err) => {
        stderr += `\nffmpeg spawn error: ${err.message}`;
      });
      outputStream = ffProc.stdout;
    }

    ytProc.stderr.on('data', (d) => {
      stderr += d.toString();
      if (stderr.length > 8000) stderr = stderr.slice(-8000);
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      killProcs(procs);
      reject({
        timedOut: true,
        exitCode: -1,
        stderr: stderr || `Timed out waiting for first byte using client=${clientGroup.name}`
      });
    }, FIRST_CHUNK_TIMEOUT_MS);

    function fail(exitCode) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killProcs(procs);
      reject({ exitCode, stderr });
    }

    const onFirstData = (chunk) => {
      if (!chunk || chunk.length === 0) return;
      initialChunks.push(chunk);
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outputStream.pause();
      outputStream.removeListener('data', onFirstData);
      resolve({ initialChunks, outputStream, procs, playerClient: clientGroup.name, getStderr: () => stderr });
    };

    outputStream.on('data', onFirstData);

    ytProc.on('error', (err) => {
      stderr += `\nyt-dlp spawn error: ${err.message}`;
      fail(-1);
    });

    const primaryExitProc = procs[procs.length - 1];
    primaryExitProc.on('close', (code) => {
      if (!settled) fail(code);
    });

    if (procs.length > 1) {
      ytProc.on('close', (code) => {
        if (!settled && code !== 0) fail(code);
      });
    }
  });
}

function fetchSrtCaptions(ytUrl) {
  return new Promise((resolve, reject) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolsblox-srt-'));
    const outTpl = path.join(tmpDir, 'captions.%(ext)s');
    const args = [
      ...buildBaseYtDlpArgs('youtube:player_client=android,ios,tv,web'),
      '--write-sub',
      '--write-auto-sub',
      '--sub-lang', 'en',
      '--convert-subs', 'srt',
      '--skip-download',
      '-o', outTpl,
      ytUrl
    ];

    const proc = spawn('yt-dlp', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (d) => (stderr += d.toString()));

    const timer = setTimeout(() => {
      if (!proc.killed) proc.kill('SIGTERM');
    }, 22000);

    proc.on('close', (code) => {
      clearTimeout(timer);
      try {
        const files = fs.readdirSync(tmpDir).filter((f) => f.endsWith('.srt'));
        if (files.length > 0) {
          const content = fs.readFileSync(path.join(tmpDir, files[0]), 'utf8');
          fs.rmSync(tmpDir, { recursive: true, force: true });
          if (content && content.trim().length > 0) return resolve(content);
        }
        fs.rmSync(tmpDir, { recursive: true, force: true });
        reject({ code, stderr: stderr || 'No English SRT captions found for this video.' });
      } catch (err) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        reject({ code, stderr: stderr || err.message });
      }
    });
  });
}

async function handleYtDebug(res, videoId) {
  if (!YT_DLP_READY) {
    return sendJson(res, 200, { ok: false, ytDlp: false, serverVersion: SERVER_VERSION });
  }
  const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const result = await new Promise((resolve) => {
    const args = [...buildBaseYtDlpArgs(null), '--simulate', '--print', '%(format_id)s %(ext)s %(resolution)s', ytUrl];
    const p = spawn('yt-dlp', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    const t = setTimeout(() => {
      if (!p.killed) p.kill('SIGTERM');
    }, 20000);
    p.stdout.on('data', (d) => (stdout += d.toString()));
    p.stderr.on('data', (d) => (stderr += d.toString()));
    p.on('close', (code) => {
      clearTimeout(t);
      resolve({ code, stdout: stdout.trim(), stderr: stderr.trim().slice(-1200) });
    });
  });

  return sendJson(res, 200, {
    serverVersion: SERVER_VERSION,
    node: process.version,
    ytDlpVersion: YT_DLP_INFO.version,
    supportsJsRuntimes: YT_DLP_INFO.supportsJsRuntimes,
    ffmpeg: FFMPEG_READY,
    hasCookies: Boolean(COOKIES_FILE),
    hasProxy: Boolean(YT_DLP_PROXY),
    videoId,
    probe: result
  });
}

async function handleYtInfo(res, targetUrl) {
  if (YT_DLP_READY) {
    const ytData = await new Promise((resolve) => {
      const child = spawn(
        'yt-dlp',
        [...buildBaseYtDlpArgs(null), '--dump-single-json', targetUrl],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        if (!child.killed) child.kill('SIGTERM');
      }, 15000);

      child.stdout.on('data', (d) => (out += d.toString()));
      child.stderr.on('data', (d) => (err += d.toString()));
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code === 0 && out) {
          try {
            const parsed = JSON.parse(out);
            return resolve({
              id: parsed.id,
              title: parsed.title,
              uploader: parsed.uploader || parsed.channel,
              channel_url: parsed.channel_url,
              duration: parsed.duration,
              duration_string: parsed.duration_string,
              width: parsed.width,
              height: parsed.height
            });
          } catch {
            // Fall through to oEmbed
          }
        }
        if (err) console.error(`[ToolsBlox /api/yt/info] yt-dlp fallback (${code}): ${extractLastErrorLine(err)}`);
        resolve(null);
      });
    });

    if (ytData) return sendJson(res, 200, ytData);
  }

  try {
    const oe = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`);
    if (!oe.ok) throw new Error(`HTTP ${oe.status}`);
    const data = await oe.json();
    return sendJson(res, 200, {
      title: data.title,
      uploader: data.author_name,
      channel_url: data.author_url,
      width: data.width,
      height: data.height
    });
  } catch {
    return sendJson(res, 502, { error: 'METADATA_FAILED', message: 'Could not retrieve YouTube video metadata.' });
  }
}

async function handleApi(req, res, urlObj) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  const pathname = urlObj.pathname;

  if (pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      service: 'ToolsBlox Media Engine',
      version: SERVER_VERSION,
      ytDlp: YT_DLP_READY,
      ytDlpVersion: YT_DLP_INFO.version,
      ffmpeg: FFMPEG_READY,
      hasCookies: Boolean(COOKIES_FILE),
      hasProxy: Boolean(YT_DLP_PROXY),
      node: process.version
    });
  }

  if (pathname === '/api/yt/debug') {
    const videoId = urlObj.searchParams.get('v') || 'jNQXAC9IVRw';
    if (!validateVideoId(videoId)) return sendJson(res, 400, { error: 'INVALID_VIDEO_ID' });
    return handleYtDebug(res, videoId);
  }

  if (pathname === '/api/yt/info') {
    const targetUrl = urlObj.searchParams.get('url') || '';
    if (!/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(targetUrl)) {
      return sendJson(res, 400, { error: 'INVALID_URL', message: 'Invalid YouTube URL' });
    }
    return handleYtInfo(res, targetUrl);
  }

  if (pathname === '/api/yt/download') {
    if (!YT_DLP_READY) {
      return sendJson(res, 501, {
        ok: false,
        error: 'YT_DLP_MISSING',
        message: 'yt-dlp is not installed on this host. Install yt-dlp (and ffmpeg) to enable direct MP4/MP3 gallery downloads.'
      });
    }

    const videoId = urlObj.searchParams.get('v') || '';
    const format = urlObj.searchParams.get('format') || 'mp4-1080';
    const rawName =
      (urlObj.searchParams.get('filename') || videoId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60) || videoId;

    if (!validateVideoId(videoId)) {
      return sendJson(res, 400, {
        ok: false,
        error: 'INVALID_VIDEO_ID',
        message: 'Invalid 11-character YouTube Video ID.'
      });
    }

    const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;

    if (format === 'srt-en') {
      try {
        const srtText = await fetchSrtCaptions(ytUrl);
        res.writeHead(
          200,
          corsHeaders({
            'Content-Type': 'application/x-subrip; charset=utf-8',
            'Content-Disposition': `attachment; filename="${rawName}.srt"`,
            'Cache-Control': 'no-store',
            'X-ToolsBlox-Format': 'srt-en'
          })
        );
        res.end(srtText);
        return;
      } catch (err) {
        console.error(`[ToolsBlox /api/yt/download] SRT failed for ${videoId}:`, err.stderr);
        const info = classifyYtDlpError(err.stderr);
        return sendJson(res, info.httpStatus, {
          ok: false,
          error: info.code === 'YT_DLP_FAILED' ? 'CAPTIONS_UNAVAILABLE' : info.code,
          message: info.code === 'YOUTUBE_BLOCKED' ? info.message : 'No English captions are available for this video.',
          detail: extractLastErrorLine(err.stderr)
        });
      }
    }

    let clientGone = false;
    req.on('close', () => {
      if (!res.writableEnded) clientGone = true;
    });

    const formatSpec = getStreamFormatSpec(format);
    const startedAt = Date.now();
    const clientsTried = [];
    let lastError = null;
    let streamHandle = null;

    for (const group of CLIENT_GROUPS) {
      if (clientGone) break;
      if (Date.now() - startedAt > OVERALL_DOWNLOAD_BUDGET_MS) {
        console.error(`[ToolsBlox /api/yt/download] Overall timeout budget exceeded for ${videoId}`);
        break;
      }
      clientsTried.push(group.name);

      try {
        streamHandle = await attemptStreamWithClient(ytUrl, formatSpec, group, () => clientGone);
        break;
      } catch (err) {
        lastError = err;
        if (err && err.aborted) break;

        const errLine = extractLastErrorLine(err && err.stderr);
        console.error(
          `[ToolsBlox /api/yt/download] v=${videoId} fmt=${format} client=${group.name} code=${err.exitCode}: ${errLine}`
        );

        const classified = classifyYtDlpError(err && err.stderr);
        if (classified.fatal) {
          return sendJson(res, classified.httpStatus, {
            ok: false,
            error: classified.code,
            message: classified.message,
            clientsTried,
            detail: errLine
          });
        }

        if (!clientGone) {
          await sleep(RETRY_DELAY_MS);
        }
      }
    }

    if (clientGone) {
      if (streamHandle) killProcs(streamHandle.procs);
      return;
    }

    if (!streamHandle) {
      const classified = classifyYtDlpError(lastError && lastError.stderr);
      const detail = extractLastErrorLine(lastError && lastError.stderr);
      console.error(
        `[ToolsBlox /api/yt/download] ALL CLIENTS FAILED v=${videoId} fmt=${format} error=${classified.code}: ${detail}`
      );
      return sendJson(res, classified.httpStatus, {
        ok: false,
        error: classified.code,
        message: classified.message,
        clientsTried,
        detail
      });
    }

    const { initialChunks, outputStream, procs, playerClient, getStderr } = streamHandle;
    let bytesSent = 0;

    res.writeHead(
      200,
      corsHeaders({
        'Content-Type': formatSpec.contentType,
        'Content-Disposition': `attachment; filename="${rawName}.${formatSpec.ext}"`,
        'Cache-Control': 'no-store',
        'X-ToolsBlox-Client': playerClient,
        'X-ToolsBlox-Format': format
      })
    );

    for (const chunk of initialChunks) {
      bytesSent += chunk.length;
      res.write(chunk);
    }

    outputStream.on('data', (chunk) => {
      bytesSent += chunk.length;
    });

    outputStream.on('end', () => {
      console.log(
        `[ToolsBlox /api/yt/download] OK v=${videoId} fmt=${format} client=${playerClient} bytes=${bytesSent}`
      );
    });

    outputStream.on('error', (err) => {
      console.error(`[ToolsBlox /api/yt/download] Stream error v=${videoId}: ${err.message} | ${getStderr()}`);
      killProcs(procs);
      if (!res.writableEnded) res.end();
    });

    req.on('close', () => {
      if (!res.writableEnded) killProcs(procs);
    });

    outputStream.pipe(res);
    outputStream.resume();
    return;
  }

  // CORS-safe Roblox RoProxy helpers
  if (pathname === '/api/roblox/user-games') {
    const userId = (urlObj.searchParams.get('userId') || '').replace(/\D/g, '');
    if (!userId) return sendJson(res, 400, { error: 'Missing numeric userId' });
    try {
      const upstream = await fetch(`https://games.roproxy.com/v2/users/${userId}/games?accessFilter=2&limit=10&sortOrder=Desc`);
      const data = await upstream.json();
      return sendJson(res, upstream.status, data);
    } catch {
      return sendJson(res, 502, { error: 'RoProxy unreachable' });
    }
  }

  if (pathname === '/api/roblox/universe-passes') {
    const universeId = (urlObj.searchParams.get('universeId') || '').replace(/\D/g, '');
    if (!universeId) return sendJson(res, 400, { error: 'Missing numeric universeId' });
    try {
      const upstream = await fetch(`https://apis.roproxy.com/game-passes/v1/universes/${universeId}/game-passes?passView=Full&pageSize=50`);
      const data = await upstream.json();
      return sendJson(res, upstream.status, data);
    } catch {
      return sendJson(res, 502, { error: 'RoProxy unreachable' });
    }
  }

  if (pathname === '/api/roblox/thumbnails') {
    const ids = (urlObj.searchParams.get('ids') || '').replace(/[^0-9,]/g, '');
    if (!ids) return sendJson(res, 400, { error: 'Missing numeric ids' });
    try {
      const upstream = await fetch(`https://thumbnails.roproxy.com/v1/game-passes?gamePassIds=${ids}&size=150x150&format=Png&isCircular=false`);
      const data = await upstream.json();
      return sendJson(res, upstream.status, data);
    } catch {
      return sendJson(res, 502, { error: 'RoProxy thumbnails unreachable' });
    }
  }

  return sendJson(res, 404, { error: 'Unknown API route' });
}

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? '/index.html' : pathname;
  const safePath = path.normalize(path.join(ROOT, rel));
  if (!safePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  fs.readFile(safePath, (err, content) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found');
      return;
    }
    const ext = path.extname(safePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (urlObj.pathname.startsWith('/api/')) {
    handleApi(req, res, urlObj).catch((err) => {
      console.error('[ToolsBlox API unhandled error]', err);
      sendJson(res, 500, { ok: false, error: 'INTERNAL_ERROR', message: 'Unexpected server error.' });
    });
  } else {
    serveStatic(res, urlObj.pathname);
  }
});

server.listen(PORT, () => {
  console.log(
    `ToolsBlox v${SERVER_VERSION} running on http://localhost:${PORT} (yt-dlp: ${YT_DLP_READY ? YT_DLP_INFO.version : 'missing'}, js-runtimes: ${YT_DLP_INFO.supportsJsRuntimes}, ffmpeg: ${FFMPEG_READY}, cookies: ${Boolean(COOKIES_FILE)})`
  );
});
