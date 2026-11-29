'use strict';

const {
  handleOptions,
  sendJson,
  sanitizeFilename,
  getApifyConfig,
  getApifyRun,
  resolveApifyRunDownload
} = require('../_lib/common');

module.exports = async function handler(req, res) {
  if (handleOptions(req, res)) return;

  const { enabled } = getApifyConfig();
  if (!enabled) {
    return sendJson(res, 501, {
      ok: false,
      error: 'APIFY_NOT_CONFIGURED',
      message: 'APIFY_API_TOKEN is not configured on this server.'
    });
  }

  const runId = String(req.query.runId || '').trim();
  const format = String(req.query.format || 'mp4-1080').trim();
  const safeName = sanitizeFilename(req.query.filename, 'video');

  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(runId)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'INVALID_RUN_ID',
      message: 'Invalid Apify run ID.'
    });
  }

  try {
    const run = await getApifyRun(runId, 0);
    const status = String(run.status || 'UNKNOWN').toUpperCase();

    if (status === 'READY' || status === 'RUNNING') {
      return sendJson(res, 200, {
        ok: true,
        mode: 'poll',
        runId,
        status,
        statusMessage: run.statusMessage || 'Downloading & encoding on Apify cloud...',
        source: 'apify'
      });
    }

    if (status === 'SUCCEEDED') {
      const resolved = await resolveApifyRunDownload(run, format);
      return sendJson(res, 200, {
        ok: true,
        mode: 'redirect',
        status: 'SUCCEEDED',
        downloadUrl: resolved.downloadUrl,
        filename: `${safeName}.${resolved.ext || 'mp4'}`,
        size: resolved.size || 0,
        source: resolved.source
      });
    }

    return sendJson(res, 502, {
      ok: false,
      error: 'APIFY_RUN_FAILED',
      status,
      message: `Apify download ${status.toLowerCase()}: ${run.statusMessage || 'could not process this video.'}`
    });
  } catch (err) {
    return sendJson(res, 502, {
      ok: false,
      error: 'APIFY_STATUS_ERROR',
      message: err.message || 'Failed to check Apify download status.'
    });
  }
};
