'use strict';

const { handleOptions, sendJson } = require('../_lib/common');

module.exports = async function handler(req, res) {
  if (handleOptions(req, res)) return;

  const ids = String(req.query.ids || '').replace(/[^0-9,]/g, '');
  if (!ids) {
    return sendJson(res, 400, { ok: false, error: 'Missing numeric ids' });
  }

  try {
    const upstream = await fetch(
      `https://thumbnails.roproxy.com/v1/game-passes?gamePassIds=${ids}&size=150x150&format=Png&isCircular=false`,
      { signal: AbortSignal.timeout(8000) }
    );
    const data = await upstream.json();
    return sendJson(res, upstream.status, data);
  } catch (err) {
    return sendJson(res, 502, { ok: false, error: 'RoProxy thumbnails unreachable', detail: err.message });
  }
};
