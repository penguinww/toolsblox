#!/usr/bin/env node
/**
 * ToolsBlox Zero-Dependency Server & Media Engine
 * - Serves static HTML/CSS/JS files cleanly
 * - /api/health                 -> reports media engine, yt-dlp & ffmpeg readiness
 * - /api/yt/info                -> extracts live YouTube metadata (yt-dlp + oEmbed fallback)
 * - /api/yt/download            -> first-chunk-buffered streaming via yt-dlp with multi-client fallback
 * - /api/roblox/*               -> CORS-safe proxy for public RoProxy endpoints
 */

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFileSync } = require('child_process');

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

// Ordered cookieless player clients: mobile & TV clients frequently skip the web JS challenge
// that triggers bot checks on datacenter IPs, falling back to web last.
const PLAYER_CLIENTS = ['android', 'ios', 'tv_embedded', 'web'];
const RETRIES_PER_CLIENT = 1; // 1 initial try + 1 retry = 2 attempts per client
const RETRY_DELAY_MS = 700;
const FIRST_CHUNK_TIMEOUT_MS = 18000;
const OVERALL_DOWNLOAD_BUDGET_MS = 55000;

function hasCommand(cmd) {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const YT_DLP_READY = hasCommand('yt-dlp');
const FFMPEG_READY = hasCommand('ffmpeg');

function corsHeaders(extra = {}) {
  return Object.assign(
    {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Expose-Headers': 'Content-Disposition, X-ToolsBlox-Client, X-ToolsBlox-Format'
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
      message: 'YouTube blocked this download from the server IP (bot check). Try another video or try again later.'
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
  return (errLine || lines[lines.length - 1] || 'yt-dlp produced 0 bytes').slice(0, 260);
}

function getStreamFormatSpec(format) {
  // Prefer single-stream muxed formats (progressive MP4 or iOS/Android combined streams)
  // because yt-dlp cannot mux separate DASH video+audio MP4 tracks directly to non-seekable stdout (-o -).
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
  if (format === 'mp4-720') {
    return {
      formatSelector: 'best[height<=720][ext=mp4][vcodec!=none][acodec!=none]/best[height<=720][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
      ext: 'mp4',
      contentType: 'video/mp4',
      transcodeMp3: false
    };
  }
  if (format === 'mp4-4k') {
    return {
      formatSelector: 'best[height<=2160][ext=mp4][vcodec!=none][acodec!=none]/best[height<=2160][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
      ext: 'mp4',
      contentType: 'video/mp4',
      transcodeMp3: false
    };
  }
  // Default: mp4-1080
  return {
    formatSelector: 'best[height<=1080][ext=mp4][vcodec!=none][acodec!=none]/best[height<=1080][vcodec!=none][acodec!=none]/best[ext=mp4]/best',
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
 * Spawns yt-dlp (and optional ffmpeg for MP3) for a single player_client and waits until
 * at least one non-empty data chunk is emitted on stdout before resolving.
 * Guarantees we NEVER send HTTP 200 headers for a failed or 0-byte download.
 */
function attemptStreamWithClient(ytUrl, formatSpec, playerClient, isClientGone) {
  return new Promise((resolve, reject) => {
    if (isClientGone()) {
      return reject({ aborted: true, stderr: 'Client disconnected', exitCode: -1 });
    }

    const ytArgs = [
      '--no-playlist',
      '--no-part',
      '--no-warnings',
      '--force-ipv4',
      '--socket-timeout', '15',
      '--retries', '1',
      '--extractor-args', `youtube:player_client=${playerClient}`,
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
        stderr: stderr || `Timed out waiting for first byte using client=${playerClient}`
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
      // Pause stream immediately so remaining data waits until HTTP 200 headers are flushed
      outputStream.pause();
      outputStream.removeListener('data', onFirstData);
      resolve({ initialChunks, outputStream, procs, playerClient, getStderr: () => stderr });
    };

    outputStream.on('data', onFirstData);

    ytProc.on('error', (err) => {
      stderr += `\nyt-dlp spawn error: ${err.message}`;
      fail(-1);
    });

    const primaryExitProc = procs[procs.length - 1];
    primaryExitProc.on('close', (code) => {
      if (!settled) {
        fail(code);
      }
    });

    if (procs.length > 1) {
      ytProc.on('close', (code) => {
        if (!settled && code !== 0) {
          fail(code);
        }
      });
    }
  });
}

/**
 * Fetches SRT captions via yt-dlp into a temp directory and returns the text.
 */
function fetchSrtCaptions(ytUrl) {
  return new Promise((resolve, reject) => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'toolsblox-srt-'));
    const outTpl = path.join(tmpDir, 'captions.%(ext)s');
    const args = [
      '--no-playlist',
      '--no-warnings',
      '--force-ipv4',
      '--socket-timeout', '15',
      '--extractor-args', 'youtube:player_client=android,ios,tv_embedded,web',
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
          if (content && content.trim().length > 0) {
            return resolve(content);
          }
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

async function handleYtInfo(res, targetUrl) {
  if (YT_DLP_READY) {
    const ytData = await new Promise((resolve) => {
      const child = spawn(
        'yt-dlp',
        [
          '--dump-single-json',
          '--no-warnings',
          '--no-playlist',
          '--force-ipv4',
          '--socket-timeout', '12',
          '--extractor-args', 'youtube:player_client=android,ios,tv_embedded,web',
          targetUrl
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let out = '';
      let err = '';
      const timer = setTimeout(() => {
        if (!child.killed) child.kill('SIGTERM');
      }, 16000);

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

  // Fallback to YouTube's public oEmbed endpoint (works even from datacenter IPs)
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
      ytDlp: YT_DLP_READY,
      ffmpeg: FFMPEG_READY,
      node: process.version
    });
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
    const rawName = (urlObj.searchParams.get('filename') || videoId)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 60) || videoId;

    if (!validateVideoId(videoId)) {
      return sendJson(res, 400, {
        ok: false,
        error: 'INVALID_VIDEO_ID',
        message: 'Invalid 11-character YouTube Video ID.'
      });
    }

    const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;

    // SRT captions download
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

    outer: for (const client of PLAYER_CLIENTS) {
      clientsTried.push(client);
      for (let attempt = 1; attempt <= RETRIES_PER_CLIENT + 1; attempt++) {
        if (clientGone) break outer;
        if (Date.now() - startedAt > OVERALL_DOWNLOAD_BUDGET_MS) {
          console.error(`[ToolsBlox /api/yt/download] Overall timeout budget exceeded for ${videoId}`);
          break outer;
        }

        try {
          streamHandle = await attemptStreamWithClient(ytUrl, formatSpec, client, () => clientGone);
          break outer;
        } catch (err) {
          lastError = err;
          if (err && err.aborted) break outer;

          const errLine = extractLastErrorLine(err && err.stderr);
          console.error(
            `[ToolsBlox /api/yt/download] v=${videoId} fmt=${format} client=${client} attempt=${attempt} code=${err.exitCode}: ${errLine}`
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

          if (attempt <= RETRIES_PER_CLIENT && !clientGone) {
            await sleep(RETRY_DELAY_MS);
          }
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

    // Data is confirmed flowing! Write 200 headers now, flush buffered initial bytes, and stream.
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
      if (!res.writableEnded) {
        killProcs(procs);
      }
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
    `ToolsBlox running on http://localhost:${PORT} (yt-dlp: ${YT_DLP_READY ? 'ENABLED' : 'not installed'}, ffmpeg: ${FFMPEG_READY ? 'ENABLED' : 'not installed'})`
  );
});
