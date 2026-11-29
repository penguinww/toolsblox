#!/usr/bin/env node
/**
 * ToolsBlox Optional Zero-Dependency Local Server & Media Engine
 * - Serves static HTML/CSS/JS files cleanly on http://localhost:8787
 * - /api/health                 -> reports media engine & yt-dlp readiness
 * - /api/yt/info                -> extracts live YouTube metadata
 * - /api/yt/download            -> streams MP4/MP3/SRT via yt-dlp directly to device gallery
 * - /api/roblox/*               -> CORS-safe proxy for public RoProxy endpoints
 */

const http = require('http');
const fs = require('fs');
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

function hasCommand(cmd) {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const YT_DLP_READY = hasCommand('yt-dlp');

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(JSON.stringify(obj));
}

function validateVideoId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(id);
}

async function handleApi(req, res, urlObj) {
  const pathname = urlObj.pathname;

  if (pathname === '/api/health') {
    return sendJson(res, 200, {
      ok: true,
      service: 'ToolsBlox Media Engine',
      ytDlp: YT_DLP_READY,
      node: process.version
    });
  }

  // YouTube metadata via yt-dlp (if available) or oEmbed
  if (pathname === '/api/yt/info') {
    const targetUrl = urlObj.searchParams.get('url') || '';
    if (!/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(targetUrl)) {
      return sendJson(res, 400, { error: 'Invalid YouTube URL' });
    }
    if (YT_DLP_READY) {
      const child = spawn('yt-dlp', ['--dump-single-json', '--no-warnings', '--no-playlist', targetUrl]);
      let out = '';
      child.stdout.on('data', (d) => (out += d.toString()));
      child.on('close', (code) => {
        if (code === 0 && out) {
          try {
            const parsed = JSON.parse(out);
            return sendJson(res, 200, {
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
            return sendJson(res, 502, { error: 'Metadata JSON parse error' });
          }
        }
        return sendJson(res, 502, { error: 'yt-dlp metadata lookup failed' });
      });
      return;
    }

    try {
      const oe = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`);
      const data = await oe.json();
      return sendJson(res, 200, { title: data.title, uploader: data.author_name, channel_url: data.author_url });
    } catch {
      return sendJson(res, 502, { error: 'oEmbed lookup failed' });
    }
  }

  // Real YouTube Video / Audio Stream Download to Device Gallery
  if (pathname === '/api/yt/download') {
    if (!YT_DLP_READY) {
      return sendJson(res, 501, {
        error: 'yt-dlp is not installed on this host. Install yt-dlp (and ffmpeg) to enable direct MP4/MP3 gallery downloads.'
      });
    }
    const videoId = urlObj.searchParams.get('v') || '';
    const format = urlObj.searchParams.get('format') || 'mp4-1080';
    const rawName = (urlObj.searchParams.get('filename') || videoId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 60);

    if (!validateVideoId(videoId)) {
      return sendJson(res, 400, { error: 'Invalid 11-character YouTube Video ID' });
    }

    const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
    let args = [];
    let ext = 'mp4';
    let contentType = 'video/mp4';

    if (format === 'mp3-320') {
      ext = 'mp3';
      contentType = 'audio/mpeg';
      args = ['-x', '--audio-format', 'mp3', '--audio-quality', '0', '-o', '-', ytUrl];
    } else if (format === 'mp4-720') {
      args = ['-f', 'best[height<=720][ext=mp4]/mp4', '-o', '-', ytUrl];
    } else if (format === 'mp4-4k') {
      args = ['-f', 'best[height<=2160][ext=mp4]/best[ext=mp4]/mp4', '-o', '-', ytUrl];
    } else {
      args = ['-f', 'best[height<=1080][ext=mp4]/mp4', '-o', '-', ytUrl];
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${rawName}.${ext}"`,
      'Cache-Control': 'no-store'
    });

    const proc = spawn('yt-dlp', args);
    proc.stdout.pipe(res);
    proc.stderr.on('data', () => {});
    req.on('close', () => {
      if (!proc.killed) proc.kill('SIGTERM');
    });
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
    handleApi(req, res, urlObj);
  } else {
    serveStatic(res, urlObj.pathname);
  }
});

server.listen(PORT, () => {
  console.log(`ToolsBlox running on http://localhost:${PORT} (yt-dlp: ${YT_DLP_READY ? 'ENABLED' : 'not installed'})`);
});
