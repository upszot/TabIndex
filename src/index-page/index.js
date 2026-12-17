import {
  getBookmarkRootFolders,
  saveIndexToBookmarks,
} from '../chrome/bookmarks-service.js';
import {
  addTabsToChromeReadingList,
  isChromeReadingListAvailable,
} from '../chrome/reading-list-service.js';
import {
  addCustomRule,
  addTabsToReadLater,
  clearReadLaterReadItems,
  deleteCustomRule,
  deleteReadLaterItem,
  deleteSnapshot,
  getAIConfig,
  getCustomRules,
  getPreferences,
  getReadLaterItems,
  getSnapshots,
  renameSnapshot,
  saveAIConfig,
  savePreferences,
  saveSnapshot,
  setReadLaterStatus,
  toggleCustomRule,
} from '../chrome/storage-service.js';
import {
  closeTabs,
  closeTabsSafely,
  discardTabs,
  ensureHostPermission,
  focusTab,
  getSystemMemoryInfo,
  groupTabsByCategory,
  openUrl,
  openUrlsInNewWindow,
  scanAllWindows,
  ungroupAllTabs,
} from '../chrome/tabs-service.js';
import { AI_PROVIDERS, classifyTabsWithAI } from '../core/ai-classifier.js';
import { DEFAULT_TAXONOMY } from '../core/default-taxonomy.js';
import { exportToHtml, exportToJson, exportToMarkdown } from '../core/exporters.js';
import { buildTabIndex, filterIndex } from '../core/index-builder.js';
import { buildMemoryReport, formatBytes } from '../core/memory-estimator.js';
import { escapeHtml, normalizeText } from '../core/url-utils.js';

// --- Estado global de la página ---
const state = {
  view: 'topics', // 'topics' | 'memory' | 'readlater' | 'duplicates' | 'snapshots'
  rawWindows: [],
  liveIndex: null,
  memoryReport: null,
  systemMemory: null,
  activeSnapshot: null,
  customRules: [],
  snapshots: [],
  readLaterItems: [],
  readLaterFilter: 'pending', // 'pending' | 'read' | 'all'
  memorySortBy: 'impact', // 'impact' | 'memory' | 'idle'
  memoryHideDiscarded: false,
  bookmarkScopeCategoryIds: null, // null = todo el índice activo, o [catId]
  aiConfig: null,
  aiOverrides: null,
  aiMeta: null,
  preferences: null,
  filters: {
    query: '',
    windowId: 'all',
  },
  collapsedCategories: new Set(),
};

const VALID_VIEWS = ['topics', 'memory', 'readlater', 'duplicates', 'snapshots'];

// --- Referencias DOM ---
const dom = {
  modeIndicator: document.getElementById('mode-indicator'),
  navButtons: Array.from(document.querySelectorAll('.nav-btn')),
  navCountTabs: document.getElementById('nav-count-tabs'),
  navCountRam: document.getElementById('nav-count-ram'),
  navCountReadLater: document.getElementById('nav-count-readlater'),
  navCountDups: document.getElementById('nav-count-dups'),
  navCountSnaps: document.getElementById('nav-count-snaps'),
  tocList: document.getElementById('toc-list'),
  btnToggleCollapse: document.getElementById('btn-toggle-collapse'),
  sidebarMeta: document.getElementById('sidebar-meta'),

  searchInput: document.getElementById('search-input'),
  windowFilter: document.getElementById('window-filter'),
  sortSelect: document.getElementById('sort-select'),

  btnRescan: document.getElementById('btn-rescan'),
  btnAiRefine: document.getElementById('btn-ai-refine'),
  btnOpenBookmarks: document.getElementById('btn-open-bookmarks'),
  dropdownGroup: document.getElementById('dropdown-group'),
  btnGroupMenu: document.getElementById('btn-group-menu'),
  actionGroupTabs: document.getElementById('action-group-tabs'),
  actionUngroupTabs: document.getElementById('action-ungroup-tabs'),
  btnSaveSnapshot: document.getElementById('btn-save-snapshot'),
  dropdownExport: document.getElementById('dropdown-export'),
  btnExportMenu: document.getElementById('btn-export-menu'),
  exportCopyMd: document.getElementById('export-copy-md'),
  exportDownloadMd: document.getElementById('export-download-md'),
  exportDownloadHtml: document.getElementById('export-download-html'),
  exportDownloadJson: document.getElementById('export-download-json'),
  btnOpenSettings: document.getElementById('btn-open-settings'),
  btnThemeToggle: document.getElementById('btn-theme-toggle'),

  contextBanner: document.getElementById('context-banner'),
  mWindows: document.getElementById('m-windows'),
  mTabs: document.getElementById('m-tabs'),
  mCategories: document.getElementById('m-categories'),
  mDuplicates: document.getElementById('m-duplicates'),
  mRamActive: document.getElementById('m-ram-active'),
  mUpdated: document.getElementById('m-updated'),

  // Vistas
  viewTopics: document.getElementById('view-topics'),
  viewMemory: document.getElementById('view-memory'),
  viewReadLater: document.getElementById('view-readlater'),
  viewDuplicates: document.getElementById('view-duplicates'),
  viewSnapshots: document.getElementById('view-snapshots'),
  topicsContainer: document.getElementById('topics-container'),
  duplicatesContainer: document.getElementById('duplicates-container'),
  snapshotsContainer: document.getElementById('snapshots-container'),
  dedupModeSelect: document.getElementById('dedup-mode-select'),
  btnCloseAllDups: document.getElementById('btn-close-all-dups'),
  btnNewSnapshotFromView: document.getElementById('btn-new-snapshot-from-view'),

  // Memoria y RAM
  memorySortSelect: document.getElementById('memory-sort-select'),
  memoryHideDiscarded: document.getElementById('memory-hide-discarded'),
  systemMemoryCard: document.getElementById('system-memory-card'),
  btnDiscardIdle: document.getElementById('btn-discard-idle'),
  btnDiscardAll: document.getElementById('btn-discard-all'),
  btnReadLaterOld: document.getElementById('btn-readlater-old'),
  btnBookmarkAndCloseAll: document.getElementById('btn-bookmark-and-close-all'),
  memoryListContainer: document.getElementById('memory-list-container'),

  // Leer más tarde
  rlFilterButtons: Array.from(document.querySelectorAll('[data-rl-filter]')),
  btnSyncChromeRl: document.getElementById('btn-sync-chrome-rl'),
  btnClearRlRead: document.getElementById('btn-clear-rl-read'),
  readLaterContainer: document.getElementById('readlater-container'),

  // Modal Favoritos
  modalBookmarks: document.getElementById('modal-bookmarks'),
  btnCloseBookmarksModal: document.getElementById('btn-close-bookmarks-modal'),
  btnCancelBookmarks: document.getElementById('btn-cancel-bookmarks'),
  formSaveBookmarks: document.getElementById('form-save-bookmarks'),
  bookmarksScopeSummary: document.getElementById('bookmarks-scope-summary'),
  bmModeRadios: Array.from(document.querySelectorAll('input[name="bookmark-mode"]')),
  bmParentFolder: document.getElementById('bm-parent-folder'),
  bmRootName: document.getElementById('bm-root-name'),
  bmSessionNameWrap: document.getElementById('bm-session-name-wrap'),
  bmSessionName: document.getElementById('bm-session-name'),
  bmCloseTabs: document.getElementById('bm-close-tabs'),
  bmKeepPinnedWrap: document.getElementById('bm-keep-pinned-wrap'),
  bmKeepPinned: document.getElementById('bm-keep-pinned'),
  bmSyncRlWrap: document.getElementById('bm-sync-rl-wrap'),
  bmSyncReadingList: document.getElementById('bm-sync-reading-list'),
  btnSubmitBookmarks: document.getElementById('btn-submit-bookmarks'),

  // Modal settings
  modalSettings: document.getElementById('modal-settings'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  modalTabs: Array.from(document.querySelectorAll('.modal-tab')),
  modalTabRules: document.getElementById('modal-tab-rules'),
  modalTabAi: document.getElementById('modal-tab-ai'),
  formAddRule: document.getElementById('form-add-rule'),
  ruleMatchType: document.getElementById('rule-match-type'),
  rulePattern: document.getElementById('rule-pattern'),
  ruleCategory: document.getElementById('rule-category'),
  ruleColor: document.getElementById('rule-color'),
  taxonomySuggestions: document.getElementById('taxonomy-suggestions'),
  rulesList: document.getElementById('rules-list'),

  formAiConfig: document.getElementById('form-ai-config'),
  aiProvider: document.getElementById('ai-provider'),
  aiModel: document.getElementById('ai-model'),
  aiApikey: document.getElementById('ai-apikey'),
  btnToggleApikey: document.getElementById('btn-toggle-apikey'),
  aiStripQuery: document.getElementById('ai-strip-query'),
  aiIncludeInternal: document.getElementById('ai-include-internal'),
  btnSaveAndRunAi: document.getElementById('btn-save-and-run-ai'),

  // Modal snapshot
  modalSnapshot: document.getElementById('modal-snapshot'),
  btnCloseSnapshotModal: document.getElementById('btn-close-snapshot-modal'),
  btnCancelSnapshot: document.getElementById('btn-cancel-snapshot'),
  formSaveSnapshot: document.getElementById('form-save-snapshot'),
  snapshotNameInput: document.getElementById('snapshot-name-input'),

  toastContainer: document.getElementById('toast-container'),
};

// --- Helpers UI ---

function showToast(message, isError = false) {
  const el = document.createElement('div');
  el.className = `toast${isError ? ' toast-error' : ''}`;
  el.textContent = message;
  dom.toastContainer.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 4200);
}

function formatDate(iso) {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(iso));
  } catch {
    return iso || '';
  }
}

function downloadFile(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getActiveIndex() {
  return state.activeSnapshot ? state.activeSnapshot.index : state.liveIndex;
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme || 'system');
}

function closeAllDropdowns() {
  dom.dropdownExport.classList.remove('open');
  dom.dropdownGroup.classList.remove('open');
}

function formatEstimatedTotal(mb) {
  if (mb >= 1024) return `~${(mb / 1024).toFixed(1)} GB`;
  return `~${mb} MB`;
}

// --- Construcción y escaneo ---

function rebuildLiveIndex() {
  state.liveIndex = buildTabIndex(state.rawWindows, {
    customRules: state.customRules,
    aiOverrides: state.aiOverrides,
    dedupMode: state.preferences.dedupMode,
    ignoreHash: state.preferences.ignoreHash,
    sortCategoriesBy: state.preferences.sortCategoriesBy,
  });

  state.memoryReport = buildMemoryReport(state.liveIndex, {
    sortBy: state.memorySortBy,
  });
}

async function scanAndRefresh(showFeedback = false) {
  dom.btnRescan.disabled = true;
  try {
    const [windows, sysMem] = await Promise.all([scanAllWindows(), getSystemMemoryInfo()]);
    state.rawWindows = windows;
    state.systemMemory = sysMem;
    rebuildLiveIndex();
    renderAll();
    if (showFeedback) {
      showToast(
        `Escaneo listo: ${state.liveIndex.summary.totalTabs} pestañas en ${state.liveIndex.summary.totalWindows} ventanas.`
      );
    }
  } catch (err) {
    showToast(`Error al escanear ventanas: ${err.message}`, true);
  } finally {
    dom.btnRescan.disabled = false;
  }
}

/**
 * Envía pestañas a la bandeja "Leer más tarde" y cierra las pestañas guardadas para liberar RAM.
 */
async function sendTabsToReadLaterAndClose(tabs, options = {}) {
  const { skipPinned = true, alsoClose = true } = options;
  const httpTabs = (tabs || []).filter((t) => /^https?:\/\//i.test(t.url || ''));
  if (httpTabs.length === 0) {
    showToast('No hay pestañas web (http/https) para enviar a Leer más tarde.');
    return;
  }

  const res = await addTabsToReadLater(httpTabs);
  state.readLaterItems = res.items;

  let rlSyncText = '';
  if (state.preferences.syncChromeReadingList && isChromeReadingListAvailable()) {
    try {
      const rlRes = await addTabsToChromeReadingList(httpTabs);
      if (rlRes.addedCount > 0) rlSyncText = ` · +${rlRes.addedCount} en Reading List`;
    } catch {
      // No bloquear el flujo principal si Chrome Reading List falla
    }
  }

  let closedText = '';
  if (alsoClose) {
    const closeRes = await closeTabsSafely(
      httpTabs.map((t) => t.id),
      { skipPinned }
    );
    closedText = ` y ${closeRes.closedCount} ${closeRes.closedCount === 1 ? 'pestaña cerrada' : 'pestañas cerradas'}`;
  }

  await scanAndRefresh(false);
  showToast(
    `📥 ${res.addedCount} guardadas en Leer más tarde${closedText}${rlSyncText}.`
  );
}

// --- Renderizado ---

function renderWindowSelector(index) {
  const prev = state.filters.windowId;
  const options = ['<option value="all">Todas las ventanas</option>'];
  for (const win of index.windows || []) {
    const label = `Ventana ${win.windowNumber}${win.incognito ? ' (Incógnito)' : ''} · ${win.tabCount}`;
    options.push(`<option value="${win.id}">${escapeHtml(label)}</option>`);
  }
  dom.windowFilter.innerHTML = options.join('');
  const stillExists =
    prev === 'all' || (index.windows || []).some((w) => String(w.id) === String(prev));
  state.filters.windowId = stillExists ? prev : 'all';
  dom.windowFilter.value = state.filters.windowId;
}

function renderContextBanner() {
  if (state.activeSnapshot) {
    dom.contextBanner.className = 'context-banner';
    dom.contextBanner.innerHTML = `
      <span>📸 Viendo snapshot guardado: <strong>${escapeHtml(state.activeSnapshot.name)}</strong> (${escapeHtml(
      formatDate(state.activeSnapshot.createdAt)
    )})</span>
      <div class="context-banner-actions">
        <button id="btn-exit-snapshot" class="btn btn-secondary btn-sm" type="button">Volver a pestañas en vivo</button>
      </div>
    `;
    dom.contextBanner.querySelector('#btn-exit-snapshot').addEventListener('click', () => {
      state.activeSnapshot = null;
      renderAll();
    });
    return;
  }

  if (state.aiOverrides && state.aiMeta) {
    dom.contextBanner.className = 'context-banner banner-ai';
    dom.contextBanner.innerHTML = `
      <span>✨ Índice refinado con IA (${escapeHtml(state.aiMeta.provider)} · ${escapeHtml(
      state.aiMeta.model
    )} · ${state.aiMeta.processedCount} pestañas)</span>
      <div class="context-banner-actions">
        <button id="btn-clear-ai" class="btn btn-secondary btn-sm" type="button">Volver a clasificación local</button>
      </div>
    `;
    dom.contextBanner.querySelector('#btn-clear-ai').addEventListener('click', () => {
      state.aiOverrides = null;
      state.aiMeta = null;
      rebuildLiveIndex();
      renderAll();
      showToast('Se restauró la clasificación local.');
    });
    return;
  }

  dom.contextBanner.className = 'context-banner hidden';
  dom.contextBanner.innerHTML = '';
}

function renderSidebarAndMetrics(activeIndex, filtered) {
  const { summary } = activeIndex;
  dom.modeIndicator.textContent = state.activeSnapshot
    ? 'Snapshot guardado'
    : state.aiOverrides
    ? 'Refinado con IA'
    : 'Motor local';

  dom.navCountTabs.textContent = String(state.liveIndex?.summary?.totalTabs ?? 0);
  const activeRamCount = state.memoryReport?.summary?.activeInRamCount ?? 0;
  dom.navCountRam.textContent = String(activeRamCount);
  const unreadCount = state.readLaterItems.filter((i) => !i.read).length;
  dom.navCountReadLater.textContent = String(unreadCount);

  const dupCount = state.liveIndex?.summary?.duplicateTabsCount ?? 0;
  dom.navCountDups.textContent = String(dupCount);
  dom.navCountDups.classList.toggle('has-items', dupCount > 0);
  dom.navCountSnaps.textContent = String(state.snapshots.length);

  dom.mWindows.textContent = String(summary.totalWindows);
  dom.mTabs.textContent =
    state.filters.query || state.filters.windowId !== 'all'
      ? `${filtered.filteredSummary.visibleTabs} / ${summary.totalTabs}`
      : String(summary.totalTabs);
  dom.mCategories.textContent = String(filtered.filteredSummary.visibleCategories);
  dom.mDuplicates.textContent = String(summary.duplicateTabsCount);
  dom.mRamActive.textContent = String(activeRamCount);
  dom.mUpdated.textContent = `Actualizado: ${formatDate(activeIndex.generatedAt)}`;

  const sysPct = state.systemMemory ? ` · RAM ${state.systemMemory.usedPercent}%` : '';
  dom.sidebarMeta.textContent = `${summary.totalTabs} pestañas · ${summary.totalWindows} ventanas${sysPct}`;

  if (filtered.categories.length === 0) {
    dom.tocList.innerHTML = '<li class="summary-mini" style="padding:8px">Sin temas que mostrar</li>';
  } else {
    dom.tocList.innerHTML = filtered.categories
      .map(
        (cat) => `<li>
          <button class="toc-item-btn" data-cat-jump="${escapeHtml(cat.id)}" type="button">
            <span class="toc-dot" style="background:${escapeHtml(cat.accentHex)}"></span>
            <span class="toc-label">${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</span>
            <span class="toc-count">${cat.tabCount}</span>
          </button>
        </li>`
      )
      .join('');
  }

  const allCollapsed =
    filtered.categories.length > 0 &&
    filtered.categories.every((c) => state.collapsedCategories.has(c.id));
  dom.btnToggleCollapse.textContent = allCollapsed ? 'Expandir todo' : 'Colapsar todo';
}

function attachFaviconFallbacks(container) {
  container.querySelectorAll('img.tab-favicon').forEach((img) => {
    img.addEventListener(
      'error',
      () => {
        const span = document.createElement('span');
        span.className = 'tab-favicon-fallback';
        span.textContent = '🌐';
        img.replaceWith(span);
      },
      { once: true }
    );
  });
}

function renderTopicsView(filtered) {
  const isSnapshotMode = Boolean(state.activeSnapshot);

  if (filtered.categories.length === 0) {
    dom.topicsContainer.innerHTML = `
      <div class="empty-state">
        <h3>No se encontraron pestañas</h3>
        <p>Prueba ajustando el texto de búsqueda o el filtro de ventana.</p>
      </div>
    `;
    return;
  }

  dom.topicsContainer.innerHTML = filtered.categories
    .map((cat) => {
      const isCollapsed = state.collapsedCategories.has(cat.id);
      const rowsHtml = cat.tabs
        .map((tab) => {
          const favHtml =
            tab.favIconUrl && /^https?:|^data:image\//i.test(tab.favIconUrl)
              ? `<img class="tab-favicon" src="${escapeHtml(tab.favIconUrl)}" alt="" loading="lazy" />`
              : `<span class="tab-favicon-fallback">🌐</span>`;

          const badges = [];
          if (tab.pinned) badges.push('<span class="chip" title="Pestaña fijada">📌</span>');
          if (tab.discarded) badges.push('<span class="chip" title="Hibernada (0 MB RAM)">💤</span>');
          if (tab.audible) badges.push('<span class="chip" title="Reproduciendo audio">🔊</span>');
          if (tab.isDuplicate) badges.push('<span class="chip chip-dup" title="URL duplicada">Duplicada</span>');
          if (tab.windowIncognito) badges.push('<span class="chip">Incógnito</span>');
          badges.push(`<span class="chip" title="Ventana ${tab.windowNumber}">V${tab.windowNumber}</span>`);

          const canDiscard = !tab.active && !tab.discarded;
          const rowActions = isSnapshotMode
            ? `<button class="icon-mini-btn" data-open-url="${escapeHtml(tab.url)}" type="button" title="Abrir en pestaña nueva">↗</button>`
            : `${
                canDiscard
                  ? `<button class="icon-mini-btn" data-discard-tab="${tab.id}" type="button" title="Hibernar pestaña (liberar RAM sin cerrar)">💤</button>`
                  : ''
              }
               <button class="icon-mini-btn" data-readlater-tab="${tab.id}" type="button" title="Enviar a Leer más tarde y cerrar">📥</button>
               <button class="icon-mini-btn" data-quick-rule-domain="${escapeHtml(tab.cleanHostname)}" data-quick-rule-cat="${escapeHtml(cat.name)}" type="button" title="Crear regla para este dominio">🏷️</button>
               <button class="icon-mini-btn danger" data-close-tab="${tab.id}" type="button" title="Cerrar pestaña en Chrome">✕</button>`;

          return `<li class="tab-row">
            ${favHtml}
            <div class="tab-main" data-tab-click="${tab.id}" data-window-id="${tab.windowId}" data-tab-url="${escapeHtml(tab.url)}" title="${escapeHtml(tab.category?.matchedBy || '')}">
              <div class="tab-title">${escapeHtml(tab.title)}</div>
              <div class="tab-url">${escapeHtml(tab.url)}</div>
            </div>
            <div class="tab-badges">${badges.join('')}</div>
            <div class="tab-row-actions">${rowActions}</div>
          </li>`;
        })
        .join('');

      const headerActions = isSnapshotMode
        ? `<button class="btn btn-secondary btn-sm" data-restore-category="${escapeHtml(cat.id)}" type="button">Abrir tema</button>`
        : `<button class="btn btn-secondary btn-sm" data-bookmark-category="${escapeHtml(cat.id)}" type="button" title="Guardar este tema en Favoritos">⭐</button>
           <button class="btn btn-secondary btn-sm" data-readlater-category="${escapeHtml(cat.id)}" type="button" title="Enviar este tema a Leer más tarde y cerrar">📥</button>`;

      return `<article class="cat-card${isCollapsed ? ' collapsed' : ''}" id="cat-card-${escapeHtml(cat.id)}">
        <header class="cat-header" data-toggle-cat="${escapeHtml(cat.id)}" style="border-left: 4px solid ${escapeHtml(cat.accentHex)}">
          <div class="cat-title-wrap">
            <span class="cat-chevron">▾</span>
            <h2><span>${escapeHtml(cat.icon)}</span> ${escapeHtml(cat.name)}</h2>
          </div>
          <div class="cat-header-right">
            <span class="cat-meta-text">${cat.uniqueDomains} ${cat.uniqueDomains === 1 ? 'dominio' : 'dominios'}</span>
            ${headerActions}
            <span class="pill">${cat.tabCount}</span>
          </div>
        </header>
        <ul class="tab-list">${rowsHtml}</ul>
      </article>`;
    })
    .join('');

  attachFaviconFallbacks(dom.topicsContainer);
}

function renderMemoryView() {
  const report = state.memoryReport;
  if (!report) return;

  dom.memorySortSelect.value = state.memorySortBy;
  dom.memoryHideDiscarded.checked = state.memoryHideDiscarded;

  // 1. Tarjeta de RAM del sistema + resumen
  const sys = state.systemMemory;
  const barClass =
    sys && sys.usedPercent >= 85 ? 'critical' : sys && sys.usedPercent >= 70 ? 'warn' : '';
  const sysBarHtml = sys
    ? `<div class="ram-bar-header">
         <span class="ram-bar-title">Memoria RAM del sistema (en tiempo real)</span>
         <span class="ram-bar-numbers">${escapeHtml(formatBytes(sys.usedBytes))} / ${escapeHtml(
        formatBytes(sys.totalBytes)
      )} usados (${sys.usedPercent}%) · ${escapeHtml(formatBytes(sys.availableBytes))} libres</span>
       </div>
       <div class="ram-progress-track">
         <div class="ram-progress-fill ${barClass}" style="width:${Math.min(100, sys.usedPercent)}%"></div>
       </div>`
    : `<div class="ram-bar-header"><span class="ram-bar-title">Estado de memoria de tus pestañas</span></div>`;

  const s = report.summary;
  dom.systemMemoryCard.innerHTML = `
    ${sysBarHtml}
    <div class="ram-stats-grid">
      <div class="ram-stat-box">
        <div class="ram-stat-value">${s.activeInRamCount}</div>
        <div class="ram-stat-label">Activas en RAM</div>
      </div>
      <div class="ram-stat-box">
        <div class="ram-stat-value">${s.discardedCount}</div>
        <div class="ram-stat-label">Hibernadas (0 MB)</div>
      </div>
      <div class="ram-stat-box">
        <div class="ram-stat-value">${escapeHtml(formatEstimatedTotal(s.estimatedTotalMB))}</div>
        <div class="ram-stat-label">Consumo estimado pestañas</div>
      </div>
      <div class="ram-stat-box">
        <div class="ram-stat-value">${s.idleOverThresholdCount}</div>
        <div class="ram-stat-label">Inactivas &gt; 1 hora en RAM</div>
      </div>
    </div>
    <p class="ram-disclaimer">
      ℹ️ La barra superior muestra la RAM real del sistema. Como Chrome estable no expone MB exactos por proceso a extensiones, el peso por pestaña es una estimación basada en su estado real (activa/hibernada/audio), perfil del sitio y tiempo sin usar. Para ver procesos del SO pulsa <strong>Shift + Esc</strong> en Chrome.
    </p>
  `;

  // Habilitar/deshabilitar botones masivos
  dom.btnDiscardIdle.disabled = s.idleOverThresholdCount === 0;
  dom.btnDiscardIdle.textContent = `💤 Hibernar inactivas (> 1 h) (${s.idleOverThresholdCount})`;
  dom.btnReadLaterOld.disabled = s.idleOver24hCount === 0;
  dom.btnReadLaterOld.textContent = `📥 Inactivas > 24 h a Leer más tarde (${s.idleOver24hCount})`;

  // 2. Filtrar y renderizar listado ordenado
  const normQuery = normalizeText(state.filters.query).trim();
  const winFilter = state.filters.windowId === 'all' ? null : Number(state.filters.windowId);

  const visibleTabs = report.tabs.filter((tab) => {
    if (state.memoryHideDiscarded && tab.memory.memoryState === 'discarded') return false;
    if (winFilter !== null && tab.windowId !== winFilter) return false;
    if (normQuery) {
      const hay = normalizeText(`${tab.title} ${tab.url} ${tab.category?.categoryName || ''}`);
      if (!hay.includes(normQuery)) return false;
    }
    return true;
  });

  if (visibleTabs.length === 0) {
    dom.memoryListContainer.innerHTML = `
      <div class="empty-state">
        <h3>No hay pestañas para mostrar con estos filtros</h3>
        <p>¡Excelente! O no hay coincidencias con tu búsqueda actual.</p>
      </div>
    `;
    return;
  }

  dom.memoryListContainer.innerHTML = `<ul class="tab-list">${visibleTabs
    .map((tab) => {
      const m = tab.memory;
      const favHtml =
        tab.favIconUrl && /^https?:|^data:image\//i.test(tab.favIconUrl)
          ? `<img class="tab-favicon" src="${escapeHtml(tab.favIconUrl)}" alt="" loading="lazy" />`
          : `<span class="tab-favicon-fallback">🌐</span>`;

      const mbText = m.memoryState === 'discarded' ? '0 MB' : `~${m.estimatedMB} MB`;
      const stateChipClass =
        m.memoryState === 'discarded' ? 'chip chip-ok' : m.memoryState === 'frozen' ? 'chip' : 'chip chip-dup';

      return `<li class="tab-row">
        <span class="ram-pill ram-tier-${escapeHtml(m.tier)}" title="Estimación orientativa (${escapeHtml(m.tierLabel)})">${escapeHtml(mbText)}</span>
        ${favHtml}
        <div class="tab-main" data-tab-click="${tab.id}" data-window-id="${tab.windowId}" data-tab-url="${escapeHtml(tab.url)}">
          <div class="tab-title">${escapeHtml(tab.title)}</div>
          <div class="tab-url">${escapeHtml(tab.cleanHostname)} · ${escapeHtml(tab.category?.icon || '')} ${escapeHtml(tab.category?.categoryName || '')}</div>
        </div>
        <div class="tab-badges">
          <span class="${stateChipClass}">${escapeHtml(m.memoryStateLabel)}</span>
          <span class="chip" title="Último acceso">${escapeHtml(m.idleLabel)}</span>
          ${tab.pinned ? '<span class="chip" title="Fijada">📌</span>' : ''}
          <span class="chip">V${tab.windowNumber}</span>
        </div>
        <div class="tab-row-actions">
          <button class="btn btn-secondary btn-sm" data-focus-tab="${tab.id}" data-window-id="${tab.windowId}" type="button">Ir</button>
          <button class="btn btn-secondary btn-sm" data-discard-tab="${tab.id}" type="button" ${
        m.canDiscard ? '' : 'disabled'
      } title="Hibernar para liberar RAM sin cerrar">💤</button>
          <button class="btn btn-secondary btn-sm" data-readlater-tab="${tab.id}" type="button" title="Guardar en Leer más tarde y cerrar">📥</button>
          <button class="icon-mini-btn danger" data-close-tab="${tab.id}" type="button" title="Cerrar pestaña">✕</button>
        </div>
      </li>`;
    })
    .join('')}</ul>`;

  attachFaviconFallbacks(dom.memoryListContainer);
}

function renderReadLaterView() {
  const items = state.readLaterItems || [];
  const pendingCount = items.filter((i) => !i.read).length;
  const readCount = items.length - pendingCount;

  dom.rlFilterButtons.forEach((btn) => {
    const f = btn.dataset.rlFilter;
    btn.classList.toggle('active', f === state.readLaterFilter);
    if (f === 'pending') btn.textContent = `Pendientes (${pendingCount})`;
    if (f === 'read') btn.textContent = `Leídos (${readCount})`;
    if (f === 'all') btn.textContent = `Todos (${items.length})`;
  });

  dom.btnClearRlRead.disabled = readCount === 0;
  dom.btnSyncChromeRl.disabled = pendingCount === 0 || !isChromeReadingListAvailable();

  const normQuery = normalizeText(state.filters.query).trim();
  const filtered = items.filter((item) => {
    if (state.readLaterFilter === 'pending' && item.read) return false;
    if (state.readLaterFilter === 'read' && !item.read) return false;
    if (normQuery) {
      const hay = normalizeText(`${item.title} ${item.url} ${item.categoryName}`);
      if (!hay.includes(normQuery)) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    dom.readLaterContainer.innerHTML = `
      <div class="empty-state">
        <h3>${items.length === 0 ? 'Tu bandeja "Leer más tarde" está vacía' : 'Sin artículos en este filtro'}</h3>
        <p>Usa el botón <strong>📥</strong> en cualquier pestaña o tema para guardarla aquí y cerrarla liberando RAM.</p>
      </div>
    `;
    return;
  }

  // Agrupar por tema
  const byCat = new Map();
  for (const item of filtered) {
    const key = item.categoryId || 'otros';
    if (!byCat.has(key)) {
      byCat.set(key, {
        id: key,
        name: item.categoryName || 'Otros / Sin Clasificar',
        icon: item.categoryIcon || '📁',
        accentHex: item.categoryAccentHex || '#64748b',
        items: [],
      });
    }
    byCat.get(key).items.push(item);
  }

  const groups = Array.from(byCat.values()).sort((a, b) => b.items.length - a.items.length);

  dom.readLaterContainer.innerHTML = groups
    .map((group) => {
      const rows = group.items
        .map((item) => {
          const favHtml =
            item.favIconUrl && /^https?:|^data:image\//i.test(item.favIconUrl)
              ? `<img class="tab-favicon" src="${escapeHtml(item.favIconUrl)}" alt="" loading="lazy" />`
              : `<span class="tab-favicon-fallback">🌐</span>`;

          return `<li class="tab-row${item.read ? ' rl-item-read' : ''}">
            ${favHtml}
            <div class="tab-main" data-rl-open="${escapeHtml(item.id)}" data-rl-url="${escapeHtml(item.url)}">
              <div class="tab-title">${escapeHtml(item.title)}</div>
              <div class="tab-url">${escapeHtml(item.url)}</div>
            </div>
            <div class="tab-badges">
              <span class="chip">${escapeHtml(formatDate(item.savedAt))}</span>
              <span class="chip ${item.read ? 'chip-ok' : 'chip-dup'}">${item.read ? 'Leído' : 'Pendiente'}</span>
            </div>
            <div class="tab-row-actions">
              <button class="btn btn-secondary btn-sm" data-rl-toggle="${escapeHtml(item.id)}" type="button" title="${
            item.read ? 'Marcar como pendiente' : 'Marcar como leído'
          }">${item.read ? '↩ Pendiente' : '✓ Leído'}</button>
              ${
                isChromeReadingListAvailable()
                  ? `<button class="icon-mini-btn" data-rl-push-chrome="${escapeHtml(item.id)}" type="button" title="Enviar a la Lista de lectura nativa de Chrome">📖</button>`
                  : ''
              }
              <button class="icon-mini-btn danger" data-rl-delete="${escapeHtml(item.id)}" type="button" title="Eliminar">✕</button>
            </div>
          </li>`;
        })
        .join('');

      return `<article class="cat-card">
        <header class="cat-header" style="border-left: 4px solid ${escapeHtml(group.accentHex)}; cursor: default;">
          <div class="cat-title-wrap">
            <h2><span>${escapeHtml(group.icon)}</span> ${escapeHtml(group.name)}</h2>
          </div>
          <div class="cat-header-right">
            <button class="btn btn-secondary btn-sm" data-rl-open-group="${escapeHtml(group.id)}" type="button">Abrir tema</button>
            <span class="pill">${group.items.length}</span>
          </div>
        </header>
        <ul class="tab-list">${rows}</ul>
      </article>`;
    })
    .join('');

  attachFaviconFallbacks(dom.readLaterContainer);
}

function renderDuplicatesView() {
  const index = state.liveIndex;
  const duplicates = index?.duplicates || [];
  dom.dedupModeSelect.value = state.preferences.dedupMode;

  const totalRemovable = duplicates.reduce((acc, g) => acc + g.removableTabIds.length, 0);
  dom.btnCloseAllDups.disabled = totalRemovable === 0;
  dom.btnCloseAllDups.textContent =
    totalRemovable > 0
      ? `Cerrar ${totalRemovable} ${totalRemovable === 1 ? 'copia duplicada' : 'copias duplicadas'}`
      : 'No hay duplicados';

  if (duplicates.length === 0) {
    dom.duplicatesContainer.innerHTML = `
      <div class="empty-state">
        <h3>¡Sin pestañas duplicadas!</h3>
        <p>Todas tus pestañas abiertas tienen URLs únicas según el modo actual.</p>
      </div>
    `;
    return;
  }

  dom.duplicatesContainer.innerHTML = duplicates
    .map((group) => {
      const itemsHtml = group.tabs
        .map((tab) => {
          const isKept = tab.id === group.keepTabId;
          return `<li class="tab-row">
            <div class="tab-main" data-tab-click="${tab.id}" data-window-id="${tab.windowId}" data-tab-url="${escapeHtml(tab.url)}">
              <div class="tab-title">${escapeHtml(tab.title)}</div>
              <div class="tab-url">${escapeHtml(tab.url)}</div>
            </div>
            <div class="tab-badges">
              <span class="chip">Ventana ${tab.windowNumber}</span>
              ${tab.pinned ? '<span class="chip">📌 Fijada</span>' : ''}
              ${isKept ? '<span class="chip chip-ok">Se conserva</span>' : '<span class="chip chip-dup">Copia</span>'}
            </div>
            <div class="tab-row-actions">
              <button class="btn btn-secondary btn-sm" data-focus-tab="${tab.id}" data-window-id="${tab.windowId}" type="button">Ir</button>
              <button class="btn btn-secondary btn-sm" data-close-tab="${tab.id}" type="button">Cerrar</button>
            </div>
          </li>`;
        })
        .join('');

      return `<article class="dup-card">
        <header class="dup-card-header">
          <span class="dup-key">${escapeHtml(group.dedupKey)}</span>
          <span class="pill pill-warn has-items">${group.tabs.length} copias</span>
        </header>
        <ul class="tab-list">${itemsHtml}</ul>
      </article>`;
    })
    .join('');
}

function renderSnapshotsView() {
  if (state.snapshots.length === 0) {
    dom.snapshotsContainer.innerHTML = `
      <div class="empty-state">
        <h3>Aún no tienes snapshots guardados</h3>
        <p>Guarda una instantánea de tus pestañas actuales para poder revisarla o restaurarla cuando quieras.</p>
      </div>
    `;
    return;
  }

  dom.snapshotsContainer.innerHTML = state.snapshots
    .map((snap) => {
      const s = snap.index?.summary || {};
      return `<article class="snap-card">
        <div class="snap-info">
          <h3>${escapeHtml(snap.name)}</h3>
          <div class="snap-meta">
            ${escapeHtml(formatDate(snap.createdAt))} · ${s.totalTabs ?? 0} pestañas · ${s.totalWindows ?? 0} ventanas · ${s.totalCategories ?? 0} temas
          </div>
        </div>
        <div class="snap-actions">
          <button class="btn btn-primary btn-sm" data-snap-view="${escapeHtml(snap.id)}" type="button">Ver índice</button>
          <button class="btn btn-secondary btn-sm" data-snap-export-md="${escapeHtml(snap.id)}" type="button">MD</button>
          <button class="btn btn-secondary btn-sm" data-snap-export-html="${escapeHtml(snap.id)}" type="button">HTML</button>
          <button class="btn btn-secondary btn-sm" data-snap-rename="${escapeHtml(snap.id)}" type="button">Renombrar</button>
          <button class="btn btn-secondary btn-sm" data-snap-delete="${escapeHtml(snap.id)}" type="button">Eliminar</button>
        </div>
      </article>`;
    })
    .join('');
}

function renderRulesList() {
  if (state.customRules.length === 0) {
    dom.rulesList.innerHTML = '<li class="rule-item">No hay reglas personalizadas todavía.</li>';
    return;
  }

  const typeLabels = {
    domain: 'Dominio',
    url: 'URL',
    title: 'Título',
    regex: 'Regex',
  };

  dom.rulesList.innerHTML = state.customRules
    .map(
      (rule) => `<li class="rule-item${rule.enabled === false ? ' disabled' : ''}">
        <div>
          <strong>${escapeHtml(typeLabels[rule.matchType] || rule.matchType)}:</strong>
          <code>${escapeHtml(rule.pattern)}</code>
          → <strong>${escapeHtml(rule.categoryName)}</strong>
        </div>
        <div class="tab-row-actions">
          <button class="btn btn-secondary btn-sm" data-rule-toggle="${escapeHtml(rule.id)}" type="button">
            ${rule.enabled === false ? 'Activar' : 'Pausar'}
          </button>
          <button class="btn btn-secondary btn-sm" data-rule-delete="${escapeHtml(rule.id)}" type="button">
            Eliminar
          </button>
        </div>
      </li>`
    )
    .join('');
}

function switchView(viewName) {
  if (!VALID_VIEWS.includes(viewName)) return;
  state.view = viewName;
  dom.navButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  dom.viewTopics.classList.toggle('hidden', viewName !== 'topics');
  dom.viewMemory.classList.toggle('hidden', viewName !== 'memory');
  dom.viewReadLater.classList.toggle('hidden', viewName !== 'readlater');
  dom.viewDuplicates.classList.toggle('hidden', viewName !== 'duplicates');
  dom.viewSnapshots.classList.toggle('hidden', viewName !== 'snapshots');
}

function renderAll() {
  const activeIndex = getActiveIndex();
  if (!activeIndex) return;

  renderWindowSelector(activeIndex);
  dom.sortSelect.value = state.preferences.sortCategoriesBy;

  const filtered = filterIndex(activeIndex, state.filters);
  renderContextBanner();
  renderSidebarAndMetrics(activeIndex, filtered);
  renderTopicsView(filtered);
  renderMemoryView();
  renderReadLaterView();
  renderDuplicatesView();
  renderSnapshotsView();
  renderRulesList();
}

// --- Modal de Favoritos ---

function updateBookmarkModalDynamicUI() {
  const selectedMode =
    dom.bmModeRadios.find((r) => r.checked)?.value || 'merge';
  dom.bmSessionNameWrap.classList.toggle('hidden', selectedMode !== 'dated');

  const willClose = dom.bmCloseTabs.checked && !state.activeSnapshot;
  dom.bmKeepPinnedWrap.classList.toggle('hidden', !willClose);
  dom.btnSubmitBookmarks.textContent = willClose
    ? '⭐ Guardar en Favoritos y cerrar pestañas'
    : '⭐ Guardar en Favoritos';
}

async function openBookmarksModal(options = {}) {
  const { categoryIds = null, defaultCloseTabs = false } = options;
  state.bookmarkScopeCategoryIds = categoryIds;

  const active = getActiveIndex();
  if (!active) return;

  const filtered = filterIndex(active, state.filters);
  const targetCategories = categoryIds
    ? active.categories.filter((c) => categoryIds.includes(c.id))
    : filtered.categories;
  const totalTabs = targetCategories.reduce((acc, c) => acc + c.tabs.length, 0);

  if (totalTabs === 0) {
    showToast('No hay pestañas en la selección actual para guardar en Favoritos.');
    return;
  }

  const scopeTitle =
    categoryIds && targetCategories.length === 1
      ? `Tema: <strong>${escapeHtml(targetCategories[0].icon)} ${escapeHtml(targetCategories[0].name)}</strong>`
      : state.filters.query || state.filters.windowId !== 'all'
      ? 'Vista filtrada actual'
      : state.activeSnapshot
      ? `Snapshot: <strong>${escapeHtml(state.activeSnapshot.name)}</strong>`
      : 'Todo el índice abierto';

  dom.bookmarksScopeSummary.innerHTML = `${scopeTitle} · <strong>${totalTabs}</strong> ${
    totalTabs === 1 ? 'pestaña' : 'pestañas'
  } en <strong>${targetCategories.length}</strong> ${targetCategories.length === 1 ? 'tema' : 'temas'}.`;

  // Poblar carpetas raíz de Chrome Bookmarks
  const roots = await getBookmarkRootFolders();
  dom.bmParentFolder.innerHTML = roots
    .map((r) => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.title)}</option>`)
    .join('');

  // Preferencias previas
  const savedMode = state.preferences.bookmarkMode || 'merge';
  dom.bmModeRadios.forEach((r) => {
    r.checked = r.value === savedMode;
  });
  dom.bmRootName.value = state.preferences.bookmarkRootName || 'TabIndex';
  dom.bmSessionName.value = `Sesión ${new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date())}`;

  // En modo snapshot no hay pestañas en vivo que cerrar
  dom.bmCloseTabs.disabled = Boolean(state.activeSnapshot);
  dom.bmCloseTabs.checked = !state.activeSnapshot && Boolean(defaultCloseTabs);
  dom.bmKeepPinned.checked = true;

  const rlAvailable = isChromeReadingListAvailable();
  dom.bmSyncRlWrap.classList.toggle('hidden', !rlAvailable);
  dom.bmSyncReadingList.checked = rlAvailable && Boolean(state.preferences.syncChromeReadingList);

  updateBookmarkModalDynamicUI();
  dom.modalBookmarks.classList.remove('hidden');
}

function closeBookmarksModal() {
  dom.modalBookmarks.classList.add('hidden');
}

// --- Modales Settings y Snapshot ---

function openSettingsModal(tab = 'rules', prefill = null) {
  dom.modalSettings.classList.remove('hidden');
  selectSettingsTab(tab);

  if (prefill) {
    dom.ruleMatchType.value = prefill.matchType || 'domain';
    dom.rulePattern.value = prefill.pattern || '';
    dom.ruleCategory.value = prefill.categoryName || '';
    dom.ruleCategory.focus();
  }

  dom.aiProvider.value = state.aiConfig.provider;
  dom.aiModel.value = state.aiConfig.model || AI_PROVIDERS[state.aiConfig.provider].defaultModel;
  dom.aiApikey.value = state.aiConfig.apiKey || '';
  dom.aiStripQuery.checked = state.aiConfig.stripQuery !== false;
  dom.aiIncludeInternal.checked = Boolean(state.aiConfig.includeInternal);
}

function closeSettingsModal() {
  dom.modalSettings.classList.add('hidden');
}

function selectSettingsTab(tabName) {
  dom.modalTabs.forEach((b) => b.classList.toggle('active', b.dataset.modalTab === tabName));
  dom.modalTabRules.classList.toggle('hidden', tabName !== 'rules');
  dom.modalTabAi.classList.toggle('hidden', tabName !== 'ai');
}

function openSnapshotModal() {
  const defaultName = `Sesión ${new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(new Date())}`;
  dom.snapshotNameInput.value = defaultName;
  dom.modalSnapshot.classList.remove('hidden');
  dom.snapshotNameInput.select();
}

function closeSnapshotModal() {
  dom.modalSnapshot.classList.add('hidden');
}

// --- IA Opcional ---

async function runAIRefinement() {
  if (!state.aiConfig?.apiKey?.trim()) {
    openSettingsModal('ai');
    showToast('Configura tu API key de Gemini u OpenAI para refinar con IA.');
    return;
  }

  const providerMeta = AI_PROVIDERS[state.aiConfig.provider] || AI_PROVIDERS.gemini;
  const granted = await ensureHostPermission(providerMeta.originPermission);
  if (!granted) {
    showToast(`Permiso de red denegado para ${providerMeta.name}.`, true);
    return;
  }

  const allTabs = (state.liveIndex?.categories || []).flatMap((c) => c.tabs);
  if (allTabs.length === 0) {
    showToast('No hay pestañas abiertas para clasificar.');
    return;
  }

  dom.btnAiRefine.disabled = true;
  dom.btnAiRefine.textContent = '✨ Clasificando...';
  try {
    const result = await classifyTabsWithAI(allTabs, state.aiConfig);
    state.aiOverrides = result.overrides;
    state.aiMeta = {
      provider: providerMeta.name,
      model: result.model,
      processedCount: result.processedCount,
    };
    state.activeSnapshot = null;
    rebuildLiveIndex();
    switchView('topics');
    renderAll();
    showToast(`IA completada: ${result.processedCount} pestañas refinadas con ${result.model}.`);
  } catch (err) {
    showToast(`Error IA (se mantiene índice local): ${err.message}`, true);
  } finally {
    dom.btnAiRefine.disabled = false;
    dom.btnAiRefine.textContent = '✨ IA';
  }
}

// --- Eventos ---

function findLiveTabById(tabId) {
  for (const cat of state.liveIndex?.categories || []) {
    const found = cat.tabs.find((t) => t.id === tabId);
    if (found) return found;
  }
  return null;
}

function bindEvents() {
  // Navegación principal
  dom.navButtons.forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  // Búsqueda y filtros
  dom.searchInput.addEventListener('input', () => {
    state.filters.query = dom.searchInput.value;
    renderAll();
  });

  dom.windowFilter.addEventListener('change', () => {
    state.filters.windowId = dom.windowFilter.value;
    renderAll();
  });

  dom.sortSelect.addEventListener('change', async () => {
    state.preferences = await savePreferences({ sortCategoriesBy: dom.sortSelect.value });
    rebuildLiveIndex();
    renderAll();
  });

  // Colapsar / expandir todo
  dom.btnToggleCollapse.addEventListener('click', () => {
    const active = getActiveIndex();
    if (!active) return;
    const allIds = active.categories.map((c) => c.id);
    const allCollapsed = allIds.every((id) => state.collapsedCategories.has(id));
    if (allCollapsed) {
      state.collapsedCategories.clear();
    } else {
      allIds.forEach((id) => state.collapsedCategories.add(id));
    }
    renderAll();
  });

  // Salto desde TOC lateral
  dom.tocList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cat-jump]');
    if (!btn) return;
    const catId = btn.dataset.catJump;
    if (state.view !== 'topics') switchView('topics');
    state.collapsedCategories.delete(catId);
    renderAll();
    const el = document.getElementById(`cat-card-${catId}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Re-escanear, IA y Favoritos
  dom.btnRescan.addEventListener('click', () => {
    state.activeSnapshot = null;
    scanAndRefresh(true);
  });

  dom.btnAiRefine.addEventListener('click', runAIRefinement);
  dom.btnOpenBookmarks.addEventListener('click', () => openBookmarksModal());

  // Dropdowns
  dom.btnGroupMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = dom.dropdownGroup.classList.contains('open');
    closeAllDropdowns();
    if (!isOpen) dom.dropdownGroup.classList.add('open');
  });

  dom.btnExportMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    const isOpen = dom.dropdownExport.classList.contains('open');
    closeAllDropdowns();
    if (!isOpen) dom.dropdownExport.classList.add('open');
  });

  document.addEventListener('click', closeAllDropdowns);

  // Tab Groups
  dom.actionGroupTabs.addEventListener('click', async () => {
    closeAllDropdowns();
    if (!state.liveIndex) return;
    try {
      const res = await groupTabsByCategory(state.liveIndex);
      const pinnedNote = res.skippedPinned > 0 ? ` (${res.skippedPinned} fijadas omitidas)` : '';
      showToast(
        `${res.groupsCreated} Tab Groups creados en ${res.windowsAffected} ventanas${pinnedNote}.`
      );
    } catch (err) {
      showToast(`No se pudieron crear los Tab Groups: ${err.message}`, true);
    }
  });

  dom.actionUngroupTabs.addEventListener('click', async () => {
    closeAllDropdowns();
    try {
      const count = await ungroupAllTabs();
      showToast(count > 0 ? `${count} pestañas desagrupadas.` : 'No había pestañas agrupadas.');
    } catch (err) {
      showToast(`Error al desagrupar: ${err.message}`, true);
    }
  });

  // Exportar
  const getExportData = () => {
    const active = getActiveIndex();
    const title = state.activeSnapshot
      ? `Índice Temático — ${state.activeSnapshot.name}`
      : 'Índice Temático de Pestañas';
    const stamp = new Date().toISOString().slice(0, 10);
    return { active, title, stamp };
  };

  dom.exportCopyMd.addEventListener('click', async () => {
    closeAllDropdowns();
    const { active, title } = getExportData();
    if (!active) return;
    await navigator.clipboard.writeText(exportToMarkdown(active, { title }));
    showToast('Índice Markdown copiado al portapapeles.');
  });

  dom.exportDownloadMd.addEventListener('click', () => {
    closeAllDropdowns();
    const { active, title, stamp } = getExportData();
    if (!active) return;
    downloadFile(exportToMarkdown(active, { title }), `tabindex-${stamp}.md`, 'text/markdown;charset=utf-8');
    showToast('Archivo Markdown descargado.');
  });

  dom.exportDownloadHtml.addEventListener('click', () => {
    closeAllDropdowns();
    const { active, title, stamp } = getExportData();
    if (!active) return;
    downloadFile(exportToHtml(active, { title }), `tabindex-${stamp}.html`, 'text/html;charset=utf-8');
    showToast('Archivo HTML navegable descargado.');
  });

  dom.exportDownloadJson.addEventListener('click', () => {
    closeAllDropdowns();
    const { active, stamp } = getExportData();
    if (!active) return;
    downloadFile(exportToJson(active), `tabindex-${stamp}.json`, 'application/json;charset=utf-8');
    showToast('Archivo JSON descargado.');
  });

  // Modal Favoritos
  dom.btnCloseBookmarksModal.addEventListener('click', closeBookmarksModal);
  dom.btnCancelBookmarks.addEventListener('click', closeBookmarksModal);
  dom.modalBookmarks.addEventListener('click', (e) => {
    if (e.target === dom.modalBookmarks) closeBookmarksModal();
  });
  dom.bmModeRadios.forEach((r) => r.addEventListener('change', updateBookmarkModalDynamicUI));
  dom.bmCloseTabs.addEventListener('change', updateBookmarkModalDynamicUI);

  dom.formSaveBookmarks.addEventListener('submit', async (e) => {
    e.preventDefault();
    const active = getActiveIndex();
    if (!active) return;

    const mode = dom.bmModeRadios.find((r) => r.checked)?.value || 'merge';
    const parentFolderId = dom.bmParentFolder.value;
    const rootFolderName = dom.bmRootName.value.trim() || 'TabIndex';
    const sessionName = dom.bmSessionName.value.trim();
    const shouldClose = dom.bmCloseTabs.checked && !state.activeSnapshot;
    const keepPinned = dom.bmKeepPinned.checked;
    const syncRl = dom.bmSyncReadingList.checked && isChromeReadingListAvailable();

    const sourceIndex = state.bookmarkScopeCategoryIds
      ? active
      : filterIndex(active, state.filters);

    dom.btnSubmitBookmarks.disabled = true;
    try {
      state.preferences = await savePreferences({
        bookmarkMode: mode,
        bookmarkRootName: rootFolderName,
        syncChromeReadingList: syncRl,
      });

      const res = await saveIndexToBookmarks(sourceIndex, {
        mode,
        parentFolderId,
        rootFolderName,
        sessionName,
        categoryIds: state.bookmarkScopeCategoryIds,
      });

      let rlNote = '';
      if (syncRl) {
        const savedIdSet = new Set(res.savedTabIds);
        const tabsForRl = sourceIndex.categories
          .flatMap((c) => c.tabs)
          .filter((t) => savedIdSet.has(t.id));
        const rlRes = await addTabsToChromeReadingList(tabsForRl);
        if (rlRes.addedCount > 0) rlNote = ` · +${rlRes.addedCount} en Reading List`;
      }

      let closedNote = '';
      if (shouldClose && res.savedTabIds.length > 0) {
        const closeRes = await closeTabsSafely(res.savedTabIds, { skipPinned: keepPinned });
        closedNote = ` · ${closeRes.closedCount} pestañas cerradas`;
      }

      closeBookmarksModal();
      await scanAndRefresh(false);

      const dupNote =
        res.skippedDuplicateCount > 0 ? ` (${res.skippedDuplicateCount} ya existían)` : '';
      showToast(
        `⭐ Guardados ${res.createdCount} marcadores en "${res.targetFolderTitle}"${dupNote}${rlNote}${closedNote}.`
      );
    } catch (err) {
      showToast(`Error al guardar en Favoritos: ${err.message}`, true);
    } finally {
      dom.btnSubmitBookmarks.disabled = false;
    }
  });

  // Snapshots modal
  dom.btnSaveSnapshot.addEventListener('click', openSnapshotModal);
  dom.btnNewSnapshotFromView.addEventListener('click', openSnapshotModal);
  dom.btnCloseSnapshotModal.addEventListener('click', closeSnapshotModal);
  dom.btnCancelSnapshot.addEventListener('click', closeSnapshotModal);

  dom.formSaveSnapshot.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.liveIndex) return;
    const snap = await saveSnapshot(state.liveIndex, dom.snapshotNameInput.value);
    state.snapshots = await getSnapshots();
    closeSnapshotModal();
    renderAll();
    showToast(`Snapshot "${snap.name}" guardado.`);
  });

  // Tema claro/oscuro
  dom.btnThemeToggle.addEventListener('click', async () => {
    const order = ['system', 'light', 'dark'];
    const current = state.preferences.theme || 'system';
    const next = order[(order.indexOf(current) + 1) % order.length];
    state.preferences = await savePreferences({ theme: next });
    applyTheme(next);
    const labels = { system: 'Automático', light: 'Claro', dark: 'Oscuro' };
    showToast(`Tema cambiado a: ${labels[next]}`);
  });

  // --- Interacciones en Vista Índice por tema ---
  dom.topicsContainer.addEventListener('click', async (e) => {
    const bmCatBtn = e.target.closest('[data-bookmark-category]');
    if (bmCatBtn) {
      e.stopPropagation();
      openBookmarksModal({ categoryIds: [bmCatBtn.dataset.bookmarkCategory] });
      return;
    }

    const rlCatBtn = e.target.closest('[data-readlater-category]');
    if (rlCatBtn) {
      e.stopPropagation();
      const cat = state.liveIndex?.categories.find((c) => c.id === rlCatBtn.dataset.readlaterCategory);
      if (cat) {
        await sendTabsToReadLaterAndClose(cat.tabs, { skipPinned: true, alsoClose: true });
      }
      return;
    }

    const restoreBtn = e.target.closest('[data-restore-category]');
    if (restoreBtn) {
      e.stopPropagation();
      const catId = restoreBtn.dataset.restoreCategory;
      const cat = getActiveIndex()?.categories.find((c) => c.id === catId);
      if (cat) {
        const urls = cat.tabs.map((t) => t.url);
        const created = await openUrlsInNewWindow(urls);
        showToast(created ? `Se abrió "${cat.name}" en una nueva ventana.` : 'No hay URLs http/https para abrir.');
      }
      return;
    }

    const discardBtn = e.target.closest('[data-discard-tab]');
    if (discardBtn) {
      const tabId = Number(discardBtn.dataset.discardTab);
      const res = await discardTabs([tabId], { skipPinned: false, skipAudible: false });
      await scanAndRefresh(false);
      showToast(res.discardedCount > 0 ? '💤 Pestaña hibernada (RAM liberada).' : 'No se pudo hibernar esa pestaña.');
      return;
    }

    const rlTabBtn = e.target.closest('[data-readlater-tab]');
    if (rlTabBtn) {
      const tab = findLiveTabById(Number(rlTabBtn.dataset.readlaterTab));
      if (tab) {
        await sendTabsToReadLaterAndClose([tab], { skipPinned: false, alsoClose: true });
      }
      return;
    }

    const openUrlBtn = e.target.closest('[data-open-url]');
    if (openUrlBtn) {
      await openUrl(openUrlBtn.dataset.openUrl);
      return;
    }

    const quickRuleBtn = e.target.closest('[data-quick-rule-domain]');
    if (quickRuleBtn) {
      openSettingsModal('rules', {
        matchType: 'domain',
        pattern: quickRuleBtn.dataset.quickRuleDomain,
        categoryName: quickRuleBtn.dataset.quickRuleCat,
      });
      return;
    }

    const closeTabBtn = e.target.closest('[data-close-tab]');
    if (closeTabBtn) {
      const tabId = Number(closeTabBtn.dataset.closeTab);
      try {
        await closeTabs([tabId]);
        await scanAndRefresh(false);
        showToast('Pestaña cerrada.');
      } catch (err) {
        showToast(`No se pudo cerrar la pestaña: ${err.message}`, true);
      }
      return;
    }

    const tabMain = e.target.closest('[data-tab-click]');
    if (tabMain) {
      if (state.activeSnapshot) {
        await openUrl(tabMain.dataset.tabUrl);
      } else {
        const tabId = Number(tabMain.dataset.tabClick);
        const winId = Number(tabMain.dataset.windowId);
        try {
          await focusTab(tabId, winId);
        } catch {
          showToast('La pestaña ya no está abierta. Re-escaneando...', true);
          await scanAndRefresh(false);
        }
      }
      return;
    }

    const header = e.target.closest('[data-toggle-cat]');
    if (header) {
      const catId = header.dataset.toggleCat;
      if (state.collapsedCategories.has(catId)) {
        state.collapsedCategories.delete(catId);
      } else {
        state.collapsedCategories.add(catId);
      }
      renderAll();
    }
  });

  // --- Interacciones en Vista Memoria y RAM ---
  dom.memorySortSelect.addEventListener('change', () => {
    state.memorySortBy = dom.memorySortSelect.value;
    state.memoryReport = buildMemoryReport(state.liveIndex, { sortBy: state.memorySortBy });
    renderMemoryView();
  });

  dom.memoryHideDiscarded.addEventListener('change', () => {
    state.memoryHideDiscarded = dom.memoryHideDiscarded.checked;
    renderMemoryView();
  });

  dom.btnDiscardIdle.addEventListener('click', async () => {
    const thresholdMs = 60 * 60 * 1000;
    const ids = (state.memoryReport?.tabs || [])
      .filter((t) => t.memory.canDiscard && t.memory.idleMs != null && t.memory.idleMs >= thresholdMs)
      .map((t) => t.id);
    const res = await discardTabs(ids, { skipPinned: true, skipAudible: true });
    await scanAndRefresh(false);
    showToast(`💤 ${res.discardedCount} pestañas inactivas hibernadas.`);
  });

  dom.btnDiscardAll.addEventListener('click', async () => {
    const ids = (state.memoryReport?.tabs || [])
      .filter((t) => t.memory.canDiscard)
      .map((t) => t.id);
    const res = await discardTabs(ids, { skipPinned: true, skipAudible: true });
    await scanAndRefresh(false);
    showToast(
      `💤 ${res.discardedCount} pestañas hibernadas${
        res.skippedCount > 0 ? ` (${res.skippedCount} activas/fijadas/con audio conservadas)` : ''
      }.`
    );
  });

  dom.btnReadLaterOld.addEventListener('click', async () => {
    const dayMs = 24 * 60 * 60 * 1000;
    const oldTabs = (state.memoryReport?.tabs || []).filter(
      (t) => !t.pinned && t.memory.idleMs != null && t.memory.idleMs >= dayMs
    );
    await sendTabsToReadLaterAndClose(oldTabs, { skipPinned: true, alsoClose: true });
  });

  dom.btnBookmarkAndCloseAll.addEventListener('click', () => {
    openBookmarksModal({ defaultCloseTabs: true });
  });

  dom.memoryListContainer.addEventListener('click', async (e) => {
    const discardBtn = e.target.closest('[data-discard-tab]');
    if (discardBtn) {
      const tabId = Number(discardBtn.dataset.discardTab);
      const res = await discardTabs([tabId], { skipPinned: false, skipAudible: false });
      await scanAndRefresh(false);
      showToast(res.discardedCount > 0 ? '💤 Pestaña hibernada.' : 'No se pudo hibernar esta pestaña.');
      return;
    }

    const rlBtn = e.target.closest('[data-readlater-tab]');
    if (rlBtn) {
      const tab = findLiveTabById(Number(rlBtn.dataset.readlaterTab));
      if (tab) {
        await sendTabsToReadLaterAndClose([tab], { skipPinned: false, alsoClose: true });
      }
      return;
    }

    const closeBtn = e.target.closest('[data-close-tab]');
    if (closeBtn) {
      await closeTabs([Number(closeBtn.dataset.closeTab)]);
      await scanAndRefresh(false);
      showToast('Pestaña cerrada.');
      return;
    }

    const focusEl = e.target.closest('[data-focus-tab], [data-tab-click]');
    if (focusEl) {
      const tabId = Number(focusEl.dataset.focusTab || focusEl.dataset.tabClick);
      const winId = Number(focusEl.dataset.windowId);
      try {
        await focusTab(tabId, winId);
      } catch {
        showToast('La pestaña ya no está abierta. Re-escaneando...', true);
        await scanAndRefresh(false);
      }
    }
  });

  // --- Interacciones en Vista Leer más tarde ---
  dom.rlFilterButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.readLaterFilter = btn.dataset.rlFilter;
      renderReadLaterView();
    });
  });

  dom.btnClearRlRead.addEventListener('click', async () => {
    state.readLaterItems = await clearReadLaterReadItems();
    renderAll();
    showToast('Artículos leídos eliminados de la bandeja.');
  });

  dom.btnSyncChromeRl.addEventListener('click', async () => {
    const pending = state.readLaterItems.filter((i) => !i.read);
    try {
      const res = await addTabsToChromeReadingList(pending);
      showToast(
        `📖 ${res.addedCount} enviados a la Lista de lectura de Chrome${
          res.skippedExistingCount > 0 ? ` (${res.skippedExistingCount} ya estaban)` : ''
        }.`
      );
    } catch (err) {
      showToast(`Error con Chrome Reading List: ${err.message}`, true);
    }
  });

  dom.readLaterContainer.addEventListener('click', async (e) => {
    const openGroupBtn = e.target.closest('[data-rl-open-group]');
    if (openGroupBtn) {
      const catId = openGroupBtn.dataset.rlOpenGroup;
      const urls = state.readLaterItems
        .filter((i) => (i.categoryId || 'otros') === catId && (state.readLaterFilter !== 'pending' || !i.read))
        .map((i) => i.url);
      const created = await openUrlsInNewWindow(urls);
      showToast(created ? 'Se abrió el tema en una ventana nueva.' : 'No hay enlaces para abrir.');
      return;
    }

    const toggleBtn = e.target.closest('[data-rl-toggle]');
    if (toggleBtn) {
      const id = toggleBtn.dataset.rlToggle;
      const item = state.readLaterItems.find((i) => i.id === id);
      if (item) {
        state.readLaterItems = await setReadLaterStatus(id, !item.read);
        renderAll();
      }
      return;
    }

    const pushChromeBtn = e.target.closest('[data-rl-push-chrome]');
    if (pushChromeBtn) {
      const item = state.readLaterItems.find((i) => i.id === pushChromeBtn.dataset.rlPushChrome);
      if (item) {
        try {
          const res = await addTabsToChromeReadingList([item]);
          showToast(
            res.addedCount > 0
              ? '📖 Enviado a la Lista de lectura nativa de Chrome.'
              : 'Ese enlace ya estaba en la Lista de lectura de Chrome.'
          );
        } catch (err) {
          showToast(err.message, true);
        }
      }
      return;
    }

    const delBtn = e.target.closest('[data-rl-delete]');
    if (delBtn) {
      state.readLaterItems = await deleteReadLaterItem(delBtn.dataset.rlDelete);
      renderAll();
      showToast('Eliminado de Leer más tarde.');
      return;
    }

    const openEl = e.target.closest('[data-rl-open]');
    if (openEl) {
      const id = openEl.dataset.rlOpen;
      const url = openEl.dataset.rlUrl;
      await openUrl(url);
      state.readLaterItems = await setReadLaterStatus(id, true);
      renderAll();
    }
  });

  // --- Interacciones en Duplicados ---
  dom.dedupModeSelect.addEventListener('change', async () => {
    state.preferences = await savePreferences({ dedupMode: dom.dedupModeSelect.value });
    rebuildLiveIndex();
    renderAll();
  });

  dom.btnCloseAllDups.addEventListener('click', async () => {
    const groups = state.liveIndex?.duplicates || [];
    const idsToClose = groups.flatMap((g) => g.removableTabIds);
    if (idsToClose.length === 0) return;
    try {
      const closed = await closeTabs(idsToClose);
      await scanAndRefresh(false);
      showToast(`Se cerraron ${closed} copias duplicadas.`);
    } catch (err) {
      showToast(`Error al cerrar duplicados: ${err.message}`, true);
    }
  });

  dom.duplicatesContainer.addEventListener('click', async (e) => {
    const focusBtn = e.target.closest('[data-focus-tab], [data-tab-click]');
    const closeBtn = e.target.closest('[data-close-tab]');

    if (closeBtn) {
      const tabId = Number(closeBtn.dataset.closeTab);
      await closeTabs([tabId]);
      await scanAndRefresh(false);
      showToast('Copia cerrada.');
      return;
    }

    if (focusBtn) {
      const tabId = Number(focusBtn.dataset.focusTab || focusBtn.dataset.tabClick);
      const winId = Number(focusBtn.dataset.windowId);
      try {
        await focusTab(tabId, winId);
      } catch {
        showToast('La pestaña ya no está disponible. Re-escaneando...', true);
        await scanAndRefresh(false);
      }
    }
  });

  // --- Interacciones en Snapshots ---
  dom.snapshotsContainer.addEventListener('click', async (e) => {
    const viewBtn = e.target.closest('[data-snap-view]');
    if (viewBtn) {
      const snap = state.snapshots.find((s) => s.id === viewBtn.dataset.snapView);
      if (snap) {
        state.activeSnapshot = snap;
        switchView('topics');
        renderAll();
      }
      return;
    }

    const mdBtn = e.target.closest('[data-snap-export-md]');
    if (mdBtn) {
      const snap = state.snapshots.find((s) => s.id === mdBtn.dataset.snapExportMd);
      if (snap) {
        downloadFile(
          exportToMarkdown(snap.index, { title: snap.name }),
          `snapshot-${snap.id}.md`,
          'text/markdown;charset=utf-8'
        );
      }
      return;
    }

    const htmlBtn = e.target.closest('[data-snap-export-html]');
    if (htmlBtn) {
      const snap = state.snapshots.find((s) => s.id === htmlBtn.dataset.snapExportHtml);
      if (snap) {
        downloadFile(
          exportToHtml(snap.index, { title: snap.name }),
          `snapshot-${snap.id}.html`,
          'text/html;charset=utf-8'
        );
      }
      return;
    }

    const renameBtn = e.target.closest('[data-snap-rename]');
    if (renameBtn) {
      const snap = state.snapshots.find((s) => s.id === renameBtn.dataset.snapRename);
      if (!snap) return;
      const nextName = window.prompt('Nuevo nombre del snapshot:', snap.name);
      if (nextName && nextName.trim()) {
        state.snapshots = await renameSnapshot(snap.id, nextName.trim());
        if (state.activeSnapshot?.id === snap.id) {
          state.activeSnapshot = state.snapshots.find((s) => s.id === snap.id) || null;
        }
        renderAll();
      }
      return;
    }

    const delBtn = e.target.closest('[data-snap-delete]');
    if (delBtn) {
      const id = delBtn.dataset.snapDelete;
      state.snapshots = await deleteSnapshot(id);
      if (state.activeSnapshot?.id === id) state.activeSnapshot = null;
      renderAll();
      showToast('Snapshot eliminado.');
    }
  });

  // --- Modal de configuración ---
  dom.btnOpenSettings.addEventListener('click', () => openSettingsModal('rules'));
  dom.btnCloseSettings.addEventListener('click', closeSettingsModal);
  dom.modalSettings.addEventListener('click', (e) => {
    if (e.target === dom.modalSettings) closeSettingsModal();
  });
  dom.modalSnapshot.addEventListener('click', (e) => {
    if (e.target === dom.modalSnapshot) closeSnapshotModal();
  });

  dom.modalTabs.forEach((btn) => {
    btn.addEventListener('click', () => selectSettingsTab(btn.dataset.modalTab));
  });

  dom.formAddRule.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pattern = dom.rulePattern.value.trim();
    const categoryName = dom.ruleCategory.value.trim();
    if (!pattern || !categoryName) return;

    await addCustomRule({
      matchType: dom.ruleMatchType.value,
      pattern,
      categoryName,
      color: dom.ruleColor.value || null,
    });
    state.customRules = await getCustomRules();
    dom.rulePattern.value = '';
    dom.ruleCategory.value = '';
    dom.ruleColor.value = '';
    rebuildLiveIndex();
    renderAll();
    showToast('Regla agregada y aplicada al índice.');
  });

  dom.rulesList.addEventListener('click', async (e) => {
    const toggleBtn = e.target.closest('[data-rule-toggle]');
    if (toggleBtn) {
      state.customRules = await toggleCustomRule(toggleBtn.dataset.ruleToggle);
      rebuildLiveIndex();
      renderAll();
      return;
    }

    const delBtn = e.target.closest('[data-rule-delete]');
    if (delBtn) {
      state.customRules = await deleteCustomRule(delBtn.dataset.ruleDelete);
      rebuildLiveIndex();
      renderAll();
      showToast('Regla eliminada.');
    }
  });

  // Formulario IA
  dom.aiProvider.addEventListener('change', () => {
    const meta = AI_PROVIDERS[dom.aiProvider.value];
    if (meta) dom.aiModel.value = meta.defaultModel;
  });

  dom.btnToggleApikey.addEventListener('click', () => {
    const isPass = dom.aiApikey.type === 'password';
    dom.aiApikey.type = isPass ? 'text' : 'password';
    dom.btnToggleApikey.textContent = isPass ? 'Ocultar' : 'Mostrar';
  });

  async function saveAIFormValues() {
    state.aiConfig = await saveAIConfig({
      provider: dom.aiProvider.value,
      model: dom.aiModel.value.trim(),
      apiKey: dom.aiApikey.value.trim(),
      stripQuery: dom.aiStripQuery.checked,
      includeInternal: dom.aiIncludeInternal.checked,
    });
  }

  dom.formAiConfig.addEventListener('submit', async (e) => {
    e.preventDefault();
    await saveAIFormValues();
    showToast('Configuración de IA guardada localmente.');
  });

  dom.btnSaveAndRunAi.addEventListener('click', async () => {
    await saveAIFormValues();
    closeSettingsModal();
    await runAIRefinement();
  });

  // Mensajes desde Service Worker / Popup
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'TABINDEX_REFRESH') {
      state.activeSnapshot = null;
      scanAndRefresh(false).then(() => {
        if (msg.view === 'bookmarks') {
          switchView('topics');
          openBookmarksModal();
        } else if (msg.view && VALID_VIEWS.includes(msg.view)) {
          switchView(msg.view);
        }
      });
    }
  });
}

// --- Inicialización ---

async function init() {
  dom.taxonomySuggestions.innerHTML = DEFAULT_TAXONOMY.map(
    (c) => `<option value="${escapeHtml(c.name)}"></option>`
  ).join('');

  const [customRules, snapshots, readLaterItems, aiConfig, preferences] = await Promise.all([
    getCustomRules(),
    getSnapshots(),
    getReadLaterItems(),
    getAIConfig(),
    getPreferences(),
  ]);

  state.customRules = customRules;
  state.snapshots = snapshots;
  state.readLaterItems = readLaterItems;
  state.aiConfig = aiConfig;
  state.preferences = preferences;

  applyTheme(preferences.theme);
  bindEvents();

  const initialHash = decodeURIComponent(window.location.hash.replace(/^#/, ''));
  if (VALID_VIEWS.includes(initialHash)) {
    switchView(initialHash);
  }

  await scanAndRefresh(false);

  if (initialHash === 'bookmarks') {
    openBookmarksModal();
  }
}

init();
