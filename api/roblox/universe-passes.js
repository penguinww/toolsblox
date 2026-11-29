'use strict';

const { handleOptions, sendJson } = require('../_lib/common');

module.exports = async function handler(req, res) {
  if (handleOptions(req, res)) return;

  const universeId = String(req.query.universeId || '').replace(/\D/g, '');
  if (!universeId) {
    return sendJson(res, 400, { ok: false, error: 'Missing numeric universeId' });
  }

  try {
    const upstream = await fetch(
      `https://apis.roproxy.com/game-passes/v1/universes/${universeId}/game-passes?passView=Full&pageSize=50`,
      { signal: AbortSignal.timeout(8000) }
    );
    const data = await upstream.json();
    return sendJson(res, upstream.status, data);
  } catch (err) {
    return sendJson(res, 502, { ok: false, error: 'RoProxy unreachable', detail: err.message });
  }
};
