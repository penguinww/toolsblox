'use strict';

const { handleOptions, sendJson } = require('../_lib/common');

module.exports = async function handler(req, res) {
  if (handleOptions(req, res)) return;

  const userId = String(req.query.userId || '').replace(/\D/g, '');
  if (!userId) {
    return sendJson(res, 400, { ok: false, error: 'Missing numeric userId' });
  }

  try {
    const upstream = await fetch(
      `https://games.roproxy.com/v2/users/${userId}/games?accessFilter=2&limit=10&sortOrder=Desc`,
      { signal: AbortSignal.timeout(8000) }
    );
    const data = await upstream.json();
    return sendJson(res, upstream.status, data);
  } catch (err) {
    return sendJson(res, 502, { ok: false, error: 'RoProxy unreachable', detail: err.message });
  }
};
