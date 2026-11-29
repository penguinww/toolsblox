'use strict';

const { handleOptions, sendJson } = require('../_lib/common');

module.exports = async function handler(req, res) {
  if (handleOptions(req, res)) return;

  const targetUrl = String(req.query.url || '').trim();
  if (!/^https?:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i.test(targetUrl)) {
    return sendJson(res, 400, { ok: false, error: 'INVALID_URL', message: 'Invalid YouTube URL.' });
  }

  try {
    const oeResp = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(targetUrl)}&format=json`,
      { signal: AbortSignal.timeout(6000) }
    );
    if (!oeResp.ok) {
      throw new Error(`oEmbed HTTP ${oeResp.status}`);
    }
    const oe = await oeResp.json();
    return sendJson(res, 200, {
      ok: true,
      title: oe.title,
      uploader: oe.author_name,
      channel_url: oe.author_url,
      width: oe.width,
      height: oe.height,
      runtime: 'vercel-serverless'
    });
  } catch (err) {
    return sendJson(res, 502, {
      ok: false,
      error: 'METADATA_FAILED',
      message: 'Could not retrieve YouTube video metadata.',
      detail: err.message
    });
  }
};
