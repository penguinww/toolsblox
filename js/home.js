/* ==========================================================================
   ToolsBlox Home Directory Controller
   Live search, category filtering, keyboard shortcuts, Recently Used strip
   ========================================================================== */

(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', () => {
    const TB = window.ToolsBlox;
    if (!TB) return;

    const gridEl = document.getElementById('tool-grid');
    const searchEl = document.getElementById('tool-search');
    const tabsEl = document.getElementById('category-tabs');
    const recentStrip = document.getElementById('recent-strip');
    const recentList = document.getElementById('recent-list');
    const countLabel = document.getElementById('visible-tool-count');

    let activeCategory = 'All';
    let query = '';

    function renderRecent() {
      const recents = TB.getRecentTools();
      if (!recentStrip || !recentList) return;
      if (!recents.length) {
        recentStrip.classList.remove('has-items');
        return;
      }
      recentStrip.classList.add('has-items');
      recentList.innerHTML = recents
        .map(
          (item) => `
        <a class="recent-pill" href="${item.href}">
          <span>${TB.escapeHtml(item.name)}</span>
          <span class="recent-time">${TB.relativeTime(item.ts)}</span>
        </a>`
        )
        .join('');
    }

    function renderGrid() {
      const q = query.trim().toLowerCase();
      const items = TB.TOOL_CATALOG.filter((tool) => {
        const catMatch = activeCategory === 'All' || tool.category === activeCategory;
        if (!catMatch) return false;
        if (!q) return true;
        return (
          tool.name.toLowerCase().includes(q) ||
          tool.description.toLowerCase().includes(q) ||
          tool.category.toLowerCase().includes(q) ||
          tool.badge.toLowerCase().includes(q)
        );
      });

      if (countLabel) {
        countLabel.textContent = `${items.length} OF ${TB.TOOL_CATALOG.length} UTILITIES`;
      }

      if (!items.length) {
        gridEl.innerHTML = `
          <div class="empty-state">
            <p style="margin:0 0 12px;font-family:var(--font-mono);font-size:0.85rem;">No utilities matched "${TB.escapeHtml(query)}" in ${activeCategory}.</p>
            <button type="button" class="btn btn-sm" id="btn-clear-filter">Reset Filters</button>
          </div>`;
        const resetBtn = document.getElementById('btn-clear-filter');
        if (resetBtn) {
          resetBtn.addEventListener('click', () => {
            query = '';
            activeCategory = 'All';
            if (searchEl) searchEl.value = '';
            updateTabs();
            renderGrid();
          });
        }
        return;
      }

      gridEl.innerHTML = items
        .map((tool) => {
          const spanClass = activeCategory === 'All' && !q && tool.span === 6 ? ' span-6' : '';
          const featuredClass = tool.featured ? ' featured' : '';
          return `
            <a class="tool-card${spanClass}${featuredClass}" href="${tool.href}" data-tool-id="${tool.id}">
              <div>
                <div class="tool-card-top">
                  <span class="tool-num">${tool.num} / ${tool.category.toUpperCase()}</span>
                  <span class="badge${tool.featured ? ' badge-accent' : ''}">${tool.badge}</span>
                </div>
                <h3>${TB.escapeHtml(tool.name)}</h3>
                <p>${TB.escapeHtml(tool.description)}</p>
              </div>
              <div class="tool-card-foot">
                <span class="tool-launch">OPEN UTILITY →</span>
                <kbd class="kbd" title="Press ${tool.shortcut} to launch">${tool.shortcut}</kbd>
              </div>
            </a>`;
        })
        .join('');
    }

    function updateTabs() {
      if (!tabsEl) return;
      tabsEl.querySelectorAll('.filter-tab').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.category === activeCategory);
      });
    }

    if (searchEl) {
      searchEl.addEventListener('input', () => {
        query = searchEl.value;
        renderGrid();
      });
    }

    if (tabsEl) {
      tabsEl.addEventListener('click', (e) => {
        const btn = e.target.closest('.filter-tab');
        if (!btn) return;
        activeCategory = btn.dataset.category;
        updateTabs();
        renderGrid();
      });
    }

    // Track clicks on directory cards
    if (gridEl) {
      gridEl.addEventListener('click', (e) => {
        const card = e.target.closest('.tool-card');
        if (card && card.dataset.toolId) {
          TB.recordRecentTool(card.dataset.toolId);
        }
      });
    }

    // Direct keyboard shortcuts (1-9, 0, J, H) when not typing in an input
    document.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const backdrop = document.getElementById('tb-cmd-backdrop');
      if (backdrop && backdrop.classList.contains('open')) return;

      const key = e.key.toUpperCase();
      const match = TB.TOOL_CATALOG.find((t) => t.shortcut.toUpperCase() === key);
      if (match) {
        e.preventDefault();
        TB.recordRecentTool(match.id);
        window.location.href = match.href;
      }
    });

    renderRecent();
    renderGrid();
  });
})();
