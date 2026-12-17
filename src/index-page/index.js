import {
  addCustomRule,
  deleteCustomRule,
  deleteSnapshot,
  getAIConfig,
  getCustomRules,
  getPreferences,
  getSnapshots,
  renameSnapshot,
  saveAIConfig,
  savePreferences,
  saveSnapshot,
  toggleCustomRule,
} from '../chrome/storage-service.js';
import {
  closeTabs,
  ensureHostPermission,
  focusTab,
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
import { escapeHtml } from '../core/url-utils.js';

// --- Estado global de la página ---
const state = {
  view: 'topics', // 'topics' | 'duplicates' | 'snapshots'
  rawWindows: [],
  liveIndex: null,
  activeSnapshot: null, // cuando el usuario inspecciona un snapshot histórico
  customRules: [],
  snapshots: [],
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

// --- Referencias DOM ---
const dom = {
  modeIndicator: document.getElementById('mode-indicator'),
  navButtons: Array.from(document.querySelectorAll('.nav-btn')),
  navCountTabs: document.getElementById('nav-count-tabs'),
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
  mUpdated: document.getElementById('m-updated'),

  viewTopics: document.getElementById('view-topics'),
  viewDuplicates: document.getElementById('view-duplicates'),
  viewSnapshots: document.getElementById('view-snapshots'),
  topicsContainer: document.getElementById('topics-container'),
  duplicatesContainer: document.getElementById('duplicates-container'),
  snapshotsContainer: document.getElementById('snapshots-container'),
  dedupModeSelect: document.getElementById('dedup-mode-select'),
  btnCloseAllDups: document.getElementById('btn-close-all-dups'),
  btnNewSnapshotFromView: document.getElementById('btn-new-snapshot-from-view'),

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
  }, 3800);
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

// --- Construcción y escaneo ---

function rebuildLiveIndex() {
  state.liveIndex = buildTabIndex(state.rawWindows, {
    customRules: state.customRules,
    aiOverrides: state.aiOverrides,
    dedupMode: state.preferences.dedupMode,
    ignoreHash: state.preferences.ignoreHash,
    sortCategoriesBy: state.preferences.sortCategoriesBy,
  });
}

async function scanAndRefresh(showFeedback = false) {
  dom.btnRescan.disabled = true;
  try {
    state.rawWindows = await scanAllWindows();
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
  dom.mUpdated.textContent = `Actualizado: ${formatDate(activeIndex.generatedAt)}`;

  dom.sidebarMeta.textContent = `${summary.totalTabs} pestañas · ${summary.totalWindows} ventanas`;

  // TOC en barra lateral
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

  // Actualizar texto del botón colapsar/expandir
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
          if (tab.isDuplicate) badges.push('<span class="chip chip-dup" title="URL duplicada">Duplicada</span>');
          if (tab.windowIncognito) badges.push('<span class="chip">Incógnito</span>');
          badges.push(`<span class="chip" title="Ventana ${tab.windowNumber}">V${tab.windowNumber}</span>`);

          const rowActions = isSnapshotMode
            ? `<button class="icon-mini-btn" data-open-url="${escapeHtml(tab.url)}" type="button" title="Abrir en pestaña nueva">↗</button>`
            : `<button class="icon-mini-btn" data-quick-rule-domain="${escapeHtml(tab.cleanHostname)}" data-quick-rule-cat="${escapeHtml(cat.name)}" type="button" title="Crear regla para este dominio">🏷️</button>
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

      const snapshotOpenBtn = isSnapshotMode
        ? `<button class="btn btn-secondary btn-sm" data-restore-category="${escapeHtml(cat.id)}" type="button">Abrir tema</button>`
        : '';

      return `<article class="cat-card${isCollapsed ? ' collapsed' : ''}" id="cat-card-${escapeHtml(cat.id)}">
        <header class="cat-header" data-toggle-cat="${escapeHtml(cat.id)}" style="border-left: 4px solid ${escapeHtml(cat.accentHex)}">
          <div class="cat-title-wrap">
            <span class="cat-chevron">▾</span>
            <h2><span>${escapeHtml(cat.icon)}</span> ${escapeHtml(cat.name)}</h2>
          </div>
          <div class="cat-header-right">
            <span class="cat-meta-text">${cat.uniqueDomains} ${cat.uniqueDomains === 1 ? 'dominio' : 'dominios'}</span>
            ${snapshotOpenBtn}
            <span class="pill">${cat.tabCount}</span>
          </div>
        </header>
        <ul class="tab-list">${rowsHtml}</ul>
      </article>`;
    })
    .join('');

  attachFaviconFallbacks(dom.topicsContainer);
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
  state.view = viewName;
  dom.navButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });
  dom.viewTopics.classList.toggle('hidden', viewName !== 'topics');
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
  renderDuplicatesView();
  renderSnapshotsView();
  renderRulesList();
}

// --- Modales ---

function openSettingsModal(tab = 'rules', prefill = null) {
  dom.modalSettings.classList.remove('hidden');
  selectSettingsTab(tab);

  if (prefill) {
    dom.ruleMatchType.value = prefill.matchType || 'domain';
    dom.rulePattern.value = prefill.pattern || '';
    dom.ruleCategory.value = prefill.categoryName || '';
    dom.ruleCategory.focus();
  }

  // Cargar valores actuales de IA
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

  // Re-escanear e IA
  dom.btnRescan.addEventListener('click', () => {
    state.activeSnapshot = null;
    scanAndRefresh(true);
  });

  dom.btnAiRefine.addEventListener('click', runAIRefinement);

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

  // Exportar (usa índice activo: en vivo o snapshot)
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

  // Interacciones dentro de la lista de temas
  dom.topicsContainer.addEventListener('click', async (e) => {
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

  // Interacciones en Duplicados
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

  // Interacciones en Snapshots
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

  // Modal de configuración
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

  // Mensajes desde Service Worker (por ejemplo re-enfocar y refrescar)
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'TABINDEX_REFRESH') {
      if (msg.view && ['topics', 'duplicates', 'snapshots'].includes(msg.view)) {
        switchView(msg.view);
      }
      state.activeSnapshot = null;
      scanAndRefresh(false);
    }
  });
}

// --- Inicialización ---

async function init() {
  // Poblar sugerencias de categorías para reglas personalizadas
  dom.taxonomySuggestions.innerHTML = DEFAULT_TAXONOMY.map(
    (c) => `<option value="${escapeHtml(c.name)}"></option>`
  ).join('');

  const [customRules, snapshots, aiConfig, preferences] = await Promise.all([
    getCustomRules(),
    getSnapshots(),
    getAIConfig(),
    getPreferences(),
  ]);

  state.customRules = customRules;
  state.snapshots = snapshots;
  state.aiConfig = aiConfig;
  state.preferences = preferences;

  applyTheme(preferences.theme);
  bindEvents();

  // Respetar hash inicial (#duplicates, #snapshots)
  const initialHash = decodeURIComponent(window.location.hash.replace(/^#/, ''));
  if (['topics', 'duplicates', 'snapshots'].includes(initialHash)) {
    switchView(initialHash);
  }

  await scanAndRefresh(false);
}

init();
