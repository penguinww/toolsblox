/* ==========================================================================
   ToolsBlox Roblox GamePass & Universe Inspector
   Queries RoProxy (or local server proxy) with graceful Demo Sandbox fallback
   ========================================================================== */

(function () {
  'use strict';

  const DEMO_UNIVERSES = {
    '156': {
      userLabel: 'Builderman (Demo Dataset · User 156)',
      universes: [
        {
          id: 383310974,
          name: 'Builderman Test Grounds',
          rootPlaceId: 920587237,
          visits: 14820400,
          passes: [
            { id: 1694204634, name: 'VIP Studio Pass', price: 499, desc: 'Unlocks golden chat tag, private testing island, and 2x sprint speed.' },
            { id: 1694205102, name: 'Jetpack Gear Pack', price: 249, desc: 'Permanent dual-thruster hardware jetpack usable across all lobbies.' },
            { id: 1694205891, name: '2x Coin Multiplier', price: 399, desc: 'Doubles every coin pickup and daily quest reward forever.' },
            { id: 1694206410, name: 'Boombox Audio Console', price: 150, desc: 'Play verified Creator Store audio IDs directly in-game.' }
          ]
        },
        {
          id: 1686885941,
          name: 'Obby Factory Prototype',
          rootPlaceId: 4924922222,
          visits: 6210950,
          passes: [
            { id: 1712093411, name: 'Skip Stage Coil', price: 75, desc: 'Skip difficult checkpoints with a tactile spring coil.' },
            { id: 1712094008, name: 'Gravity Halo', price: 199, desc: 'Low-gravity jump boost across all 120 obby stages.' }
          ]
        }
      ]
    },
    '383310974': {
      userLabel: 'Universe 383310974 (Demo Dataset)',
      universes: [
        {
          id: 383310974,
          name: 'Creator Showcase Experience',
          rootPlaceId: 920587237,
          visits: 14820400,
          passes: [
            { id: 1694204634, name: 'VIP Studio Pass', price: 499, desc: 'Unlocks golden chat tag, private testing island, and 2x sprint speed.' },
            { id: 1694205102, name: 'Jetpack Gear Pack', price: 249, desc: 'Permanent dual-thruster hardware jetpack usable across all lobbies.' },
            { id: 1694205891, name: '2x Coin Multiplier', price: 399, desc: 'Doubles every coin pickup and daily quest reward forever.' },
            { id: 1694206410, name: 'Boombox Audio Console', price: 150, desc: 'Play verified Creator Store audio IDs directly in-game.' },
            { id: 1694207715, name: 'Supporter Donation Tier', price: 1000, desc: 'Adds your avatar statue to the Hub Hall of Builders.' }
          ]
        }
      ]
    }
  };

  function generateLuaSnippet(passId, passName, template) {
    const safeComment = String(passName || 'GamePass').replace(/[\r\n]/g, ' ');
    if (template === 'owns') {
      return `-- ServerScriptService · Verify ownership for "${safeComment}"
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")

local GAMEPASS_ID = ${passId}

Players.PlayerAdded:Connect(function(player)
\tlocal ok, ownsPass = pcall(function()
\t\treturn MarketplaceService:UserOwnsGamePassAsync(player.UserId, GAMEPASS_ID)
\tend)

\tif ok and ownsPass then
\t\tprint(player.Name .. " owns GamePass " .. GAMEPASS_ID)
\t\t-- Grant perks here
\tend
end)`;
    }

    if (template === 'finished') {
      return `-- ServerScriptService · Grant reward immediately on purchase of "${safeComment}"
local MarketplaceService = game:GetService("MarketplaceService")

local GAMEPASS_ID = ${passId}

MarketplaceService.PromptGamePassPurchaseFinished:Connect(function(player, purchasedPassId, wasPurchased)
\tif wasPurchased and purchasedPassId == GAMEPASS_ID then
\t\tprint(player.Name .. " purchased ${safeComment} (" .. GAMEPASS_ID .. ")")
\t\t-- Apply immediate perk unlock here
\tend
end)`;
    }

    return `-- LocalScript (StarterGui) · Prompt purchase for "${safeComment}"
local MarketplaceService = game:GetService("MarketplaceService")
local Players = game:GetService("Players")

local player = Players.LocalPlayer
local GAMEPASS_ID = ${passId}

local function promptPass()
\tlocal ok, alreadyOwns = pcall(function()
\t\treturn MarketplaceService:UserOwnsGamePassAsync(player.UserId, GAMEPASS_ID)
\tend)

\tif ok and alreadyOwns then
\t\twarn("Player already owns GamePass:", GAMEPASS_ID)
\t\treturn
\tend

\tMarketplaceService:PromptGamePassPurchase(player, GAMEPASS_ID)
end

-- Connect to your TextButton:
-- script.Parent.MouseButton1Click:Connect(promptPass)
promptPass()`;
  }

  function buildPassSvgIcon(passId, index) {
    const label = String(passId).slice(-4);
    const accent = index % 3 === 0 ? '#E63B19' : '#141413';
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120">
      <rect width="120" height="120" fill="#F2F0EA"/>
      <rect x="10" y="10" width="100" height="100" fill="#FFFFFF" stroke="#E2E0D8" stroke-width="2"/>
      <polygon points="60,26 88,42 88,74 60,90 32,74 32,42" fill="none" stroke="${accent}" stroke-width="3"/>
      <text x="60" y="64" text-anchor="middle" font-family="monospace" font-size="14" font-weight="700" fill="#141413">#${label}</text>
    </svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  document.addEventListener('DOMContentLoaded', () => {
    const TB = window.ToolsBlox;
    if (!TB) return;

    TB.recordRecentTool('roblox-pass');

    const modeSelect = document.getElementById('rbx-mode');
    const idInput = document.getElementById('rbx-id-input');
    const pasteBtn = document.getElementById('btn-rbx-paste');
    const fetchBtn = document.getElementById('btn-rbx-fetch');
    const shareBtn = document.getElementById('btn-rbx-share');
    const tickerEl = document.getElementById('rbx-progress');
    const sourceBadge = document.getElementById('rbx-source-badge');

    const universeSection = document.getElementById('rbx-universes-section');
    const universeStrip = document.getElementById('rbx-universe-strip');
    const passGrid = document.getElementById('rbx-pass-grid');
    const passCountEl = document.getElementById('rbx-pass-count');
    const sortSelect = document.getElementById('rbx-sort');

    const luaCodeEl = document.getElementById('rbx-lua-code');
    const luaPassLabel = document.getElementById('rbx-lua-pass-label');
    const luaTemplateSelect = document.getElementById('rbx-lua-template');
    const luaCopyBtn = document.getElementById('btn-rbx-copy-lua');

    let state = {
      mode: 'user',
      queryId: '',
      isDemo: false,
      universes: [],
      activeUniverseId: null,
      passes: [],
      selectedPass: null,
      luaTemplate: 'prompt'
    };

    function parseInputId(raw) {
      const s = String(raw || '').trim();
      // Allow pasting full roblox.com/users/{id}/profile or roblox.com/games/{placeId}
      const userMatch = s.match(/roblox\.com\/users\/(\d+)/i);
      if (userMatch) {
        if (modeSelect) modeSelect.value = 'user';
        return { id: userMatch[1], mode: 'user' };
      }
      const digits = s.replace(/\D/g, '');
      return { id: digits, mode: modeSelect ? modeSelect.value : 'user' };
    }

    async function fetchJsonWithFallback(roproxyUrl, localProxyPath) {
      // Try local server proxy first if running over http/https (avoids browser CORS)
      if (window.location.protocol.startsWith('http') && localProxyPath) {
        try {
          const localRes = await fetch(localProxyPath, { signal: AbortSignal.timeout(4500) });
          if (localRes.ok) return await localRes.json();
        } catch {
          // Fall back to direct RoProxy
        }
      }
      const res = await fetch(roproxyUrl, { signal: AbortSignal.timeout(5500) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    }

    async function fetchThumbnails(passIds) {
      if (!passIds.length) return {};
      const idsStr = passIds.slice(0, 40).join(',');
      const url = `https://thumbnails.roproxy.com/v1/game-passes?gamePassIds=${idsStr}&size=150x150&format=Png&isCircular=false`;
      try {
        const json = await fetchJsonWithFallback(url, `/api/roblox/thumbnails?ids=${idsStr}`);
        const map = {};
        if (json && Array.isArray(json.data)) {
          json.data.forEach((item) => {
            if (item.targetId && item.imageUrl) map[item.targetId] = item.imageUrl;
          });
        }
        return map;
      } catch {
        return {};
      }
    }

    async function fetchPassesForUniverse(universeId) {
      const uUrl = `https://apis.roproxy.com/game-passes/v1/universes/${universeId}/game-passes?passView=Full&pageSize=50`;
      const json = await fetchJsonWithFallback(uUrl, `/api/roblox/universe-passes?universeId=${universeId}`);
      const rawList = Array.isArray(json.gamePasses)
        ? json.gamePasses
        : Array.isArray(json.data)
          ? json.data
          : [];

      const normalized = rawList.map((p) => ({
        id: p.id || p.gamePassId,
        name: p.name || p.displayName || `GamePass #${p.id}`,
        price: typeof p.price === 'number' ? p.price : p.priceInformation?.defaultPriceInRobux ?? null,
        desc: p.description || 'No description provided by creator.',
        iconUrl: p.iconImageUrl || null
      }));

      const missingThumbIds = normalized.filter((p) => !p.iconUrl).map((p) => p.id);
      if (missingThumbIds.length) {
        const thumbMap = await fetchThumbnails(missingThumbIds);
        normalized.forEach((p) => {
          if (!p.iconUrl && thumbMap[p.id]) p.iconUrl = thumbMap[p.id];
        });
      }
      return normalized;
    }

    function updateSourceBadge(isDemo, detail) {
      if (!sourceBadge) return;
      if (isDemo) {
        sourceBadge.className = 'badge badge-warn';
        sourceBadge.innerHTML = `<span class="status-dot"></span>DEMO SANDBOX · ${TB.escapeHtml(detail || 'CORS / RATE-LIMIT FALLBACK')}`;
      } else {
        sourceBadge.className = 'badge badge-ok';
        sourceBadge.innerHTML = `<span class="status-dot"></span>LIVE ROPROXY · ${TB.escapeHtml(detail || 'CONNECTED')}`;
      }
    }

    function renderUniverses() {
      if (!universeSection || !universeStrip) return;
      if (state.universes.length <= 1) {
        universeSection.style.display = 'none';
        return;
      }
      universeSection.style.display = 'block';
      universeStrip.innerHTML = state.universes
        .map(
          (u) => `
        <button type="button" class="universe-pill${u.id === state.activeUniverseId ? ' active' : ''}" data-universe-id="${u.id}">
          <div style="font-weight:700;font-size:0.84rem;">${TB.escapeHtml(u.name)}</div>
          <div class="mono" style="font-size:0.7rem;color:var(--ink-muted);">UNIVERSE ${u.id}${u.visits ? ' · ' + u.visits.toLocaleString() + ' visits' : ''}</div>
        </button>`
        )
        .join('');
    }

    function updateLuaBox(pass) {
      state.selectedPass = pass;
      if (!pass) return;
      if (luaPassLabel) luaPassLabel.textContent = `${pass.name} (ID: ${pass.id})`;
      if (luaCodeEl) {
        luaCodeEl.textContent = generateLuaSnippet(pass.id, pass.name, state.luaTemplate);
      }
    }

    function renderPasses() {
      if (!passGrid) return;
      const sortMode = sortSelect ? sortSelect.value : 'default';
      const list = [...state.passes];
      if (sortMode === 'price-asc') list.sort((a, b) => (a.price ?? 9999999) - (b.price ?? 9999999));
      else if (sortMode === 'price-desc') list.sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
      else if (sortMode === 'name') list.sort((a, b) => a.name.localeCompare(b.name));

      if (passCountEl) {
        passCountEl.textContent = `${list.length} GAMEPASS${list.length === 1 ? '' : 'ES'} FOUND`;
      }

      if (!list.length) {
        passGrid.innerHTML = `
          <div class="empty-state" style="grid-column:1/-1;">
            <p class="mono" style="margin:0;font-size:0.82rem;">No public GamePasses found for Universe ${state.activeUniverseId}.</p>
          </div>`;
        return;
      }

      passGrid.innerHTML = list
        .map((p, idx) => {
          const priceKnown = typeof p.price === 'number';
          const netRobux = priceKnown ? Math.floor(p.price * 0.7) : null;
          const imgSrc = p.iconUrl || buildPassSvgIcon(p.id, idx);
          return `
            <article class="pass-card" data-pass-id="${p.id}">
              <div>
                <div class="pass-top">
                  <img class="pass-icon" src="${imgSrc}" alt="${TB.escapeHtml(p.name)} icon" loading="lazy" />
                  <div style="min-width:0;flex:1;">
                    <div class="row-between" style="margin-bottom:4px;">
                      <span class="mono" style="font-size:0.7rem;color:var(--ink-muted);">ID: ${p.id}</span>
                      <span class="pass-price-tag">${priceKnown ? `R$ ${p.price.toLocaleString()}` : 'OFF SALE'}</span>
                    </div>
                    <h3 style="margin:0 0 4px;font-size:0.96rem;font-weight:700;letter-spacing:-0.015em;">${TB.escapeHtml(p.name)}</h3>
                    <div class="mono" style="font-size:0.7rem;color:var(--status-ok);">
                      ${priceKnown ? `70% DEV NET: R$ ${netRobux.toLocaleString()}` : 'NOT FOR SALE'}
                    </div>
                  </div>
                </div>
                <p style="margin:12px 0 0;font-size:0.82rem;color:var(--ink-secondary);line-height:1.45;">${TB.escapeHtml(p.desc)}</p>
              </div>
              <div class="row-gap" style="padding-top:10px;border-top:1px solid var(--border-hairline);">
                <button type="button" class="btn btn-sm btn-primary" data-copy-lua-id="${p.id}">Copy Lua Snippet</button>
                <button type="button" class="btn btn-sm btn-mono" data-copy-pass-id="${p.id}">Copy ID</button>
              </div>
            </article>`;
        })
        .join('');

      if (list[0]) updateLuaBox(list[0]);
    }

    function loadDemoData(id, mode, reason) {
      const preset = DEMO_UNIVERSES[id] || (mode === 'universe' ? DEMO_UNIVERSES['383310974'] : DEMO_UNIVERSES['156']);
      state.isDemo = true;
      state.universes = preset.universes.map((u) => ({ ...u }));
      state.activeUniverseId = state.universes[0].id;
      state.passes = state.universes[0].passes.map((p) => ({ ...p }));
      updateSourceBadge(true, reason || 'ROPROXY FALLBACK');
      renderUniverses();
      renderPasses();
    }

    async function runFetch(rawVal) {
      const parsed = parseInputId(rawVal !== undefined ? rawVal : idInput.value);
      if (!parsed.id) {
        TB.toast('Enter a numeric Roblox User ID or Universe ID.', 'err');
        idInput.focus();
        return;
      }

      state.queryId = parsed.id;
      state.mode = parsed.mode;
      idInput.value = parsed.id;

      TB.runMonospaceProgress(
        tickerEl,
        [
          { pct: 25, label: `QUERYING ROPROXY (${parsed.mode.toUpperCase()} ${parsed.id})...`, delay: 80 },
          { pct: 62, label: 'FETCHING UNIVERSE GAMEPASS CATALOG...', delay: 110 },
          { pct: 92, label: 'RESOLVING PASS THUMBNAILS & ROBUX PAYOUTS...', delay: 90 },
          { pct: 100, label: 'INSPECTION COMPLETE', delay: 70 }
        ],
        async () => {
          try {
            if (parsed.mode === 'user') {
              const gamesUrl = `https://games.roproxy.com/v2/users/${parsed.id}/games?accessFilter=2&limit=10&sortOrder=Desc`;
              const gamesJson = await fetchJsonWithFallback(gamesUrl, `/api/roblox/user-games?userId=${parsed.id}`);
              const games = Array.isArray(gamesJson.data) ? gamesJson.data : [];
              if (!games.length) {
                throw new Error('No public experiences returned');
              }
              state.isDemo = false;
              state.universes = games.map((g) => ({
                id: g.id,
                name: g.name,
                rootPlaceId: g.rootPlace?.id,
                visits: g.placeVisits || 0
              }));
              state.activeUniverseId = state.universes[0].id;
              state.passes = await fetchPassesForUniverse(state.activeUniverseId);
              updateSourceBadge(false, `${games.length} EXPERIENCES FOUND`);
              renderUniverses();
              renderPasses();
            } else {
              const passes = await fetchPassesForUniverse(parsed.id);
              state.isDemo = false;
              state.universes = [{ id: Number(parsed.id), name: `Universe ${parsed.id}` }];
              state.activeUniverseId = Number(parsed.id);
              state.passes = passes;
              updateSourceBadge(false, `UNIVERSE ${parsed.id}`);
              renderUniverses();
              renderPasses();
            }
            TB.recordTelemetry({ assetsInspected: Math.max(1, state.passes.length) });
            TB.toast(`Loaded ${state.passes.length} GamePasses from RoProxy`, 'ok');
          } catch (err) {
            loadDemoData(parsed.id, parsed.mode, 'OFFLINE / CORS FALLBACK');
            TB.recordTelemetry({ assetsInspected: state.passes.length });
            TB.toast(`RoProxy unavailable (${err.message}) — loaded interactive Demo Sandbox.`, 'default', 3600);
          }
        }
      );
    }

    // Event bindings
    if (pasteBtn) {
      pasteBtn.addEventListener('click', () => {
        TB.pasteFromClipboard(idInput, (txt) => runFetch(txt));
      });
    }

    if (fetchBtn) fetchBtn.addEventListener('click', () => runFetch());

    if (idInput) {
      idInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          runFetch();
        }
      });
    }

    if (sortSelect) sortSelect.addEventListener('change', renderPasses);

    if (universeStrip) {
      universeStrip.addEventListener('click', async (e) => {
        const pill = e.target.closest('[data-universe-id]');
        if (!pill) return;
        const uId = Number(pill.dataset.universeId);
        state.activeUniverseId = uId;
        renderUniverses();

        if (state.isDemo) {
          const found = state.universes.find((u) => u.id === uId);
          state.passes = found && found.passes ? found.passes : [];
          renderPasses();
          return;
        }
        try {
          state.passes = await fetchPassesForUniverse(uId);
          renderPasses();
        } catch {
          TB.toast('Could not load passes for selected universe.', 'err');
        }
      });
    }

    if (passGrid) {
      passGrid.addEventListener('click', (e) => {
        const copyIdBtn = e.target.closest('[data-copy-pass-id]');
        if (copyIdBtn) {
          const pid = copyIdBtn.dataset.copyPassId;
          TB.copyText(pid, `Copied GamePass ID: ${pid}`);
          return;
        }
        const copyLuaBtn = e.target.closest('[data-copy-lua-id]');
        if (copyLuaBtn) {
          const pid = Number(copyLuaBtn.dataset.copyLuaId);
          const pass = state.passes.find((p) => Number(p.id) === pid);
          if (pass) {
            updateLuaBox(pass);
            const code = generateLuaSnippet(pass.id, pass.name, state.luaTemplate);
            TB.copyText(code, `Copied Lua MarketplaceService snippet for ID: ${pass.id}`);
          }
        }
      });
    }

    if (luaTemplateSelect) {
      luaTemplateSelect.addEventListener('change', () => {
        state.luaTemplate = luaTemplateSelect.value;
        if (state.selectedPass) updateLuaBox(state.selectedPass);
      });
    }

    if (luaCopyBtn) {
      luaCopyBtn.addEventListener('click', () => {
        if (luaCodeEl && luaCodeEl.textContent) {
          const pid = state.selectedPass ? state.selectedPass.id : 'PASS';
          TB.copyText(luaCodeEl.textContent, `Copied Lua snippet for GamePass ID: ${pid}`);
        }
      });
    }

    if (shareBtn) {
      shareBtn.addEventListener('click', () => {
        if (!state.queryId) {
          TB.toast('Inspect a User ID or Universe ID first.', 'err');
          return;
        }
        const params = state.mode === 'universe' ? { universeId: state.queryId } : { userId: state.queryId };
        TB.copyShareLink(params, `Copied shareable Roblox inspector link`);
      });
    }

    document.querySelectorAll('[data-rbx-sample]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (modeSelect && btn.dataset.rbxMode) modeSelect.value = btn.dataset.rbxMode;
        idInput.value = btn.dataset.rbxSample;
        runFetch(btn.dataset.rbxSample);
      });
    });

    // Hydrate from URL params or load crisp initial demo state
    const params = new URLSearchParams(window.location.search);
    if (params.get('universeId')) {
      if (modeSelect) modeSelect.value = 'universe';
      idInput.value = params.get('universeId');
      runFetch(params.get('universeId'));
    } else if (params.get('userId') || params.get('id')) {
      if (modeSelect) modeSelect.value = 'user';
      const uid = params.get('userId') || params.get('id');
      idInput.value = uid;
      runFetch(uid);
    } else {
      // Load immediate ready-to-inspect demo passes so page is useful on first visit
      state.queryId = '383310974';
      state.mode = 'universe';
      if (modeSelect) modeSelect.value = 'universe';
      if (idInput) idInput.value = '383310974';
      loadDemoData('383310974', 'universe', 'READY — CLICK FETCH FOR LIVE ROPROXY');
    }
  });
})();
