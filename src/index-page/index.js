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
  deleteCustomTopic,
  deleteReadLaterItem,
  deleteSavedGroup,
  deleteSnapshot,
  deleteWindowLayout,
  getAIConfig,
  getCustomRules,
  getCustomTopics,
  getManualTabAssignments,
  getPreferences,
  getReadLaterItems,
  getSavedGroups,
  getSnapshots,
  getWindowLayouts,
  importSavedGroups,
  removeManualTabAssignment,
  removeManualTabAssignments,
  removeTabFromSavedGroup,
  renameSavedGroup,
  renameSnapshot,
  saveAIConfig,
  saveArchivedGroup,
  savePreferences,
  saveSnapshot,
  saveWindowLayout,
  setManualTabAssignment,
  setReadLaterStatus,
  toggleCustomRule,
  upsertCustomTopic,
} from '../chrome/storage-service.js';
import {
  applyReanalysisInChrome,
  applyWindowPlan,
  closeTabs,
  closeTabsSafely,
  discardTabs,
  ensureHostPermission,
  focusTab,
  getChromeTabGroups,
  getSystemMemoryInfo,
  groupTabsByCategory,
  openUrl,
  openUrlsInNewWindow,
  restoreSavedGroup,
  scanAllWindows,
  ungroupAllTabs,
  updateChromeTabGroups,
} from '../chrome/tabs-service.js';
import { AI_PROVIDERS, classifyTabsWithAI, reanalyzeTabsWithAI } from '../core/ai-classifier.js';
import { DEFAULT_TAXONOMY, VALID_TAB_GROUP_COLORS, mergeTaxonomy } from '../core/default-taxonomy.js';
import { exportToHtml, exportToJson, exportToMarkdown } from '../core/exporters.js';
import {
  buildReanalysisProposal,
  extractTabsFromSelectedCategories,
} from '../core/group-reanalyzer.js';
import { buildTabIndex, filterIndex } from '../core/index-builder.js';
import { buildMemoryReport, formatBytes } from '../core/memory-estimator.js';
import {
  exportSavedGroupsJson,
  filterSavedGroups,
  parseSavedGroupsImport,
} from '../core/saved-groups.js';
import { escapeHtml, normalizeText } from '../core/url-utils.js';
import {
  buildBalancedAssignments,
  buildWindowPlan,
  clampWindowCount,
  summarizeWindowPlan,
} from '../core/window-planner.js';

// --- Estado global de la página ---
const state = {
  view: 'topics', // 'topics' | 'memory' | 'readlater' | 'duplicates' | 'snapshots'
  rawWindows: [],
  chromeTabGroups: [],
  liveIndex: null,
  memoryReport: null,
  systemMemory: null,
  activeSnapshot: null,
  customRules: [],
  customTopics: [],
  manualTabAssignments: {},
  snapshots: [],
  savedGroups: [],
  collapsedSavedGroups: new Set(),
  archivingCategory: null,
  selectedCategoryIds: new Set(),
  reanalyze: {
    aiOverrides: null,
    aiMeta: null,
    groupEdits: {},
  },
  readLaterItems: [],
  readLaterFilter: 'pending', // 'pending' | 'read' | 'all'
  memorySortBy: 'impact', // 'impact' | 'memory' | 'idle'
  memoryHideDiscarded: false,
  bookmarkScopeCategoryIds: null, // null = todo el índice activo, o [catId]
  tabGroupsScopeCategoryIds: null, // null = todos los temas, o [catId]
  movingTab: null,
  draggingTab: null,
  windowLayouts: [],
  reorg: {
    mode: 'custom-count',
    windowCount: 3,
    windowNames: [],
    assignments: {},
    selectedCategoryIds: new Set(),
    activeLayoutId: '',
    draggingCatId: null,
  },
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

const VALID_VIEWS = ['topics', 'memory', 'readlater', 'savedgroups', 'duplicates', 'snapshots'];

// --- Referencias DOM ---
const dom = {
  modeIndicator: document.getElementById('mode-indicator'),
  navButtons: Array.from(document.querySelectorAll('.nav-btn')),
  navCountTabs: document.getElementById('nav-count-tabs'),
  navCountRam: document.getElementById('nav-count-ram'),
  navCountReadLater: document.getElementById('nav-count-readlater'),
  navCountSavedGroups: document.getElementById('nav-count-savedgroups'),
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
  btnOpenReorganize: document.getElementById('btn-open-reorganize'),
  dropdownGroup: document.getElementById('dropdown-group'),
  btnGroupMenu: document.getElementById('btn-group-menu'),
  actionGroupTabs: document.getElementById('action-group-tabs'),
  actionReanalyzeGroups: document.getElementById('action-reanalyze-groups'),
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
  viewSavedGroups: document.getElementById('view-savedgroups'),
  viewDuplicates: document.getElementById('view-duplicates'),
  viewSnapshots: document.getElementById('view-snapshots'),
  topicsContainer: document.getElementById('topics-container'),
  selectionBar: document.getElementById('selection-bar'),
  selectionBarInfo: document.getElementById('selection-bar-info'),
  btnReanalyzeSelected: document.getElementById('btn-reanalyze-selected'),
  btnSelectChromeGroups: document.getElementById('btn-select-chrome-groups'),
  btnClearSelection: document.getElementById('btn-clear-selection'),
  savedGroupsContainer: document.getElementById('savedgroups-container'),
  btnExportSavedGroups: document.getElementById('btn-export-savedgroups'),
  btnImportSavedGroups: document.getElementById('btn-import-savedgroups'),
  inputImportSavedGroups: document.getElementById('input-import-savedgroups'),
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

  // Modal Re-analizar grupos
  modalReanalyze: document.getElementById('modal-reanalyze'),
  btnCloseReanalyzeModal: document.getElementById('btn-close-reanalyze-modal'),
  btnCancelReanalyze: document.getElementById('btn-cancel-reanalyze'),
  formReanalyze: document.getElementById('form-reanalyze'),
  reanalyzeSelectedChips: document.getElementById('reanalyze-selected-chips'),
  btnReanalyzeLocal: document.getElementById('btn-reanalyze-local'),
  btnReanalyzeAi: document.getElementById('btn-reanalyze-ai'),
  reanalyzeSummaryBox: document.getElementById('reanalyze-summary-box'),
  reanalyzeProposalList: document.getElementById('reanalyze-proposal-list'),
  reanalyzeApplyModeRadios: Array.from(document.querySelectorAll('input[name="reanalyze-apply-mode"]')),
  reanalyzeChromeOpts: document.getElementById('reanalyze-chrome-opts'),
  reanalyzeConsolidate: document.getElementById('reanalyze-consolidate'),
  reanalyzeCollapse: document.getElementById('reanalyze-collapse'),
  btnSubmitReanalyze: document.getElementById('btn-submit-reanalyze'),

  // Modal Archivar grupo
  modalArchiveGroup: document.getElementById('modal-archive-group'),
  btnCloseArchiveModal: document.getElementById('btn-close-archive-modal'),
  btnCancelArchive: document.getElementById('btn-cancel-archive'),
  formArchiveGroup: document.getElementById('form-archive-group'),
  archiveGroupSummary: document.getElementById('archive-group-summary'),
  archiveGroupName: document.getElementById('archive-group-name'),
  archiveGroupColor: document.getElementById('archive-group-color'),
  archiveCloseTabs: document.getElementById('archive-close-tabs'),
  archiveKeepPinnedWrap: document.getElementById('archive-keep-pinned-wrap'),
  archiveKeepPinned: document.getElementById('archive-keep-pinned'),
  btnSubmitArchive: document.getElementById('btn-submit-archive'),

  // Modal Reorganizar Ventanas
  modalReorganize: document.getElementById('modal-reorganize'),
  btnCloseReorgModal: document.getElementById('btn-close-reorg-modal'),
  btnCancelReorg: document.getElementById('btn-cancel-reorg'),
  formReorganize: document.getElementById('form-reorganize'),
  reorgTemplateSelect: document.getElementById('reorg-template-select'),
  btnSaveReorgTemplate: document.getElementById('btn-save-reorg-template'),
  btnDeleteReorgTemplate: document.getElementById('btn-delete-reorg-template'),
  reorgModeRadios: Array.from(document.querySelectorAll('input[name="reorg-mode"]')),
  reorgCustomPanel: document.getElementById('reorg-custom-panel'),
  reorgWindowCount: document.getElementById('reorg-window-count'),
  btnReorgAutobalance: document.getElementById('btn-reorg-autobalance'),
  reorgWindowsGrid: document.getElementById('reorg-windows-grid'),
  reorgSkippedZone: document.getElementById('reorg-skipped-zone'),
  reorgSkippedCount: document.getElementById('reorg-skipped-count'),
  reorgSkippedList: document.getElementById('reorg-skipped-list'),
  reorgChecklistPanel: document.getElementById('reorg-checklist-panel'),
  reorgChecklistHint: document.getElementById('reorg-checklist-hint'),
  btnReorgSelectAll: document.getElementById('btn-reorg-select-all'),
  btnReorgSelectNone: document.getElementById('btn-reorg-select-none'),
  reorgChecklistList: document.getElementById('reorg-checklist-list'),
  reorgCreateGroups: document.getElementById('reorg-create-groups'),
  reorgCollapseWrap: document.getElementById('reorg-collapse-wrap'),
  reorgCollapseGroups: document.getElementById('reorg-collapse-groups'),
  reorgSkipPinned: document.getElementById('reorg-skip-pinned'),
  reorgPreviewSummary: document.getElementById('reorg-preview-summary'),
  btnSubmitReorg: document.getElementById('btn-submit-reorg'),

  // Modal Tab Groups
  modalTabGroups: document.getElementById('modal-tabgroups'),
  btnCloseTabGroupsModal: document.getElementById('btn-close-tabgroups-modal'),
  btnCancelTabGroups: document.getElementById('btn-cancel-tabgroups'),
  formCreateTabGroups: document.getElementById('form-create-tabgroups'),
  tabGroupsScopeSummary: document.getElementById('tabgroups-scope-summary'),
  tgScopeModeRadios: Array.from(document.querySelectorAll('input[name="tg-scope-mode"]')),
  tgPreserveExisting: document.getElementById('tg-preserve-existing'),
  tgCollapseGroups: document.getElementById('tg-collapse-groups'),
  btnSubmitTabGroups: document.getElementById('btn-submit-tabgroups'),

  // Modal Mover pestaña
  modalMoveTab: document.getElementById('modal-move-tab'),
  btnCloseMoveTab: document.getElementById('btn-close-move-tab'),
  btnCancelMoveTab: document.getElementById('btn-cancel-move-tab'),
  formMoveTab: document.getElementById('form-move-tab'),
  moveTabPreview: document.getElementById('move-tab-preview'),
  moveTabCategory: document.getElementById('move-tab-category'),
  moveTabApplyDomain: document.getElementById('move-tab-apply-domain'),
  moveTabDomainLabel: document.getElementById('move-tab-domain-label'),
  btnResetMoveTab: document.getElementById('btn-reset-move-tab'),

  // Modal settings
  modalSettings: document.getElementById('modal-settings'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  modalTabs: Array.from(document.querySelectorAll('.modal-tab')),
  modalTabTopics: document.getElementById('modal-tab-topics'),
  modalTabRules: document.getElementById('modal-tab-rules'),
  modalTabAi: document.getElementById('modal-tab-ai'),

  prefRespectChromeGroups: document.getElementById('pref-respect-chrome-groups'),
  formEditTopic: document.getElementById('form-edit-topic'),
  topicEditId: document.getElementById('topic-edit-id'),
  topicChromeGroupIds: document.getElementById('topic-chrome-group-ids'),
  topicFormBanner: document.getElementById('topic-form-banner'),
  topicName: document.getElementById('topic-name'),
  topicIcon: document.getElementById('topic-icon'),
  topicColor: document.getElementById('topic-color'),
  topicMatchersWrap: document.getElementById('topic-matchers-wrap'),
  topicDomains: document.getElementById('topic-domains'),
  topicKeywords: document.getElementById('topic-keywords'),
  btnCancelTopicEdit: document.getElementById('btn-cancel-topic-edit'),
  btnSaveTopic: document.getElementById('btn-save-topic'),
  topicsEditorList: document.getElementById('topics-editor-list'),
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

function showToast(message, isError = false, options = {}) {
  const el = document.createElement('div');
  el.className = `toast${isError ? ' toast-error' : ''}`;

  const textSpan = document.createElement('span');
  textSpan.textContent = message;
  el.appendChild(textSpan);

  if (typeof options.onUndo === 'function') {
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'toast-undo-btn';
    undoBtn.textContent = options.undoLabel || 'Deshacer';
    undoBtn.addEventListener('click', () => {
      el.remove();
      options.onUndo();
    });
    el.appendChild(undoBtn);
  }

  dom.toastContainer.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, options.onUndo ? 6000 : 4200);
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

function getEffectiveTaxonomy() {
  return mergeTaxonomy(DEFAULT_TAXONOMY, state.customTopics);
}

function refreshTaxonomySuggestions() {
  const names = new Set(getEffectiveTaxonomy().map((c) => c.name));
  for (const g of state.chromeTabGroups || []) {
    if (g.title && g.title.trim()) names.add(g.title.trim());
  }
  dom.taxonomySuggestions.innerHTML = Array.from(names)
    .map((name) => `<option value="${escapeHtml(name)}"></option>`)
    .join('');
}

// --- Construcción y escaneo ---

function rebuildLiveIndex() {
  state.liveIndex = buildTabIndex(state.rawWindows, {
    customRules: state.customRules,
    customTopics: state.customTopics,
    chromeTabGroups: state.chromeTabGroups,
    respectChromeTabGroups: state.preferences.respectChromeTabGroups !== false,
    manualTabAssignments: state.manualTabAssignments,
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
    const [windows, chromeGroups, sysMem] = await Promise.all([
      scanAllWindows(),
      getChromeTabGroups(),
      getSystemMemoryInfo(),
    ]);
    state.rawWindows = windows;
    state.chromeTabGroups = chromeGroups;
    state.systemMemory = sysMem;
    refreshTaxonomySuggestions();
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
  dom.navCountSavedGroups.textContent = String(state.savedGroups.length);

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
      .map((cat) => {
        const tabsWord = cat.tabCount === 1 ? 'pestaña' : 'pestañas';
        const domainsWord = cat.uniqueDomains === 1 ? 'dominio' : 'dominios';
        const tooltip = `${cat.tabCount} ${tabsWord} en ${cat.uniqueDomains} ${domainsWord}`;
        return `<li>
          <button class="toc-item-btn" data-cat-jump="${escapeHtml(cat.id)}" data-drop-cat-id="${escapeHtml(cat.id)}" type="button" title="${escapeHtml(tooltip)}">
            <span class="toc-dot" style="background:${escapeHtml(cat.accentHex)}"></span>
            <span class="toc-label">${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</span>
            <span class="toc-count">${cat.tabCount}</span>
          </button>
        </li>`;
      })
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

function renderSelectionBar() {
  if (state.activeSnapshot || !state.liveIndex) {
    dom.selectionBar.classList.add('hidden');
    return;
  }

  // Limpiar IDs que ya no existan tras re-escanear
  const liveIds = new Set(state.liveIndex.categories.map((c) => c.id));
  for (const id of Array.from(state.selectedCategoryIds)) {
    if (!liveIds.has(id)) state.selectedCategoryIds.delete(id);
  }

  const selectedCats = state.liveIndex.categories.filter((c) => state.selectedCategoryIds.has(c.id));
  if (selectedCats.length === 0) {
    dom.selectionBar.classList.add('hidden');
    return;
  }

  const totalTabs = selectedCats.reduce((acc, c) => acc + c.tabs.length, 0);
  dom.selectionBar.classList.remove('hidden');
  dom.selectionBarInfo.textContent = `☑ ${selectedCats.length} ${
    selectedCats.length === 1 ? 'grupo seleccionado' : 'grupos seleccionados'
  } (${totalTabs} ${totalTabs === 1 ? 'pestaña' : 'pestañas'})`;
}

function renderTopicsView(filtered) {
  const isSnapshotMode = Boolean(state.activeSnapshot);
  renderSelectionBar();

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
               <button class="icon-mini-btn" data-move-tab="${tab.id}" type="button" title="Mover pestaña a otro tema">↪️</button>
               <button class="icon-mini-btn" data-quick-rule-domain="${escapeHtml(tab.cleanHostname)}" data-quick-rule-cat="${escapeHtml(cat.name)}" type="button" title="Crear regla para este dominio">🏷️</button>
               <button class="icon-mini-btn danger" data-close-tab="${tab.id}" type="button" title="Cerrar pestaña en Chrome">✕</button>`;

          const dragAttrs = isSnapshotMode
            ? ''
            : `draggable="true" data-drag-tab-id="${tab.id}" data-drag-from-cat="${escapeHtml(cat.id)}"`;
          const dragHandleHtml = isSnapshotMode
            ? ''
            : '<span class="drag-handle" title="Arrastra esta pestaña hacia otro tema o hacia la barra lateral">⋮⋮</span>';

          return `<li class="tab-row" ${dragAttrs}>
            ${dragHandleHtml}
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

      const chromeGroupBadge = cat.isChromeGroup
        ? '<span class="chip chip-group" title="Grupo manual existente en Chrome (no se reclasifica automáticamente)">Grupo Chrome</span>'
        : '';

      const hibernatableCount = cat.tabs.filter((t) => !t.active && !t.discarded && !t.pinned).length;
      const allSleepingBadge =
        !isSnapshotMode && cat.tabs.length > 0 && hibernatableCount === 0 && cat.tabs.some((t) => t.discarded)
          ? '<span class="chip chip-ok" title="Las pestañas de este grupo ya están hibernadas">💤 Hibernado</span>'
          : '';

      const headerActions = isSnapshotMode
        ? `<button class="btn btn-secondary btn-sm" data-restore-category="${escapeHtml(cat.id)}" type="button">Abrir tema</button>`
        : `<button class="btn btn-secondary btn-sm" data-discard-category="${escapeHtml(cat.id)}" type="button" ${
            hibernatableCount === 0 ? 'disabled' : ''
          } title="${
            hibernatableCount > 0
              ? `Hibernar todo este grupo (${hibernatableCount} pestañas) sin cerrarlas`
              : 'Todas las pestañas en segundo plano de este grupo ya están hibernadas'
          }">💤</button>
           <button class="btn btn-secondary btn-sm" data-archive-category="${escapeHtml(cat.id)}" type="button" title="Guardar este grupo para cerrarlo y poder restaurarlo después">📦</button>
           <button class="btn btn-secondary btn-sm" data-edit-category="${escapeHtml(cat.id)}" type="button" title="${
            cat.isChromeGroup ? 'Renombrar o cambiar color de este grupo en Chrome' : 'Editar tema (nombre, icono, color, dominios)'
          }">✏️</button>
           ${
             cat.isChromeGroup
               ? ''
               : `<button class="btn btn-secondary btn-sm" data-group-category="${escapeHtml(cat.id)}" type="button" title="Crear Chrome Tab Group para este tema">🗂️</button>`
           }
           <button class="btn btn-secondary btn-sm" data-bookmark-category="${escapeHtml(cat.id)}" type="button" title="Guardar este tema en Favoritos">⭐</button>
           <button class="btn btn-secondary btn-sm" data-readlater-category="${escapeHtml(cat.id)}" type="button" title="Enviar este tema a Leer más tarde y cerrar">📥</button>`;

      const tabsLabel = `${cat.tabCount} ${cat.tabCount === 1 ? 'pestaña' : 'pestañas'}`;
      const domainsLabel = `${cat.uniqueDomains} ${cat.uniqueDomains === 1 ? 'dominio' : 'dominios'}`;
      const isSelected = !isSnapshotMode && state.selectedCategoryIds.has(cat.id);
      const selectCheckboxHtml = isSnapshotMode
        ? ''
        : `<input class="cat-select-cb" type="checkbox" data-select-cat="${escapeHtml(cat.id)}" ${
            isSelected ? 'checked' : ''
          } title="Tildar este grupo para re-analizar sus pestañas" aria-label="Seleccionar ${escapeHtml(cat.name)}" />`;

      return `<article class="cat-card${isCollapsed ? ' collapsed' : ''}${
        isSelected ? ' is-selected' : ''
      }" id="cat-card-${escapeHtml(cat.id)}" data-drop-cat-id="${escapeHtml(cat.id)}">
        <header class="cat-header" data-toggle-cat="${escapeHtml(cat.id)}" style="border-left: 4px solid ${escapeHtml(cat.accentHex)}">
          <div class="cat-title-wrap">
            ${selectCheckboxHtml}
            <span class="cat-chevron">▾</span>
            <h2><span>${escapeHtml(cat.icon)}</span> ${escapeHtml(cat.name)}</h2>
            ${chromeGroupBadge}
            ${allSleepingBadge}
            <span class="pill pill-tabs" title="${escapeHtml(`${tabsLabel} en ${domainsLabel}`)}">${escapeHtml(tabsLabel)}</span>
            <span class="cat-meta-text cat-domains-sub" title="Sitios/dominios distintos en este tema">(${escapeHtml(domainsLabel)})</span>
          </div>
          <div class="cat-header-right">
            ${headerActions}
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

function renderSavedGroupsView() {
  const all = state.savedGroups || [];
  dom.btnExportSavedGroups.disabled = all.length === 0;

  const filtered = filterSavedGroups(all, state.filters.query);

  if (filtered.length === 0) {
    dom.savedGroupsContainer.innerHTML = `
      <div class="empty-state">
        <h3>${all.length === 0 ? 'Aún no tienes grupos guardados' : 'Sin coincidencias en grupos guardados'}</h3>
        <p>Pulsa el botón <strong>📦</strong> en cualquier grupo o tema del índice para guardarlo, cerrar sus pestañas (0 MB RAM) y restaurarlo cuando lo necesites.</p>
      </div>
    `;
    return;
  }

  dom.savedGroupsContainer.innerHTML = filtered
    .map((grp) => {
      const isCollapsed = state.collapsedSavedGroups.has(grp.id);
      const count = (grp.tabs || []).length;
      const countLabel = `${count} ${count === 1 ? 'pestaña' : 'pestañas'}`;

      const rowsHtml = (grp.tabs || [])
        .map((tab, idx) => {
          const favHtml =
            tab.favIconUrl && /^https?:|^data:image\//i.test(tab.favIconUrl)
              ? `<img class="tab-favicon" src="${escapeHtml(tab.favIconUrl)}" alt="" loading="lazy" />`
              : `<span class="tab-favicon-fallback">🌐</span>`;

          return `<li class="tab-row">
            ${favHtml}
            <div class="tab-main" data-sg-open-url="${escapeHtml(tab.url)}">
              <div class="tab-title">${escapeHtml(tab.title)}</div>
              <div class="tab-url">${escapeHtml(tab.url)}</div>
            </div>
            <div class="tab-badges">
              ${tab.cleanHostname ? `<span class="chip">${escapeHtml(tab.cleanHostname)}</span>` : ''}
            </div>
            <div class="tab-row-actions">
              <button class="icon-mini-btn" data-sg-open-url="${escapeHtml(tab.url)}" type="button" title="Abrir solo esta pestaña">↗</button>
              <button class="icon-mini-btn danger" data-sg-remove-tab="${escapeHtml(grp.id)}" data-sg-tab-idx="${idx}" type="button" title="Quitar enlace de este grupo guardado">✕</button>
            </div>
          </li>`;
        })
        .join('');

      return `<article class="cat-card${isCollapsed ? ' collapsed' : ''}">
        <header class="cat-header" data-sg-toggle="${escapeHtml(grp.id)}" style="border-left: 4px solid ${escapeHtml(grp.accentHex || '#3b82f6')}">
          <div class="cat-title-wrap">
            <span class="cat-chevron">▾</span>
            <h2><span>${escapeHtml(grp.icon || '📦')}</span> ${escapeHtml(grp.name)}</h2>
            <span class="pill pill-tabs">${escapeHtml(countLabel)}</span>
            <span class="cat-meta-text cat-domains-sub">${escapeHtml(formatDate(grp.savedAt))}</span>
          </div>
          <div class="cat-header-right">
            <button class="btn btn-primary btn-sm" data-sg-restore-here="${escapeHtml(grp.id)}" type="button" title="Reabrir todas las pestañas como Chrome Tab Group en esta ventana">🔄 Restaurar grupo</button>
            <button class="btn btn-secondary btn-sm" data-sg-restore-window="${escapeHtml(grp.id)}" type="button" title="Reabrir como Chrome Tab Group en una ventana nueva">🪟 Ventana nueva</button>
            <button class="btn btn-secondary btn-sm" data-sg-rename="${escapeHtml(grp.id)}" type="button" title="Renombrar grupo guardado">✏️</button>
            <button class="btn btn-secondary btn-sm" data-sg-delete="${escapeHtml(grp.id)}" type="button" title="Eliminar grupo guardado">🗑️</button>
          </div>
        </header>
        <ul class="tab-list">${rowsHtml}</ul>
      </article>`;
    })
    .join('');

  attachFaviconFallbacks(dom.savedGroupsContainer);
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
  dom.viewSavedGroups.classList.toggle('hidden', viewName !== 'savedgroups');
  dom.viewDuplicates.classList.toggle('hidden', viewName !== 'duplicates');
  dom.viewSnapshots.classList.toggle('hidden', viewName !== 'snapshots');
}

function renderTopicsEditorList() {
  const effective = getEffectiveTaxonomy();
  dom.prefRespectChromeGroups.checked = state.preferences.respectChromeTabGroups !== false;

  dom.topicsEditorList.innerHTML = effective
    .map((topic) => {
      const badge = topic.isCustom
        ? '<span class="chip chip-group">Personalizado</span>'
        : topic.isEditedDefault
        ? '<span class="chip">Editado</span>'
        : '';
      const resetOrDelete = topic.isCustom
        ? `<button class="btn btn-secondary btn-sm" data-topic-delete="${escapeHtml(topic.id)}" type="button">Eliminar</button>`
        : topic.isEditedDefault
        ? `<button class="btn btn-secondary btn-sm" data-topic-delete="${escapeHtml(topic.id)}" type="button">Restaurar</button>`
        : '';

      return `<li class="rule-item">
        <div>
          <span class="topic-dot-inline" style="background:${escapeHtml(topic.accentHex)}"></span>
          <strong>${escapeHtml(topic.icon)} ${escapeHtml(topic.name)}</strong>
          ${badge}
          <span class="cat-meta-text"> · ${(topic.domains || []).length} dominios</span>
        </div>
        <div class="tab-row-actions">
          <button class="btn btn-secondary btn-sm" data-topic-edit="${escapeHtml(topic.id)}" type="button">Editar</button>
          ${resetOrDelete}
        </div>
      </li>`;
    })
    .join('');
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
  renderSavedGroupsView();
  renderDuplicatesView();
  renderSnapshotsView();
  renderTopicsEditorList();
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

// --- Modal Re-analizar grupos seleccionados ---

function getCurrentReanalysisProposal() {
  return buildReanalysisProposal(state.liveIndex, state.selectedCategoryIds, {
    customRules: state.customRules,
    customTopics: state.customTopics,
    aiOverrides: state.reanalyze.aiOverrides,
    groupEdits: state.reanalyze.groupEdits,
  });
}

function renderReanalyzeModal() {
  const proposal = getCurrentReanalysisProposal();
  const s = proposal.summary;

  dom.reanalyzeSelectedChips.innerHTML = proposal.selectedCategories
    .map(
      (cat) => `<span class="chip chip-group">${escapeHtml(cat.icon)} ${escapeHtml(cat.name)} (${cat.tabCount})</span>`
    )
    .join('');

  const modeNote = state.reanalyze.aiMeta
    ? ` · <strong>Motor: IA (${escapeHtml(state.reanalyze.aiMeta.model)})</strong>`
    : ' · <strong>Motor: Local</strong>';
  const renameBadge = proposal.isPureRename ? ' · 💡 Renombre limpio de grupo' : '';

  dom.reanalyzeSummaryBox.innerHTML = `
    <strong>${s.totalTabs}</strong> pestañas analizadas en <strong>${s.selectedGroupsCount}</strong> ${
    s.selectedGroupsCount === 1 ? 'grupo' : 'grupos'
  }: <strong>${s.movedTabsCount}</strong> cambian de grupo · <strong>${s.stayedTabsCount}</strong> se mantienen · <strong>${
    s.resultingGroupsCount
  }</strong> grupos resultantes${modeNote}${renameBadge}.
  `;

  const applyMode =
    dom.reanalyzeApplyModeRadios.find((r) => r.checked)?.value || 'chrome';
  dom.reanalyzeChromeOpts.classList.toggle('hidden', applyMode !== 'chrome');

  const colorOptionsHtml = (selectedColor) => {
    const labels = {
      blue: 'Azul',
      purple: 'Violeta',
      cyan: 'Cian',
      green: 'Verde',
      yellow: 'Amarillo',
      orange: 'Naranja',
      red: 'Rojo',
      pink: 'Rosa',
      grey: 'Gris',
    };
    return VALID_TAB_GROUP_COLORS.map(
      (c) => `<option value="${c}"${selectedColor === c ? ' selected' : ''}>${labels[c] || c}</option>`
    ).join('');
  };

  dom.reanalyzeProposalList.innerHTML = proposal.proposedGroups
    .map((grp) => {
      const tabsHtml = grp.tabs
        .map((tab) => {
          const diffChip = tab.changed
            ? `<span class="chip chip-dup" title="Cambia de grupo">${escapeHtml(tab.fromCategoryName)} → ${escapeHtml(
                grp.name
              )}</span>`
            : '<span class="chip chip-ok">Se mantiene</span>';
          return `<li class="reanalyze-tab-row">
            <span class="reanalyze-tab-title" title="${escapeHtml(tab.url)}">${escapeHtml(tab.title)}</span>
            ${diffChip}
          </li>`;
        })
        .join('');

      return `<div class="reanalyze-group-card" style="border-left: 4px solid ${escapeHtml(grp.accentHex)}">
        <div class="reanalyze-group-header">
          <span>${escapeHtml(grp.icon)}</span>
          <input
            type="text"
            data-reanalyze-group-name="${escapeHtml(grp.id)}"
            value="${escapeHtml(grp.name)}"
            aria-label="Nombre del grupo propuesto"
          />
          <select data-reanalyze-group-color="${escapeHtml(grp.id)}" aria-label="Color del grupo">
            ${colorOptionsHtml(grp.tabGroupColor)}
          </select>
          <span class="pill pill-tabs">${grp.tabs.length} ${grp.tabs.length === 1 ? 'pestaña' : 'pestañas'}</span>
        </div>
        <ul class="reanalyze-tab-list">${tabsHtml}</ul>
      </div>`;
    })
    .join('');

  dom.btnSubmitReanalyze.disabled = s.totalTabs === 0;
}

function openReanalyzeModal() {
  if (!state.liveIndex) return;
  if (state.selectedCategoryIds.size === 0) {
    // Si el usuario abrió desde el menú sin tildar ninguno, tildar automáticamente los Chrome Tab Groups si hay
    const chromeCats = state.liveIndex.categories.filter((c) => c.isChromeGroup);
    if (chromeCats.length > 0) {
      chromeCats.forEach((c) => state.selectedCategoryIds.add(c.id));
      renderAll();
    } else {
      showToast('Tilda primero uno o más grupos usando las casillas ☑ de las tarjetas.');
      return;
    }
  }

  state.reanalyze.aiOverrides = null;
  state.reanalyze.aiMeta = null;
  state.reanalyze.groupEdits = {};
  renderReanalyzeModal();
  dom.modalReanalyze.classList.remove('hidden');
}

function closeReanalyzeModal() {
  dom.modalReanalyze.classList.add('hidden');
}

async function runSelectedReanalysisWithAI() {
  if (!state.aiConfig?.apiKey?.trim()) {
    closeReanalyzeModal();
    openSettingsModal('ai');
    showToast('Configura tu API key de Gemini u OpenAI para re-analizar con IA.');
    return;
  }

  const providerMeta = AI_PROVIDERS[state.aiConfig.provider] || AI_PROVIDERS.gemini;
  const granted = await ensureHostPermission(providerMeta.originPermission);
  if (!granted) {
    showToast(`Permiso de red denegado para ${providerMeta.name}.`, true);
    return;
  }

  const { tabs } = extractTabsFromSelectedCategories(state.liveIndex, state.selectedCategoryIds);
  const existingGroupNames = (state.liveIndex?.categories || [])
    .filter((c) => !state.selectedCategoryIds.has(c.id))
    .map((c) => c.name);

  dom.btnReanalyzeAi.disabled = true;
  dom.btnReanalyzeAi.textContent = '✨ Analizando...';
  try {
    const result = await reanalyzeTabsWithAI(tabs, state.aiConfig, {
      taxonomy: getEffectiveTaxonomy(),
      existingGroupNames,
    });
    state.reanalyze.aiOverrides = result.overrides;
    state.reanalyze.aiMeta = { provider: providerMeta.name, model: result.model };
    state.reanalyze.groupEdits = {};
    renderReanalyzeModal();
    showToast(`✨ Re-análisis IA listo (${result.processedCount} pestañas evaluadas con ${result.model}).`);
  } catch (err) {
    showToast(`Error IA en re-análisis: ${err.message}`, true);
  } finally {
    dom.btnReanalyzeAi.disabled = false;
    dom.btnReanalyzeAi.textContent = '✨ Re-analizar con IA';
  }
}

// --- Modal Archivar grupo (guardar y cerrar pestañas) ---

function updateArchiveModalUI() {
  const willClose = dom.archiveCloseTabs.checked;
  dom.archiveKeepPinnedWrap.classList.toggle('hidden', !willClose);
  dom.btnSubmitArchive.textContent = willClose
    ? '📦 Guardar y cerrar pestañas'
    : '📦 Guardar copia del grupo';
}

function openArchiveGroupModal(cat) {
  if (!cat) return;
  state.archivingCategory = cat;
  const count = (cat.tabs || []).length;
  dom.archiveGroupSummary.innerHTML = `Grupo: <strong>${escapeHtml(cat.icon)} ${escapeHtml(
    cat.name
  )}</strong> · <strong>${count}</strong> ${count === 1 ? 'pestaña' : 'pestañas'}. Podrás restaurarlo en cualquier momento con su nombre y Chrome Tab Group.`;
  dom.archiveGroupName.value = cat.name;
  dom.archiveGroupColor.value = cat.tabGroupColor || 'blue';
  dom.archiveCloseTabs.checked = true;
  dom.archiveKeepPinned.checked = true;
  updateArchiveModalUI();
  dom.modalArchiveGroup.classList.remove('hidden');
  dom.archiveGroupName.select();
}

function closeArchiveGroupModal() {
  dom.modalArchiveGroup.classList.add('hidden');
  state.archivingCategory = null;
}

// --- Drag & Drop de pestañas entre temas (solo en TabIndex hasta aplicar) ---

function clearDropHighlights() {
  document.querySelectorAll('.drop-target-active').forEach((el) => {
    el.classList.remove('drop-target-active');
  });
}

async function handleDropTabOnCategory(tabId, targetCatId) {
  if (!state.liveIndex || state.activeSnapshot) return;
  const tab = findLiveTabById(Number(tabId));
  const targetCat = state.liveIndex.categories.find((c) => c.id === targetCatId);
  if (!tab || !targetCat) return;
  if (tab.category?.categoryId === targetCat.id) return;

  const dedupKey = tab.dedupKey;
  const prevAssignment = Object.prototype.hasOwnProperty.call(state.manualTabAssignments, dedupKey)
    ? state.manualTabAssignments[dedupKey]
    : null;

  state.manualTabAssignments = await setManualTabAssignment(dedupKey, {
    categoryId: targetCat.id,
    categoryName: targetCat.name,
    icon: targetCat.icon,
    color: targetCat.tabGroupColor,
  });

  rebuildLiveIndex();
  renderAll();

  showToast(`Movida "${tab.title.slice(0, 42)}" → ${targetCat.name}`, false, {
    undoLabel: 'Deshacer',
    onUndo: async () => {
      if (prevAssignment) {
        state.manualTabAssignments = await setManualTabAssignment(dedupKey, prevAssignment);
      } else {
        state.manualTabAssignments = await removeManualTabAssignment(dedupKey);
      }
      rebuildLiveIndex();
      renderAll();
      showToast('Movimiento deshecho.');
    },
  });
}

// --- Modal Planificador: Reorganizar Ventanas de Chrome ---

function getCurrentReorgPlan() {
  const categories = state.liveIndex?.categories || [];
  return buildWindowPlan(categories, {
    mode: state.reorg.mode,
    windowCount: state.reorg.windowCount,
    windowNames: state.reorg.windowNames,
    assignments: state.reorg.assignments,
    selectedCategoryIds: state.reorg.selectedCategoryIds,
  });
}

function renderReorgTemplatesSelect() {
  const opts = ['<option value="">Plantillas guardadas...</option>'];
  for (const layout of state.windowLayouts || []) {
    opts.push(`<option value="${escapeHtml(layout.id)}">${escapeHtml(layout.name)}</option>`);
  }
  dom.reorgTemplateSelect.innerHTML = opts.join('');
  dom.reorgTemplateSelect.value = state.reorg.activeLayoutId || '';
  dom.btnDeleteReorgTemplate.classList.toggle('hidden', !state.reorg.activeLayoutId);
}

function renderReorgModal() {
  const categories = state.liveIndex?.categories || [];
  const plan = getCurrentReorgPlan();
  const summary = summarizeWindowPlan(plan, { skipPinned: dom.reorgSkipPinned.checked });

  dom.reorgModeRadios.forEach((r) => {
    r.checked = r.value === state.reorg.mode;
  });
  dom.reorgCustomPanel.classList.toggle('hidden', state.reorg.mode !== 'custom-count');
  dom.reorgChecklistPanel.classList.toggle('hidden', state.reorg.mode === 'custom-count');
  dom.reorgCollapseWrap.classList.toggle('hidden', !dom.reorgCreateGroups.checked);
  dom.reorgWindowCount.value = String(state.reorg.windowCount);

  if (state.reorg.mode === 'custom-count') {
    const winOptionsHtml = (selectedVal) => {
      const items = [];
      for (let i = 0; i < state.reorg.windowCount; i += 1) {
        const label = (state.reorg.windowNames[i] || '').trim() || `Ventana ${i + 1}`;
        items.push(`<option value="${i}"${selectedVal === i ? ' selected' : ''}>${escapeHtml(label)}</option>`);
      }
      items.push(`<option value="skip"${selectedVal === 'skip' ? ' selected' : ''}>No mover</option>`);
      return items.join('');
    };

    const renderChip = (cat, assignedVal) => `
      <div class="reorg-topic-chip" draggable="true" data-reorg-drag-cat="${escapeHtml(cat.id)}">
        <div class="reorg-topic-chip-main">
          <span class="toc-dot" style="background:${escapeHtml(cat.accentHex)}"></span>
          <span class="reorg-topic-chip-name" title="${escapeHtml(cat.name)}">${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</span>
          <span class="cat-meta-text">(${cat.tabCount})</span>
        </div>
        <select data-reorg-assign-cat="${escapeHtml(cat.id)}" aria-label="Ventana destino para ${escapeHtml(cat.name)}">
          ${winOptionsHtml(assignedVal)}
        </select>
      </div>
    `;

    dom.reorgWindowsGrid.innerHTML = plan.windows
      .map((win) => {
        const chipsHtml =
          win.categories.length > 0
            ? win.categories.map((cat) => renderChip(cat, win.index)).join('')
            : '<div class="reorg-empty-slot">Arrastra aquí un tema</div>';

        return `<div class="reorg-win-box" data-reorg-drop-win="${win.index}">
          <div class="reorg-win-header">
            <input
              type="text"
              class="reorg-win-name-input"
              data-reorg-win-name="${win.index}"
              value="${escapeHtml(win.name)}"
              aria-label="Nombre de ventana ${win.index + 1}"
            />
            <span class="pill">${win.totalTabs}</span>
          </div>
          <div class="reorg-topic-list">${chipsHtml}</div>
        </div>`;
      })
      .join('');

    dom.reorgSkippedCount.textContent = String(plan.skippedCategories.length);
    dom.reorgSkippedList.innerHTML =
      plan.skippedCategories.length > 0
        ? plan.skippedCategories.map((cat) => renderChip(cat, 'skip')).join('')
        : '<span class="helper-text">Arrastra aquí un tema si prefieres dejarlo sin mover.</span>';
  } else {
    dom.reorgChecklistHint.textContent =
      state.reorg.mode === 'one-per-topic'
        ? 'Se creará 1 ventana dedicada por cada tema marcado:'
        : 'Todos los temas marcados se reunirán en 1 sola ventana ordenada:';

    dom.reorgChecklistList.innerHTML = categories
      .map((cat) => {
        const checked = state.reorg.selectedCategoryIds.has(cat.id);
        return `<label class="reorg-check-card">
          <input type="checkbox" data-reorg-check-cat="${escapeHtml(cat.id)}" ${checked ? 'checked' : ''} />
          <span class="toc-dot" style="background:${escapeHtml(cat.accentHex)}"></span>
          <span class="reorg-topic-chip-name">${escapeHtml(cat.icon)} ${escapeHtml(cat.name)}</span>
          <span class="pill" style="margin-left:auto">${cat.tabCount}</span>
        </label>`;
      })
      .join('');
  }

  // Resumen previo en vivo
  const extras = [];
  if (summary.skippedPinnedCount > 0) extras.push(`${summary.skippedPinnedCount} fijadas conservadas`);
  if (summary.skippedIncognitoCount > 0) extras.push(`${summary.skippedIncognitoCount} de incógnito omitidas`);
  if (summary.untouchedCategoriesCount > 0) {
    extras.push(`${summary.untouchedCategoriesCount} temas sin mover`);
  }
  const groupsPart = dom.reorgCreateGroups.checked
    ? ` · <strong>${summary.groupsToCreateCount}</strong> Chrome Tab Groups`
    : '';
  const extraPart = extras.length > 0 ? ` (${extras.join(' · ')})` : '';

  dom.reorgPreviewSummary.innerHTML =
    summary.movableTabsCount > 0
      ? `Se crearán <strong>${summary.plannedWindowsCount}</strong> ${
          summary.plannedWindowsCount === 1 ? 'ventana' : 'ventanas'
        } · se moverán <strong>${summary.movableTabsCount}</strong> pestañas${groupsPart}${extraPart}.`
      : 'No hay pestañas seleccionadas para mover con la configuración actual.';

  dom.btnSubmitReorg.disabled = summary.movableTabsCount === 0;
  renderReorgTemplatesSelect();
}

function openReorganizeModal() {
  const categories = state.liveIndex?.categories || [];
  if (categories.length === 0) {
    showToast('No hay pestañas abiertas para reorganizar.');
    return;
  }

  // Inicializar selección y distribución equilibrada si es la primera vez o cambiaron los temas
  state.reorg.selectedCategoryIds = new Set(categories.map((c) => c.id));
  const suggestedCount = Math.min(4, Math.max(2, Math.ceil(categories.length / 3)));
  if (!Object.keys(state.reorg.assignments).length) {
    state.reorg.windowCount = clampWindowCount(suggestedCount);
    state.reorg.assignments = buildBalancedAssignments(categories, state.reorg.windowCount);
  }
  renderReorgModal();
  dom.modalReorganize.classList.remove('hidden');
}

function closeReorganizeModal() {
  dom.modalReorganize.classList.add('hidden');
}

// --- Modal de Tab Groups y Mover pestaña ---

function openTabGroupsModal(options = {}) {
  const { categoryIds = null } = options;
  state.tabGroupsScopeCategoryIds = categoryIds;

  const index = state.liveIndex;
  if (!index) return;

  const cats = categoryIds
    ? index.categories.filter((c) => categoryIds.includes(c.id))
    : index.categories.filter((c) => !c.isChromeGroup);
  const tabCount = cats.reduce((acc, c) => acc + c.tabs.length, 0);

  if (categoryIds && cats.length === 1) {
    dom.tabGroupsScopeSummary.innerHTML = `Crear Chrome Tab Group solo para: <strong>${escapeHtml(
      cats[0].icon
    )} ${escapeHtml(cats[0].name)}</strong> (${tabCount} ${tabCount === 1 ? 'pestaña' : 'pestañas'}).`;
  } else {
    const manualCount = index.summary.chromeGroupsCount || 0;
    const manualNote =
      manualCount > 0 ? ` · <strong>${manualCount}</strong> grupos manuales detectados en Chrome` : '';
    dom.tabGroupsScopeSummary.innerHTML = `Agrupar <strong>${tabCount}</strong> pestañas en <strong>${cats.length}</strong> temas${manualNote}.`;
  }

  const savedMode = state.preferences.groupConsolidateWindows ? 'consolidate' : 'per-window';
  dom.tgScopeModeRadios.forEach((r) => {
    r.checked = r.value === savedMode;
  });
  dom.tgPreserveExisting.checked = state.preferences.groupPreserveExisting !== false;
  dom.tgCollapseGroups.checked = false;
  dom.modalTabGroups.classList.remove('hidden');
}

function closeTabGroupsModal() {
  dom.modalTabGroups.classList.add('hidden');
}

function openMoveTabModal(tab) {
  state.movingTab = tab;
  const chromeGroupWarn = tab.category?.fromChromeGroup
    ? `<div style="margin-top:6px;color:var(--muted)">ℹ️ Se moverá dentro de TabIndex sin modificar Chrome hasta que pulses <strong>🪟 Reorganizar</strong>.</div>`
    : '';
  dom.moveTabPreview.innerHTML = `
    <strong>${escapeHtml(tab.title)}</strong>
    <div class="tab-url">${escapeHtml(tab.cleanHostname)} · Tema actual: ${escapeHtml(
    tab.category?.categoryName || ''
  )}</div>
    ${chromeGroupWarn}
  `;
  dom.moveTabCategory.value = tab.category?.categoryName || '';
  dom.moveTabApplyDomain.checked = false;
  dom.moveTabDomainLabel.textContent = `Aplicar también a todas las pestañas de "${tab.cleanHostname}"`;
  dom.btnResetMoveTab.classList.toggle('hidden', !tab.category?.isManualAssignment);
  dom.modalMoveTab.classList.remove('hidden');
  dom.moveTabCategory.select();
}

function closeMoveTabModal() {
  dom.modalMoveTab.classList.add('hidden');
  state.movingTab = null;
}

function resetTopicForm() {
  dom.topicEditId.value = '';
  dom.topicChromeGroupIds.value = '';
  dom.topicName.value = '';
  dom.topicIcon.value = '🏷️';
  dom.topicColor.value = 'blue';
  dom.topicDomains.value = '';
  dom.topicKeywords.value = '';
  dom.topicMatchersWrap.classList.remove('hidden');
  dom.btnCancelTopicEdit.classList.add('hidden');
  dom.btnSaveTopic.textContent = 'Guardar tema';
  dom.topicFormBanner.innerHTML =
    'Crea un tema nuevo o haz clic en <strong>Editar</strong> en cualquier tema de abajo para cambiar su nombre, icono, color o dominios.';
}

function loadTopicIntoForm(topicId, chromeCategory = null) {
  if (chromeCategory && chromeCategory.isChromeGroup) {
    dom.topicEditId.value = '';
    dom.topicChromeGroupIds.value = JSON.stringify(chromeCategory.chromeGroupIds || []);
    dom.topicName.value = chromeCategory.name;
    dom.topicIcon.value = '🗂️';
    dom.topicColor.value = chromeCategory.tabGroupColor || 'blue';
    dom.topicMatchersWrap.classList.add('hidden');
    dom.btnCancelTopicEdit.classList.remove('hidden');
    dom.btnSaveTopic.textContent = 'Actualizar grupo en Chrome';
    dom.topicFormBanner.innerHTML = `Editando el <strong>Chrome Tab Group manual "${escapeHtml(
      chromeCategory.name
    )}"</strong>: el cambio de nombre y color se aplicará directamente en Chrome.`;
    dom.topicName.focus();
    return;
  }

  const effective = getEffectiveTaxonomy().find((t) => t.id === topicId);
  if (!effective) return;
  const savedOverride = state.customTopics.find((t) => t.id === topicId);

  dom.topicEditId.value = effective.id;
  dom.topicChromeGroupIds.value = '';
  dom.topicName.value = effective.name;
  dom.topicIcon.value = effective.icon || '🏷️';
  dom.topicColor.value = effective.tabGroupColor || 'blue';
  dom.topicDomains.value = (savedOverride?.domains || []).join(', ');
  dom.topicKeywords.value = (savedOverride?.titleKeywords || []).join(', ');
  dom.topicMatchersWrap.classList.remove('hidden');
  dom.btnCancelTopicEdit.classList.remove('hidden');
  dom.btnSaveTopic.textContent = 'Actualizar tema';
  dom.topicFormBanner.innerHTML = `Editando tema: <strong>${escapeHtml(effective.icon)} ${escapeHtml(
    effective.name
  )}</strong>`;
  dom.topicName.focus();
}

// --- Modales Settings y Snapshot ---

function openSettingsModal(tab = 'topics', prefill = null) {
  dom.modalSettings.classList.remove('hidden');
  selectSettingsTab(tab);

  if (tab === 'topics' && !prefill?.topicId && !prefill?.chromeCategory) {
    resetTopicForm();
  }
  if (prefill?.topicId || prefill?.chromeCategory) {
    loadTopicIntoForm(prefill.topicId, prefill.chromeCategory);
  } else if (prefill) {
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
  dom.modalTabTopics.classList.toggle('hidden', tabName !== 'topics');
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

  // Re-escanear, IA, Favoritos y Reorganizar Ventanas
  dom.btnRescan.addEventListener('click', () => {
    state.activeSnapshot = null;
    scanAndRefresh(true);
  });

  dom.btnAiRefine.addEventListener('click', runAIRefinement);
  dom.btnOpenBookmarks.addEventListener('click', () => openBookmarksModal());
  dom.btnOpenReorganize.addEventListener('click', openReorganizeModal);

  // --- Eventos Drag & Drop de pestañas sobre tarjetas y barra lateral ---
  dom.topicsContainer.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.tab-row[draggable="true"]');
    if (!row) return;
    const tabId = Number(row.dataset.dragTabId);
    const fromCatId = row.dataset.dragFromCat;
    state.draggingTab = { tabId, fromCatId };
    row.classList.add('is-dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(tabId));
  });

  dom.topicsContainer.addEventListener('dragend', (e) => {
    const row = e.target.closest('.tab-row');
    if (row) row.classList.remove('is-dragging');
    state.draggingTab = null;
    clearDropHighlights();
  });

  const attachDropZoneHandlers = (container) => {
    container.addEventListener('dragover', (e) => {
      if (!state.draggingTab) return;
      const target = e.target.closest('[data-drop-cat-id]');
      if (!target) return;
      const targetCatId = target.dataset.dropCatId;
      if (targetCatId === state.draggingTab.fromCatId) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      clearDropHighlights();
      target.classList.add('drop-target-active');
    });

    container.addEventListener('dragleave', (e) => {
      const target = e.target.closest('[data-drop-cat-id]');
      if (target && !target.contains(e.relatedTarget)) {
        target.classList.remove('drop-target-active');
      }
    });

    container.addEventListener('drop', async (e) => {
      if (!state.draggingTab) return;
      const target = e.target.closest('[data-drop-cat-id]');
      clearDropHighlights();
      if (!target) return;
      e.preventDefault();
      const targetCatId = target.dataset.dropCatId;
      const { tabId } = state.draggingTab;
      state.draggingTab = null;
      await handleDropTabOnCategory(tabId, targetCatId);
    });
  };

  attachDropZoneHandlers(dom.topicsContainer);
  attachDropZoneHandlers(dom.tocList);

  // --- Eventos Modal Reorganizar Ventanas ---
  dom.btnCloseReorgModal.addEventListener('click', closeReorganizeModal);
  dom.btnCancelReorg.addEventListener('click', closeReorganizeModal);
  dom.modalReorganize.addEventListener('click', (e) => {
    if (e.target === dom.modalReorganize) closeReorganizeModal();
  });

  dom.reorgModeRadios.forEach((radio) => {
    radio.addEventListener('change', () => {
      state.reorg.mode = radio.value;
      renderReorgModal();
    });
  });

  dom.reorgWindowCount.addEventListener('change', () => {
    const nextCount = clampWindowCount(dom.reorgWindowCount.value);
    state.reorg.windowCount = nextCount;
    // Reasignar cualquier tema que haya quedado fuera del nuevo rango de ventanas
    for (const [catId, val] of Object.entries(state.reorg.assignments)) {
      if (typeof val === 'number' && val >= nextCount) {
        state.reorg.assignments[catId] = nextCount - 1;
      }
    }
    renderReorgModal();
  });

  dom.btnReorgAutobalance.addEventListener('click', () => {
    const categories = state.liveIndex?.categories || [];
    const skipIds = Object.entries(state.reorg.assignments)
      .filter(([, val]) => val === 'skip')
      .map(([id]) => id);
    state.reorg.assignments = buildBalancedAssignments(categories, state.reorg.windowCount, skipIds);
    renderReorgModal();
  });

  dom.reorgCreateGroups.addEventListener('change', renderReorgModal);
  dom.reorgSkipPinned.addEventListener('change', renderReorgModal);

  dom.btnReorgSelectAll.addEventListener('click', () => {
    state.reorg.selectedCategoryIds = new Set((state.liveIndex?.categories || []).map((c) => c.id));
    renderReorgModal();
  });

  dom.btnReorgSelectNone.addEventListener('click', () => {
    state.reorg.selectedCategoryIds = new Set();
    renderReorgModal();
  });

  // Delegación dentro del planificador (selectores, nombres, checkboxes y Drag & Drop entre ventanas)
  dom.reorgCustomPanel.addEventListener('change', (e) => {
    const sel = e.target.closest('[data-reorg-assign-cat]');
    if (sel) {
      const catId = sel.dataset.reorgAssignCat;
      state.reorg.assignments[catId] = sel.value === 'skip' ? 'skip' : Number(sel.value);
      renderReorgModal();
    }
  });

  dom.reorgCustomPanel.addEventListener('input', (e) => {
    const nameInput = e.target.closest('[data-reorg-win-name]');
    if (nameInput) {
      const idx = Number(nameInput.dataset.reorgWinName);
      state.reorg.windowNames[idx] = nameInput.value;
    }
  });

  dom.reorgCustomPanel.addEventListener('dragstart', (e) => {
    const chip = e.target.closest('[data-reorg-drag-cat]');
    if (!chip) return;
    state.reorg.draggingCatId = chip.dataset.reorgDragCat;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', state.reorg.draggingCatId);
  });

  dom.reorgCustomPanel.addEventListener('dragend', () => {
    state.reorg.draggingCatId = null;
    clearDropHighlights();
  });

  dom.reorgCustomPanel.addEventListener('dragover', (e) => {
    if (!state.reorg.draggingCatId) return;
    const dropBox = e.target.closest('[data-reorg-drop-win]');
    if (!dropBox) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearDropHighlights();
    dropBox.classList.add('drop-target-active');
  });

  dom.reorgCustomPanel.addEventListener('drop', (e) => {
    if (!state.reorg.draggingCatId) return;
    const dropBox = e.target.closest('[data-reorg-drop-win]');
    clearDropHighlights();
    if (!dropBox) return;
    e.preventDefault();
    const targetVal = dropBox.dataset.reorgDropWin;
    state.reorg.assignments[state.reorg.draggingCatId] =
      targetVal === 'skip' ? 'skip' : Number(targetVal);
    state.reorg.draggingCatId = null;
    renderReorgModal();
  });

  dom.reorgChecklistList.addEventListener('change', (e) => {
    const cb = e.target.closest('[data-reorg-check-cat]');
    if (!cb) return;
    const catId = cb.dataset.reorgCheckCat;
    if (cb.checked) state.reorg.selectedCategoryIds.add(catId);
    else state.reorg.selectedCategoryIds.delete(catId);
    renderReorgModal();
  });

  // Plantillas guardadas
  dom.reorgTemplateSelect.addEventListener('change', () => {
    const id = dom.reorgTemplateSelect.value;
    state.reorg.activeLayoutId = id;
    const layout = state.windowLayouts.find((l) => l.id === id);
    if (layout) {
      state.reorg.mode = layout.mode || 'custom-count';
      state.reorg.windowCount = clampWindowCount(layout.windowCount || 2);
      state.reorg.windowNames = [...(layout.windowNames || [])];
      state.reorg.assignments = { ...(layout.assignments || {}) };
      if (Array.isArray(layout.selectedCategoryIds) && layout.selectedCategoryIds.length > 0) {
        state.reorg.selectedCategoryIds = new Set(layout.selectedCategoryIds);
      }
      showToast(`Plantilla "${layout.name}" cargada.`);
    }
    renderReorgModal();
  });

  dom.btnSaveReorgTemplate.addEventListener('click', async () => {
    const name = window.prompt('Nombre para guardar esta distribución de ventanas:', 'Mi espacio de trabajo');
    if (!name || !name.trim()) return;
    const res = await saveWindowLayout({
      name: name.trim(),
      mode: state.reorg.mode,
      windowCount: state.reorg.windowCount,
      windowNames: state.reorg.windowNames,
      assignments: state.reorg.assignments,
      selectedCategoryIds: Array.from(state.reorg.selectedCategoryIds),
    });
    state.windowLayouts = res.layouts;
    state.reorg.activeLayoutId = res.layout.id;
    renderReorgTemplatesSelect();
    showToast(`Plantilla "${res.layout.name}" guardada.`);
  });

  dom.btnDeleteReorgTemplate.addEventListener('click', async () => {
    if (!state.reorg.activeLayoutId) return;
    state.windowLayouts = await deleteWindowLayout(state.reorg.activeLayoutId);
    state.reorg.activeLayoutId = '';
    renderReorgTemplatesSelect();
    showToast('Plantilla eliminada.');
  });

  // Ejecutar reorganización en Chrome
  dom.formReorganize.addEventListener('submit', async (e) => {
    e.preventDefault();
    const plan = getCurrentReorgPlan();
    const createTabGroups = dom.reorgCreateGroups.checked;
    const collapseGroups = dom.reorgCollapseGroups.checked;
    const skipPinned = dom.reorgSkipPinned.checked;

    dom.btnSubmitReorg.disabled = true;
    try {
      const res = await applyWindowPlan(plan, {
        createTabGroups,
        collapseGroups,
        skipPinned,
      });

      // Si se crearon Chrome Tab Groups reales, limpiar asignaciones temporales ya reflejadas en Chrome
      if (createTabGroups && res.movedDedupKeys?.length > 0) {
        state.manualTabAssignments = await removeManualTabAssignments(res.movedDedupKeys);
      }

      closeReorganizeModal();
      await scanAndRefresh(false);

      const groupText = createTabGroups ? ` y ${res.groupsCreated} Tab Groups` : '';
      showToast(
        `🪟 ¡Listo! ${res.windowsCreated} ventanas creadas, ${res.tabsMoved} pestañas reorganizadas${groupText}.`
      );
    } catch (err) {
      showToast(`Error al reorganizar ventanas: ${err.message}`, true);
    } finally {
      dom.btnSubmitReorg.disabled = false;
    }
  });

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
  dom.actionGroupTabs.addEventListener('click', () => {
    closeAllDropdowns();
    openTabGroupsModal();
  });

  dom.actionReanalyzeGroups.addEventListener('click', () => {
    closeAllDropdowns();
    openReanalyzeModal();
  });

  // Barra de selección de grupos + Modal Re-analizar
  dom.btnReanalyzeSelected.addEventListener('click', openReanalyzeModal);

  dom.btnSelectChromeGroups.addEventListener('click', () => {
    const chromeCats = (state.liveIndex?.categories || []).filter((c) => c.isChromeGroup);
    chromeCats.forEach((c) => state.selectedCategoryIds.add(c.id));
    renderAll();
  });

  dom.btnClearSelection.addEventListener('click', () => {
    state.selectedCategoryIds.clear();
    renderAll();
  });

  dom.btnCloseReanalyzeModal.addEventListener('click', closeReanalyzeModal);
  dom.btnCancelReanalyze.addEventListener('click', closeReanalyzeModal);
  dom.modalReanalyze.addEventListener('click', (e) => {
    if (e.target === dom.modalReanalyze) closeReanalyzeModal();
  });

  dom.btnReanalyzeLocal.addEventListener('click', () => {
    state.reanalyze.aiOverrides = null;
    state.reanalyze.aiMeta = null;
    state.reanalyze.groupEdits = {};
    renderReanalyzeModal();
    showToast('Propuesta recalculada con el motor local.');
  });

  dom.btnReanalyzeAi.addEventListener('click', runSelectedReanalysisWithAI);

  dom.reanalyzeApplyModeRadios.forEach((r) => {
    r.addEventListener('change', renderReanalyzeModal);
  });

  dom.reanalyzeProposalList.addEventListener('input', (e) => {
    const nameInput = e.target.closest('[data-reanalyze-group-name]');
    if (nameInput) {
      const grpId = nameInput.dataset.reanalyzeGroupName;
      state.reanalyze.groupEdits[grpId] = {
        ...(state.reanalyze.groupEdits[grpId] || {}),
        name: nameInput.value,
      };
    }
  });

  dom.reanalyzeProposalList.addEventListener('change', (e) => {
    const colorSel = e.target.closest('[data-reanalyze-group-color]');
    if (colorSel) {
      const grpId = colorSel.dataset.reanalyzeGroupColor;
      state.reanalyze.groupEdits[grpId] = {
        ...(state.reanalyze.groupEdits[grpId] || {}),
        color: colorSel.value,
      };
      renderReanalyzeModal();
    }
  });

  dom.formReanalyze.addEventListener('submit', async (e) => {
    e.preventDefault();
    const proposal = getCurrentReanalysisProposal();
    const applyMode =
      dom.reanalyzeApplyModeRadios.find((r) => r.checked)?.value || 'chrome';

    dom.btnSubmitReanalyze.disabled = true;
    try {
      if (applyMode === 'index-only') {
        for (const grp of proposal.proposedGroups) {
          for (const tab of grp.tabs) {
            state.manualTabAssignments = await setManualTabAssignment(tab.dedupKey, {
              categoryId: grp.id,
              categoryName: grp.name,
              icon: grp.icon,
              color: grp.tabGroupColor,
            });
          }
        }
        state.selectedCategoryIds.clear();
        closeReanalyzeModal();
        rebuildLiveIndex();
        renderAll();
        showToast(
          `🔍 Re-análisis aplicado en TabIndex (${proposal.summary.totalTabs} pestañas en ${proposal.summary.resultingGroupsCount} grupos).`
        );
      } else {
        const res = await applyReanalysisInChrome(proposal.proposedGroups, {
          consolidateAcrossWindows: dom.reanalyzeConsolidate.checked,
          collapseGroups: dom.reanalyzeCollapse.checked,
          skipPinned: true,
        });
        if (res.movedDedupKeys?.length > 0) {
          state.manualTabAssignments = await removeManualTabAssignments(res.movedDedupKeys);
        }
        state.selectedCategoryIds.clear();
        closeReanalyzeModal();
        await scanAndRefresh(false);
        showToast(
          `🔍 Re-análisis aplicado en Chrome: ${res.tabsProcessed} pestañas reorganizadas en ${res.groupsAffected} Tab Groups.`
        );
      }
    } catch (err) {
      showToast(`Error al aplicar re-análisis: ${err.message}`, true);
    } finally {
      dom.btnSubmitReanalyze.disabled = false;
    }
  });

  dom.btnCloseTabGroupsModal.addEventListener('click', closeTabGroupsModal);
  dom.btnCancelTabGroups.addEventListener('click', closeTabGroupsModal);
  dom.modalTabGroups.addEventListener('click', (e) => {
    if (e.target === dom.modalTabGroups) closeTabGroupsModal();
  });

  dom.formCreateTabGroups.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!state.liveIndex) return;

    const mode = dom.tgScopeModeRadios.find((r) => r.checked)?.value || 'per-window';
    const consolidateAcrossWindows = mode === 'consolidate';
    const preserveExistingGroups = dom.tgPreserveExisting.checked;
    const collapseGroups = dom.tgCollapseGroups.checked;

    dom.btnSubmitTabGroups.disabled = true;
    try {
      state.preferences = await savePreferences({
        groupConsolidateWindows: consolidateAcrossWindows,
        groupPreserveExisting: preserveExistingGroups,
      });

      const res = await groupTabsByCategory(state.liveIndex, {
        preserveExistingGroups,
        consolidateAcrossWindows,
        categoryIds: state.tabGroupsScopeCategoryIds,
        collapseGroups,
      });

      closeTabGroupsModal();
      await scanAndRefresh(false);

      const extras = [];
      if (res.skippedAlreadyGrouped > 0) extras.push(`${res.skippedAlreadyGrouped} en grupos manuales conservadas`);
      if (res.skippedPinned > 0) extras.push(`${res.skippedPinned} fijadas omitidas`);
      const extraText = extras.length > 0 ? ` (${extras.join(' · ')})` : '';
      showToast(
        `🗂️ ${res.groupsCreated} Tab Groups creados (${res.groupedTabs} pestañas en ${res.windowsAffected} ventanas)${extraText}.`
      );
    } catch (err) {
      showToast(`No se pudieron crear los Tab Groups: ${err.message}`, true);
    } finally {
      dom.btnSubmitTabGroups.disabled = false;
    }
  });

  dom.actionUngroupTabs.addEventListener('click', async () => {
    closeAllDropdowns();
    try {
      const count = await ungroupAllTabs();
      await scanAndRefresh(false);
      showToast(count > 0 ? `${count} pestañas desagrupadas.` : 'No había pestañas agrupadas.');
    } catch (err) {
      showToast(`Error al desagrupar: ${err.message}`, true);
    }
  });

  // Modal Mover pestaña
  dom.btnCloseMoveTab.addEventListener('click', closeMoveTabModal);
  dom.btnCancelMoveTab.addEventListener('click', closeMoveTabModal);
  dom.modalMoveTab.addEventListener('click', (e) => {
    if (e.target === dom.modalMoveTab) closeMoveTabModal();
  });

  dom.formMoveTab.addEventListener('submit', async (e) => {
    e.preventDefault();
    const tab = state.movingTab;
    const targetCategory = dom.moveTabCategory.value.trim();
    if (!tab || !targetCategory) return;

    if (dom.moveTabApplyDomain.checked && tab.cleanHostname) {
      await addCustomRule({
        matchType: 'domain',
        pattern: tab.cleanHostname,
        categoryName: targetCategory,
      });
      state.customRules = await getCustomRules();
      showToast(`Dominio "${tab.cleanHostname}" asignado a "${targetCategory}".`);
    } else {
      state.manualTabAssignments = await setManualTabAssignment(tab.dedupKey, targetCategory);
      showToast(`Pestaña movida a "${targetCategory}".`);
    }

    closeMoveTabModal();
    rebuildLiveIndex();
    renderAll();
  });

  dom.btnResetMoveTab.addEventListener('click', async () => {
    if (!state.movingTab) return;
    state.manualTabAssignments = await removeManualTabAssignment(state.movingTab.dedupKey);
    closeMoveTabModal();
    rebuildLiveIndex();
    renderAll();
    showToast('Se restauró la clasificación automática para esta pestaña.');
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

  // --- Modal Archivar grupo ---
  dom.btnCloseArchiveModal.addEventListener('click', closeArchiveGroupModal);
  dom.btnCancelArchive.addEventListener('click', closeArchiveGroupModal);
  dom.modalArchiveGroup.addEventListener('click', (e) => {
    if (e.target === dom.modalArchiveGroup) closeArchiveGroupModal();
  });
  dom.archiveCloseTabs.addEventListener('change', updateArchiveModalUI);

  dom.formArchiveGroup.addEventListener('submit', async (e) => {
    e.preventDefault();
    const cat = state.archivingCategory;
    if (!cat) return;
    const name = dom.archiveGroupName.value.trim() || cat.name;
    const color = dom.archiveGroupColor.value || cat.tabGroupColor || 'blue';
    const shouldClose = dom.archiveCloseTabs.checked;
    const keepPinned = dom.archiveKeepPinned.checked;

    dom.btnSubmitArchive.disabled = true;
    try {
      const saved = await saveArchivedGroup(cat, { name, color, icon: cat.icon });
      state.savedGroups = saved.groups;

      let closedNote = '';
      if (shouldClose && saved.sourceTabIds.length > 0) {
        const closeRes = await closeTabsSafely(saved.sourceTabIds, { skipPinned: keepPinned });
        closedNote = ` y ${closeRes.closedCount} pestañas cerradas (RAM liberada)`;
      }

      closeArchiveGroupModal();
      await scanAndRefresh(false);
      showToast(`📦 Grupo "${saved.group.name}" guardado (${saved.group.tabs.length} pestañas)${closedNote}.`);
    } catch (err) {
      showToast(`No se pudo guardar el grupo: ${err.message}`, true);
    } finally {
      dom.btnSubmitArchive.disabled = false;
    }
  });

  // --- Interacciones en Vista Grupos guardados ---
  dom.btnExportSavedGroups.addEventListener('click', () => {
    if (state.savedGroups.length === 0) return;
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(
      exportSavedGroupsJson(state.savedGroups),
      `tabindex-grupos-guardados-${stamp}.json`,
      'application/json;charset=utf-8'
    );
    showToast('Respaldo JSON de grupos guardados descargado.');
  });

  dom.btnImportSavedGroups.addEventListener('click', () => {
    dom.inputImportSavedGroups.value = '';
    dom.inputImportSavedGroups.click();
  });

  dom.inputImportSavedGroups.addEventListener('change', async () => {
    const file = dom.inputImportSavedGroups.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseSavedGroupsImport(text);
      const res = await importSavedGroups(parsed);
      state.savedGroups = res.groups;
      renderAll();
      showToast(`⬆ ${res.addedCount} grupos importados correctamente.`);
    } catch (err) {
      showToast(`Error al importar JSON: ${err.message}`, true);
    }
  });

  dom.savedGroupsContainer.addEventListener('click', async (e) => {
    const restoreHereBtn = e.target.closest('[data-sg-restore-here]');
    if (restoreHereBtn) {
      e.stopPropagation();
      const grp = state.savedGroups.find((g) => g.id === restoreHereBtn.dataset.sgRestoreHere);
      if (!grp) return;
      restoreHereBtn.disabled = true;
      try {
        const res = await restoreSavedGroup(grp, { inNewWindow: false, createTabGroup: true });
        await scanAndRefresh(false);
        showToast(`🔄 Grupo "${grp.name}" restaurado (${res.restoredCount} pestañas en Tab Group).`);
      } catch (err) {
        showToast(`Error al restaurar grupo: ${err.message}`, true);
      } finally {
        restoreHereBtn.disabled = false;
      }
      return;
    }

    const restoreWinBtn = e.target.closest('[data-sg-restore-window]');
    if (restoreWinBtn) {
      e.stopPropagation();
      const grp = state.savedGroups.find((g) => g.id === restoreWinBtn.dataset.sgRestoreWindow);
      if (!grp) return;
      restoreWinBtn.disabled = true;
      try {
        const res = await restoreSavedGroup(grp, { inNewWindow: true, createTabGroup: true });
        await scanAndRefresh(false);
        showToast(`🪟 Grupo "${grp.name}" restaurado en nueva ventana (${res.restoredCount} pestañas).`);
      } catch (err) {
        showToast(`Error al restaurar en nueva ventana: ${err.message}`, true);
      } finally {
        restoreWinBtn.disabled = false;
      }
      return;
    }

    const renameBtn = e.target.closest('[data-sg-rename]');
    if (renameBtn) {
      e.stopPropagation();
      const grp = state.savedGroups.find((g) => g.id === renameBtn.dataset.sgRename);
      if (!grp) return;
      const nextName = window.prompt('Nuevo nombre del grupo guardado:', grp.name);
      if (nextName && nextName.trim()) {
        state.savedGroups = await renameSavedGroup(grp.id, nextName.trim());
        renderAll();
      }
      return;
    }

    const delBtn = e.target.closest('[data-sg-delete]');
    if (delBtn) {
      e.stopPropagation();
      state.savedGroups = await deleteSavedGroup(delBtn.dataset.sgDelete);
      renderAll();
      showToast('Grupo guardado eliminado.');
      return;
    }

    const removeTabBtn = e.target.closest('[data-sg-remove-tab]');
    if (removeTabBtn) {
      const grpId = removeTabBtn.dataset.sgRemoveTab;
      const idx = Number(removeTabBtn.dataset.sgTabIdx);
      state.savedGroups = await removeTabFromSavedGroup(grpId, idx);
      renderAll();
      return;
    }

    const openUrlEl = e.target.closest('[data-sg-open-url]');
    if (openUrlEl) {
      await openUrl(openUrlEl.dataset.sgOpenUrl);
      return;
    }

    const toggleHeader = e.target.closest('[data-sg-toggle]');
    if (toggleHeader) {
      const id = toggleHeader.dataset.sgToggle;
      if (state.collapsedSavedGroups.has(id)) state.collapsedSavedGroups.delete(id);
      else state.collapsedSavedGroups.add(id);
      renderSavedGroupsView();
    }
  });

  // --- Interacciones en Vista Índice por tema ---
  dom.topicsContainer.addEventListener('change', (e) => {
    const selectCb = e.target.closest('[data-select-cat]');
    if (!selectCb) return;
    const catId = selectCb.dataset.selectCat;
    if (selectCb.checked) state.selectedCategoryIds.add(catId);
    else state.selectedCategoryIds.delete(catId);
    const card = selectCb.closest('.cat-card');
    if (card) card.classList.toggle('is-selected', selectCb.checked);
    renderSelectionBar();
  });

  dom.topicsContainer.addEventListener('click', async (e) => {
    if (e.target.closest('[data-select-cat]')) {
      e.stopPropagation();
      return;
    }

    const discardCatBtn = e.target.closest('[data-discard-category]');
    if (discardCatBtn) {
      e.stopPropagation();
      const cat = state.liveIndex?.categories.find((c) => c.id === discardCatBtn.dataset.discardCategory);
      if (!cat) return;
      const ids = cat.tabs.map((t) => t.id);
      const res = await discardTabs(ids, { skipPinned: true, skipAudible: true });
      await scanAndRefresh(false);
      if (res.discardedCount > 0) {
        const skippedNote =
          res.skippedCount > 0 ? ` (${res.skippedCount} activa/fijada/ya hibernada conservada)` : '';
        showToast(`💤 ${res.discardedCount} pestañas de "${cat.name}" hibernadas sin cerrar${skippedNote}.`);
      } else {
        showToast(`No había pestañas elegibles para hibernar en "${cat.name}".`);
      }
      return;
    }

    const archiveCatBtn = e.target.closest('[data-archive-category]');
    if (archiveCatBtn) {
      e.stopPropagation();
      const cat = state.liveIndex?.categories.find((c) => c.id === archiveCatBtn.dataset.archiveCategory);
      if (cat) openArchiveGroupModal(cat);
      return;
    }

    const editCatBtn = e.target.closest('[data-edit-category]');
    if (editCatBtn) {
      e.stopPropagation();
      const catId = editCatBtn.dataset.editCategory;
      const cat = state.liveIndex?.categories.find((c) => c.id === catId);
      if (cat?.isChromeGroup) {
        openSettingsModal('topics', { chromeCategory: cat });
      } else {
        openSettingsModal('topics', { topicId: catId });
      }
      return;
    }

    const groupCatBtn = e.target.closest('[data-group-category]');
    if (groupCatBtn) {
      e.stopPropagation();
      openTabGroupsModal({ categoryIds: [groupCatBtn.dataset.groupCategory] });
      return;
    }

    const moveTabBtn = e.target.closest('[data-move-tab]');
    if (moveTabBtn) {
      const tab = findLiveTabById(Number(moveTabBtn.dataset.moveTab));
      if (tab) openMoveTabModal(tab);
      return;
    }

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
  dom.btnOpenSettings.addEventListener('click', () => openSettingsModal('topics'));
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

  // Editor de temas + respeto de grupos manuales de Chrome
  dom.prefRespectChromeGroups.addEventListener('change', async () => {
    state.preferences = await savePreferences({
      respectChromeTabGroups: dom.prefRespectChromeGroups.checked,
    });
    rebuildLiveIndex();
    renderAll();
    showToast(
      dom.prefRespectChromeGroups.checked
        ? 'Tus Chrome Tab Groups manuales se respetan sin reclasificar.'
        : 'Todas las pestañas se clasifican automáticamente (incluyendo grupos de Chrome).'
    );
  });

  dom.btnCancelTopicEdit.addEventListener('click', resetTopicForm);

  dom.formEditTopic.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = dom.topicName.value.trim();
    if (!name) return;

    const chromeIdsRaw = dom.topicChromeGroupIds.value;
    if (chromeIdsRaw) {
      try {
        const groupIds = JSON.parse(chromeIdsRaw);
        await updateChromeTabGroups(groupIds, {
          title: name,
          color: dom.topicColor.value,
        });
        resetTopicForm();
        await scanAndRefresh(false);
        showToast(`Grupo de Chrome actualizado a "${name}".`);
      } catch (err) {
        showToast(`No se pudo actualizar el grupo en Chrome: ${err.message}`, true);
      }
      return;
    }

    state.customTopics = await upsertCustomTopic({
      id: dom.topicEditId.value || undefined,
      name,
      icon: dom.topicIcon.value.trim() || '🏷️',
      tabGroupColor: dom.topicColor.value,
      domains: dom.topicDomains.value,
      titleKeywords: dom.topicKeywords.value,
    });
    resetTopicForm();
    refreshTaxonomySuggestions();
    rebuildLiveIndex();
    renderAll();
    showToast(`Tema "${name}" guardado.`);
  });

  dom.topicsEditorList.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('[data-topic-edit]');
    if (editBtn) {
      loadTopicIntoForm(editBtn.dataset.topicEdit);
      return;
    }

    const delBtn = e.target.closest('[data-topic-delete]');
    if (delBtn) {
      state.customTopics = await deleteCustomTopic(delBtn.dataset.topicDelete);
      resetTopicForm();
      refreshTaxonomySuggestions();
      rebuildLiveIndex();
      renderAll();
      showToast('Tema actualizado.');
    }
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
  const [
    customRules,
    customTopics,
    manualTabAssignments,
    windowLayouts,
    savedGroups,
    snapshots,
    readLaterItems,
    aiConfig,
    preferences,
  ] = await Promise.all([
    getCustomRules(),
    getCustomTopics(),
    getManualTabAssignments(),
    getWindowLayouts(),
    getSavedGroups(),
    getSnapshots(),
    getReadLaterItems(),
    getAIConfig(),
    getPreferences(),
  ]);

  state.customRules = customRules;
  state.customTopics = customTopics;
  state.manualTabAssignments = manualTabAssignments;
  state.windowLayouts = windowLayouts;
  state.savedGroups = savedGroups;
  state.snapshots = snapshots;
  state.readLaterItems = readLaterItems;
  state.aiConfig = aiConfig;
  state.preferences = preferences;

  refreshTaxonomySuggestions();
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
