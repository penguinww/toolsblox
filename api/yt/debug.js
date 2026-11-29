'use strict';

const {
  SERVER_VERSION,
  handleOptions,
  sendJson,
  validateVideoId,
  getUpstreamBase,
  getApifyConfig,
  getCookieHeader,
  extractViaInnertube
} = require('../_lib/common');

module.exports = async function handler(req, res) {
  if (handleOptions(req, res)) return;

  const videoId = String(req.query.v || 'jNQXAC9IVRw').trim();
  if (!validateVideoId(videoId)) {
    return sendJson(res, 400, { ok: false, error: 'INVALID_VIDEO_ID' });
  }

  const apify = getApifyConfig();
  const upstream = getUpstreamBase();
  const [innertubeProbe, upstreamHealth] = await Promise.all([
    extractViaInnertube(videoId, 'mp4-720').catch((e) => ({ error: e.message })),
    upstream
      ? fetch(`${upstream}/api/health`, { signal: AbortSignal.timeout(8000) })
          .then((r) => r.json())
          .catch((e) => ({ ok: false, error: e.message }))
      : Promise.resolve(null)
  ]);

  return sendJson(res, 200, {
    runtime: 'vercel-serverless',
    serverVersion: SERVER_VERSION,
    region: process.env.VERCEL_REGION || 'local',
    node: process.version,
    config: {
      hasApify: apify.enabled,
      apifyActor: apify.actor,
      hasCobaltUrl: Boolean((process.env.COBALT_API_URL || '').trim()),
      hasCookies: Boolean(getCookieHeader()),
      upstreamEngine: upstream || null
    },
    videoId,
    innertubeProbe:
      innertubeProbe && innertubeProbe.url
        ? { ok: true, source: innertubeProbe.source, contentLength: innertubeProbe.contentLength }
        : { ok: false, reason: (innertubeProbe && (innertubeProbe.reason || innertubeProbe.error)) || 'blocked' },
    upstreamHealth
  });
};
