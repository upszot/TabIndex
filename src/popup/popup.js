import { getCustomRules, getPreferences, saveSnapshot } from '../chrome/storage-service.js';
import { groupTabsByCategory, scanAllWindows } from '../chrome/tabs-service.js';
import { exportToMarkdown } from '../core/exporters.js';
import { buildTabIndex } from '../core/index-builder.js';
import { escapeHtml } from '../core/url-utils.js';

let currentIndex = null;

const elWindows = document.getElementById('stat-windows');
const elTabs = document.getElementById('stat-tabs');
const elCategories = document.getElementById('stat-categories');
const elDuplicates = document.getElementById('stat-duplicates');
const btnStatDups = document.getElementById('btn-stat-dups');
const elCatList = document.getElementById('cat-list');
const elToast = document.getElementById('toast');

const btnOpenIndex = document.getElementById('btn-open-index');
const btnCopyMd = document.getElementById('btn-copy-md');
const btnSaveSnapshot = document.getElementById('btn-save-snapshot');
const btnGroupChrome = document.getElementById('btn-group-chrome');

let toastTimer = null;
function showToast(message) {
  elToast.textContent = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    elToast.textContent = '';
  }, 3000);
}

async function openIndexPage(view = 'topics') {
  await chrome.runtime.sendMessage({ type: 'OPEN_INDEX_PAGE', view });
  window.close();
}

function renderSummary(index) {
  const { summary, categories } = index;
  elWindows.textContent = String(summary.totalWindows);
  elTabs.textContent = String(summary.totalTabs);
  elCategories.textContent = String(summary.totalCategories);
  elDuplicates.textContent = String(summary.duplicateTabsCount);
  btnStatDups.classList.toggle('has-dups', summary.duplicateTabsCount > 0);

  if (categories.length === 0) {
    elCatList.innerHTML = '<li class="empty-msg">No hay otras pestañas abiertas para catalogar.</li>';
    return;
  }

  const top = categories.slice(0, 8);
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

async function init() {
  try {
    const [windows, customRules, prefs] = await Promise.all([
      scanAllWindows(),
      getCustomRules(),
      getPreferences(),
    ]);

    currentIndex = buildTabIndex(windows, {
      customRules,
      dedupMode: prefs.dedupMode,
      ignoreHash: prefs.ignoreHash,
      sortCategoriesBy: prefs.sortCategoriesBy,
    });

    renderSummary(currentIndex);
  } catch (err) {
    elCatList.innerHTML = `<li class="empty-msg">Error al leer pestañas: ${escapeHtml(err.message)}</li>`;
  }
}

btnOpenIndex.addEventListener('click', () => openIndexPage('topics'));
btnStatDups.addEventListener('click', () => openIndexPage('duplicates'));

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

btnSaveSnapshot.addEventListener('click', async () => {
  if (!currentIndex) return;
  try {
    const snap = await saveSnapshot(currentIndex);
    showToast(`Snapshot guardado: "${snap.name}"`);
  } catch (err) {
    showToast(`Error al guardar snapshot: ${err.message}`);
  }
});

btnGroupChrome.addEventListener('click', async () => {
  if (!currentIndex) return;
  btnGroupChrome.disabled = true;
  try {
    const res = await groupTabsByCategory(currentIndex);
    showToast(`${res.groupsCreated} grupos creados (${res.groupedTabs} pestañas).`);
  } catch (err) {
    showToast(`Error al agrupar: ${err.message}`);
  } finally {
    btnGroupChrome.disabled = false;
  }
});

init();
