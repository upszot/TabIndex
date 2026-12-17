import { categorizeTab, resolveCategoryMeta } from './categorizer.js';
import { DEFAULT_TAXONOMY, mergeTaxonomy } from './default-taxonomy.js';
import { normalizeText, normalizeUrlForDedup, parseSafeUrl } from './url-utils.js';

/**
 * Determina qué copia conviene conservar dentro de un grupo de pestañas duplicadas.
 * Prioridad: fijada (pinned) -> activa en ventana enfocada -> activa -> menor ventana/índice.
 */
function pickTabToKeep(tabs) {
  const sorted = [...tabs].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
    const aActiveFocused = Boolean(a.active && a.windowFocused);
    const bActiveFocused = Boolean(b.active && b.windowFocused);
    if (aActiveFocused !== bActiveFocused) return aActiveFocused ? -1 : 1;
    if (Boolean(a.active) !== Boolean(b.active)) return a.active ? -1 : 1;
    if (a.windowNumber !== b.windowNumber) return a.windowNumber - b.windowNumber;
    return (a.index ?? 0) - (b.index ?? 0);
  });
  return sorted[0]?.id ?? null;
}

/**
 * Construye el índice temático completo a partir de las ventanas abiertas de Chrome.
 *
 * @param {Array<{ id: number, focused?: boolean, incognito?: boolean, tabs?: Array<object> }>} windows
 * @param {object} [options]
 */
export function buildTabIndex(windows = [], options = {}) {
  const {
    customRules = [],
    customTopics = [],
    taxonomy = null,
    chromeTabGroups = [],
    respectChromeTabGroups = true,
    manualTabAssignments = null,
    aiOverrides = null,
    dedupMode = 'normalized',
    ignoreHash = true,
    sortCategoriesBy = 'count',
    generatedAt = new Date().toISOString(),
  } = options;

  const effectiveTaxonomy = taxonomy || mergeTaxonomy(DEFAULT_TAXONOMY, customTopics);

  const normalizedWindows = [];
  const allTabs = [];

  // Mapear ventanas con numeración amigable (Ventana 1, Ventana 2...)
  windows.forEach((win, idx) => {
    const winTabs = Array.isArray(win.tabs) ? win.tabs : [];
    const windowNumber = idx + 1;
    normalizedWindows.push({
      id: win.id,
      windowNumber,
      focused: Boolean(win.focused),
      incognito: Boolean(win.incognito),
      tabCount: winTabs.length,
    });

    for (const tab of winTabs) {
      const url = tab.url || tab.pendingUrl || '';
      const parsed = parseSafeUrl(url);
      const title = (tab.title || '').trim() || parsed.cleanHostname || url || 'Sin título';
      const dedupKey = normalizeUrlForDedup(url, { mode: dedupMode, ignoreHash });

      // Categorización base (respetando grupos manuales de Chrome, reasignaciones y reglas)
      let category = categorizeTab(
        { ...tab, url, title },
        {
          customRules,
          taxonomy: effectiveTaxonomy,
          chromeTabGroups,
          respectChromeTabGroups,
          manualTabAssignments,
          dedupKey,
        }
      );

      // Override opcional desde clasificación IA (nunca sobrescribe grupos manuales de Chrome ni asignaciones manuales)
      const aiMatch =
        aiOverrides instanceof Map
          ? aiOverrides.get(tab.id) ?? aiOverrides.get(url)
          : aiOverrides && typeof aiOverrides === 'object'
          ? aiOverrides[tab.id] ?? aiOverrides[url]
          : null;

      if (aiMatch && aiMatch.categoryName && !category.fromChromeGroup && !category.isManualAssignment) {
        const meta = resolveCategoryMeta(aiMatch.categoryName, effectiveTaxonomy, aiMatch.color);
        category = {
          ...meta,
          confidence: 0.98,
          score: 50,
          matchedBy: aiMatch.reason || 'Clasificación IA',
          classifiedByAI: true,
        };
      }

      allTabs.push({
        id: tab.id,
        windowId: win.id,
        windowNumber,
        windowFocused: Boolean(win.focused),
        windowIncognito: Boolean(win.incognito),
        index: tab.index ?? 0,
        title,
        url,
        hostname: parsed.hostname,
        cleanHostname: parsed.cleanHostname || parsed.protocol.replace(/:$/, '') || 'local',
        favIconUrl: tab.favIconUrl || '',
        pinned: Boolean(tab.pinned),
        active: Boolean(tab.active),
        discarded: Boolean(tab.discarded),
        frozen: Boolean(tab.frozen),
        audible: Boolean(tab.audible),
        lastAccessed: typeof tab.lastAccessed === 'number' ? tab.lastAccessed : null,
        groupId: tab.groupId ?? -1,
        dedupKey,
        isDuplicate: false,
        isDuplicateCopy: false,
        duplicateGroupSize: 1,
        category,
      });
    }
  });

  // Detectar duplicados por dedupKey
  const byDedupKey = new Map();
  for (const tab of allTabs) {
    if (!tab.dedupKey) continue;
    if (!byDedupKey.has(tab.dedupKey)) {
      byDedupKey.set(tab.dedupKey, []);
    }
    byDedupKey.get(tab.dedupKey).push(tab);
  }

  const duplicates = [];
  let duplicateTabsCount = 0;

  for (const [dedupKey, groupTabs] of byDedupKey.entries()) {
    if (groupTabs.length > 1) {
      const keepTabId = pickTabToKeep(groupTabs);
      duplicateTabsCount += groupTabs.length - 1;
      for (const t of groupTabs) {
        t.isDuplicate = true;
        t.duplicateGroupSize = groupTabs.length;
        t.isDuplicateCopy = t.id !== keepTabId;
      }
      duplicates.push({
        dedupKey,
        canonicalTitle: groupTabs.find((t) => t.id === keepTabId)?.title || groupTabs[0].title,
        cleanHostname: groupTabs[0].cleanHostname,
        keepTabId,
        removableTabIds: groupTabs.filter((t) => t.id !== keepTabId).map((t) => t.id),
        tabs: groupTabs,
      });
    }
  }

  duplicates.sort((a, b) => b.tabs.length - a.tabs.length || a.canonicalTitle.localeCompare(b.canonicalTitle));

  // Agrupar por categoría
  const categoriesMap = new Map();
  for (const tab of allTabs) {
    const cat = tab.category;
    if (!categoriesMap.has(cat.categoryId)) {
      categoriesMap.set(cat.categoryId, {
        id: cat.categoryId,
        name: cat.categoryName,
        icon: cat.icon,
        tabGroupColor: cat.tabGroupColor,
        accentHex: cat.accentHex,
        isChromeGroup: Boolean(cat.fromChromeGroup),
        chromeGroupIds: [],
        tabs: [],
      });
    }
    const bucket = categoriesMap.get(cat.categoryId);
    if (cat.fromChromeGroup && typeof cat.chromeGroupId === 'number' && !bucket.chromeGroupIds.includes(cat.chromeGroupId)) {
      bucket.chromeGroupIds.push(cat.chromeGroupId);
    }
    bucket.tabs.push(tab);
  }

  const categories = Array.from(categoriesMap.values());

  // Ordenar pestañas dentro de cada categoría por dominio y título
  for (const cat of categories) {
    cat.tabs.sort((a, b) => {
      const hostCmp = a.cleanHostname.localeCompare(b.cleanHostname, 'es', { sensitivity: 'base' });
      if (hostCmp !== 0) return hostCmp;
      return a.title.localeCompare(b.title, 'es', { sensitivity: 'base' });
    });
    cat.tabCount = cat.tabs.length;
    cat.uniqueDomains = new Set(cat.tabs.map((t) => t.cleanHostname)).size;
  }

  // Ordenar categorías (grupos manuales de Chrome arriba si tienen igual peso, "otros" siempre al final)
  categories.sort((a, b) => {
    if (a.id === 'otros' && b.id !== 'otros') return 1;
    if (b.id === 'otros' && a.id !== 'otros') return -1;
    if (sortCategoriesBy === 'alpha') {
      return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
    }
    if (b.tabCount !== a.tabCount) return b.tabCount - a.tabCount;
    return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
  });

  const chromeGroupsCount = categories.filter((c) => c.isChromeGroup).length;

  return {
    generatedAt,
    dedupMode,
    summary: {
      totalWindows: normalizedWindows.length,
      totalTabs: allTabs.length,
      totalCategories: categories.length,
      chromeGroupsCount,
      duplicateGroupsCount: duplicates.length,
      duplicateTabsCount,
    },
    windows: normalizedWindows,
    categories,
    duplicates,
  };
}

/**
 * Filtra un índice ya construido sin mutar la estructura original.
 */
export function filterIndex(index, filters = {}) {
  const {
    query = '',
    windowId = 'all',
    categoryId = 'all',
    onlyDuplicates = false,
  } = filters;

  const normQuery = normalizeText(query).trim();
  const terms = normQuery ? normQuery.split(/\s+/).filter(Boolean) : [];
  const winFilter = windowId === 'all' || windowId === '' || windowId == null ? null : Number(windowId);

  const filteredCategories = [];
  let visibleTabs = 0;

  for (const cat of index.categories || []) {
    if (categoryId && categoryId !== 'all' && cat.id !== categoryId) continue;

    const matchedTabs = cat.tabs.filter((tab) => {
      if (winFilter !== null && tab.windowId !== winFilter) return false;
      if (onlyDuplicates && !tab.isDuplicate) return false;
      if (terms.length > 0) {
        const searchable = normalizeText(`${tab.title} ${tab.url} ${tab.cleanHostname} ${cat.name}`);
        return terms.every((term) => searchable.includes(term));
      }
      return true;
    });

    if (matchedTabs.length > 0) {
      visibleTabs += matchedTabs.length;
      filteredCategories.push({
        ...cat,
        tabs: matchedTabs,
        tabCount: matchedTabs.length,
      });
    }
  }

  return {
    ...index,
    categories: filteredCategories,
    filteredSummary: {
      visibleTabs,
      visibleCategories: filteredCategories.length,
    },
  };
}
