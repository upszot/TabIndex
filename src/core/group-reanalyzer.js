import { categorizeTab, resolveCategoryMeta } from './categorizer.js';
import {
  COLOR_ACCENTS,
  DEFAULT_TAXONOMY,
  VALID_TAB_GROUP_COLORS,
  mergeTaxonomy,
} from './default-taxonomy.js';
import { normalizeText, slugify } from './url-utils.js';

/**
 * Extrae las pestañas pertenecientes únicamente a las categorías/grupos seleccionados,
 * adjuntando `currentGroupName` y `currentCategoryId`.
 */
export function extractTabsFromSelectedCategories(index, selectedCategoryIds) {
  const selectedSet =
    selectedCategoryIds instanceof Set
      ? selectedCategoryIds
      : new Set(Array.isArray(selectedCategoryIds) ? selectedCategoryIds : []);

  const selectedCategories = (index?.categories || []).filter((c) => selectedSet.has(c.id));
  const tabs = [];

  for (const cat of selectedCategories) {
    for (const tab of cat.tabs || []) {
      tabs.push({
        ...tab,
        currentCategoryId: cat.id,
        currentGroupName: cat.name,
        currentIsChromeGroup: Boolean(cat.isChromeGroup),
      });
    }
  }

  return { selectedCategories, tabs };
}

/**
 * Construye una propuesta de re-análisis (diff de movimientos y renombres) únicamente
 * para los grupos/temas tildados por el usuario, sin afectar los grupos no seleccionados.
 *
 * @param {object} index Índice actual construido por buildTabIndex()
 * @param {string[] | Set<string>} selectedCategoryIds
 * @param {{
 *   customRules?: Array<object>,
 *   customTopics?: Array<object>,
 *   taxonomy?: Array<object>,
 *   aiOverrides?: Map<number, { categoryName: string, reason?: string }> | Record<string, any> | null,
 *   groupEdits?: Record<string, { name?: string, color?: string }>,
 * }} [options]
 */
export function buildReanalysisProposal(index, selectedCategoryIds, options = {}) {
  const {
    customRules = [],
    customTopics = [],
    taxonomy = null,
    aiOverrides = null,
    groupEdits = {},
  } = options;

  const effectiveTaxonomy = taxonomy || mergeTaxonomy(DEFAULT_TAXONOMY, customTopics);
  const { selectedCategories, tabs } = extractTabsFromSelectedCategories(index, selectedCategoryIds);

  const buckets = new Map();
  let movedTabsCount = 0;
  let stayedTabsCount = 0;

  for (const tab of tabs) {
    // Re-evaluar desde cero ignorando el Chrome Tab Group actual y asignaciones manuales previas
    let proposed = categorizeTab(tab, {
      customRules,
      taxonomy: effectiveTaxonomy,
      respectChromeTabGroups: false,
      manualTabAssignments: null,
    });

    const aiMatch =
      aiOverrides instanceof Map
        ? aiOverrides.get(tab.id) ?? aiOverrides.get(tab.url)
        : aiOverrides && typeof aiOverrides === 'object'
        ? aiOverrides[tab.id] ?? aiOverrides[tab.url]
        : null;

    if (aiMatch && aiMatch.categoryName) {
      const meta = resolveCategoryMeta(aiMatch.categoryName, effectiveTaxonomy, aiMatch.color || null);
      proposed = {
        ...meta,
        confidence: 0.98,
        score: 50,
        matchedBy: aiMatch.reason || 'Re-análisis IA',
        classifiedByAI: true,
      };
    }

    const baseGroupId = proposed.categoryId || slugify(proposed.categoryName);
    const edit = groupEdits[baseGroupId] || {};
    const finalName = String(edit.name || proposed.categoryName).trim() || proposed.categoryName;
    const finalColor = VALID_TAB_GROUP_COLORS.includes(edit.color)
      ? edit.color
      : proposed.tabGroupColor;
    const finalAccent = COLOR_ACCENTS[finalColor] || proposed.accentHex;

    const changed = normalizeText(tab.currentGroupName) !== normalizeText(finalName);
    if (changed) movedTabsCount += 1;
    else stayedTabsCount += 1;

    if (!buckets.has(baseGroupId)) {
      buckets.set(baseGroupId, {
        id: baseGroupId,
        name: finalName,
        suggestedName: proposed.categoryName,
        icon: proposed.icon || '🏷️',
        tabGroupColor: finalColor,
        accentHex: finalAccent,
        movedInCount: 0,
        stayedCount: 0,
        tabs: [],
      });
    }

    const bucket = buckets.get(baseGroupId);
    if (changed) bucket.movedInCount += 1;
    else bucket.stayedCount += 1;

    bucket.tabs.push({
      ...tab,
      fromCategoryName: tab.currentGroupName,
      toCategoryId: baseGroupId,
      toCategoryName: finalName,
      changed,
      reason: proposed.matchedBy,
    });
  }

  const proposedGroups = Array.from(buckets.values()).sort((a, b) => {
    if (a.id === 'otros' && b.id !== 'otros') return 1;
    if (b.id === 'otros' && a.id !== 'otros') return -1;
    if (b.tabs.length !== a.tabs.length) return b.tabs.length - a.tabs.length;
    return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
  });

  // Detectar si un único grupo seleccionado simplemente cambia de nombre manteniendo todas sus pestañas juntas
  const isPureRename =
    selectedCategories.length === 1 &&
    proposedGroups.length === 1 &&
    normalizeText(selectedCategories[0].name) !== normalizeText(proposedGroups[0].name);

  return {
    selectedCategories,
    proposedGroups,
    isPureRename,
    summary: {
      selectedGroupsCount: selectedCategories.length,
      totalTabs: tabs.length,
      movedTabsCount,
      stayedTabsCount,
      resultingGroupsCount: proposedGroups.length,
    },
  };
}
