import {
  getCustomRules,
  getCustomTopics,
  getManualTabAssignments,
  getPreferences,
} from '../chrome/storage-service.js';
import {
  discardTabs,
  getChromeTabGroups,
  getSystemMemoryInfo,
  scanAllWindows,
} from '../chrome/tabs-service.js';
import { exportToMarkdown } from '../core/exporters.js';
import { buildTabIndex } from '../core/index-builder.js';
import { buildMemoryReport, formatBytes } from '../core/memory-estimator.js';
import { escapeHtml } from '../core/url-utils.js';

let currentIndex = null;
let currentMemoryReport = null;

const elWindows = document.getElementById('stat-windows');
const elTabs = document.getElementById('stat-tabs');
const elRamActive = document.getElementById('stat-ram-active');
const elDuplicates = document.getElementById('stat-duplicates');
const btnStatRam = document.getElementById('btn-stat-ram');
const btnStatDups = document.getElementById('btn-stat-dups');
const elRamVal = document.getElementById('ram-mini-val');
const elRamFill = document.getElementById('ram-mini-fill');
const elRamMini = document.getElementById('ram-mini');
const elCatList = document.getElementById('cat-list');
const elToast = document.getElementById('toast');

const btnOpenIndex = document.getElementById('btn-open-index');
const btnOpenMemory = document.getElementById('btn-open-memory');
const btnOpenBookmarks = document.getElementById('btn-open-bookmarks');
const btnDiscardIdle = document.getElementById('btn-discard-idle');
const btnCopyMd = document.getElementById('btn-copy-md');

let toastTimer = null;
function showToast(message) {
  elToast.textContent = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elToast.textContent = '';
  }, 3200);
}

async function openIndexPage(view = 'topics') {
  await chrome.runtime.sendMessage({ type: 'OPEN_INDEX_PAGE', view });
  window.close();
}

function renderSummary(index, memReport, sysMem) {
  const { summary, categories } = index;
  elWindows.textContent = String(summary.totalWindows);
  elTabs.textContent = String(summary.totalTabs);
  elRamActive.textContent = String(memReport.summary.activeInRamCount);
  elDuplicates.textContent = String(summary.duplicateTabsCount);
  btnStatDups.classList.toggle('has-dups', summary.duplicateTabsCount > 0);

  if (sysMem) {
    elRamVal.textContent = `${formatBytes(sysMem.usedBytes)} / ${formatBytes(sysMem.totalBytes)} (${sysMem.usedPercent}%)`;
    elRamFill.style.width = `${Math.min(100, sysMem.usedPercent)}%`;
    elRamFill.classList.toggle('warn', sysMem.usedPercent >= 70 && sysMem.usedPercent < 85);
    elRamFill.classList.toggle('critical', sysMem.usedPercent >= 85);
  } else {
    elRamMini.style.display = 'none';
  }

  if (categories.length === 0) {
    elCatList.innerHTML = '<li class="empty-msg">No hay otras pestañas abiertas para catalogar.</li>';
    return;
  }

  const top = categories.slice(0, 6);
  elCatList.innerHTML = top
    .map(
      (cat) => `<li class="cat-row">
        <span class="cat-dot" style="background:${escapeHtml(cat.accentHex)}"></span>
        <span>${escapeHtml(cat.icon)}</span>
        <span class="cat-name">${escapeHtml(cat.name)}</span>
        <span class="cat-count">${cat.tabCount}</span>
      </li>`
    )
    .join('');
}

async function refreshPopup() {
  try {
    const [windows, chromeTabGroups, customRules, customTopics, manualTabAssignments, prefs, sysMem] =
      await Promise.all([
        scanAllWindows(),
        getChromeTabGroups(),
        getCustomRules(),
        getCustomTopics(),
        getManualTabAssignments(),
        getPreferences(),
        getSystemMemoryInfo(),
      ]);

    currentIndex = buildTabIndex(windows, {
      customRules,
      customTopics,
      chromeTabGroups,
      respectChromeTabGroups: prefs.respectChromeTabGroups !== false,
      manualTabAssignments,
      dedupMode: prefs.dedupMode,
      ignoreHash: prefs.ignoreHash,
      sortCategoriesBy: prefs.sortCategoriesBy,
    });
    currentMemoryReport = buildMemoryReport(currentIndex, { idleThresholdMinutes: 30 });

    renderSummary(currentIndex, currentMemoryReport, sysMem);
  } catch (err) {
    elCatList.innerHTML = `<li class="empty-msg">Error al leer pestañas: ${escapeHtml(err.message)}</li>`;
  }
}

btnOpenIndex.addEventListener('click', () => openIndexPage('topics'));
btnOpenMemory.addEventListener('click', () => openIndexPage('memory'));
btnStatRam.addEventListener('click', () => openIndexPage('memory'));
btnOpenBookmarks.addEventListener('click', () => openIndexPage('bookmarks'));
btnStatDups.addEventListener('click', () => openIndexPage('duplicates'));

btnDiscardIdle.addEventListener('click', async () => {
  if (!currentMemoryReport) return;
  btnDiscardIdle.disabled = true;
  try {
    const thirtyMinMs = 30 * 60 * 1000;
    const ids = currentMemoryReport.tabs
      .filter((t) => t.memory.canDiscard && (t.memory.idleMs == null || t.memory.idleMs >= thirtyMinMs))
      .map((t) => t.id);
    const res = await discardTabs(ids, { skipPinned: true, skipAudible: true });
    await refreshPopup();
    showToast(
      res.discardedCount > 0
        ? `💤 ${res.discardedCount} pestañas hibernadas.`
        : 'No había pestañas inactivas (> 30 min) para hibernar.'
    );
  } catch (err) {
    showToast(`Error al hibernar: ${err.message}`);
  } finally {
    btnDiscardIdle.disabled = false;
  }
});

btnCopyMd.addEventListener('click', async () => {
  if (!currentIndex) return;
  try {
    const md = exportToMarkdown(currentIndex);
    await navigator.clipboard.writeText(md);
    showToast('Índice Markdown copiado al portapapeles.');
  } catch (err) {
    showToast(`No se pudo copiar: ${err.message}`);
  }
});

refreshPopup();
