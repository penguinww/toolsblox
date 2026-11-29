'use strict';

const {
  SERVER_VERSION,
  handleOptions,
  sendJson,
  getUpstreamBase,
  getApifyConfig,
  getCookieHeader
} = require('./_lib/common');

module.exports = async function handler(req, res) {
  if (handleOptions(req, res)) return;

  const apify = getApifyConfig();
  const hasCobalt = Boolean((process.env.COBALT_API_URL || '').trim());
  const hasCookies = Boolean(getCookieHeader());
  const upstream = getUpstreamBase();

  return sendJson(res, 200, {
    ok: true,
    service: 'ToolsBlox Media Engine (Vercel Serverless)',
    runtime: 'vercel-serverless',
    version: SERVER_VERSION,
    ytDlp: true,
    hasApify: apify.enabled,
    apifyActor: apify.actor,
    hasCobalt,
    hasCookies,
    upstreamFallback: upstream || null,
    region: process.env.VERCEL_REGION || 'local',
    node: process.version
  });
};
