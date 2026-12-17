/**
 * Planificador puro para reorganizar temas/grupos de pestañas en ventanas de Chrome.
 */

const MIN_WINDOWS = 1;
const MAX_WINDOWS = 12;

export function clampWindowCount(count) {
  const n = Number.parseInt(count, 10);
  if (!Number.isFinite(n)) return 2;
  return Math.max(MIN_WINDOWS, Math.min(MAX_WINDOWS, n));
}

/**
 * Genera asignaciones equilibradas `{ [categoryId]: windowIndex }` distribuyendo
 * primero los temas con más pestañas hacia la ventana con menor carga (algoritmo greedy LPT).
 */
export function buildBalancedAssignments(categories = [], windowCount = 2, skipCategoryIds = []) {
  const count = clampWindowCount(windowCount);
  const skipSet = new Set(skipCategoryIds || []);
  const loads = new Array(count).fill(0);
  const assignments = {};

  const active = (categories || [])
    .filter((cat) => (cat.tabs?.length || 0) > 0)
    .map((cat) => ({ id: cat.id, size: cat.tabs.length }));

  for (const item of active) {
    if (skipSet.has(item.id)) {
      assignments[item.id] = 'skip';
    }
  }

  const toDistribute = active
    .filter((item) => !skipSet.has(item.id))
    .sort((a, b) => b.size - a.size);

  for (const item of toDistribute) {
    let minIdx = 0;
    for (let i = 1; i < count; i += 1) {
      if (loads[i] < loads[minIdx]) minIdx = i;
    }
    assignments[item.id] = minIdx;
    loads[minIdx] += item.size;
  }

  return assignments;
}

/**
 * Construye el plan estructurado de ventanas y temas a aplicar en Chrome.
 *
 * @param {Array<object>} categories
 * @param {{
 *   mode?: 'custom-count' | 'one-per-topic' | 'single-window',
 *   windowCount?: number,
 *   windowNames?: string[],
 *   assignments?: Record<string, number | 'skip'>,
 *   selectedCategoryIds?: string[] | Set<string> | null,
 * }} [options]
 */
export function buildWindowPlan(categories = [], options = {}) {
  const {
    mode = 'custom-count',
    windowCount = 2,
    windowNames = [],
    assignments = null,
    selectedCategoryIds = null,
  } = options;

  const nonEmptyCategories = (categories || []).filter((cat) => (cat.tabs?.length || 0) > 0);
  const selectedSet =
    selectedCategoryIds instanceof Set
      ? selectedCategoryIds
      : Array.isArray(selectedCategoryIds)
      ? new Set(selectedCategoryIds)
      : null;

  const windows = [];
  const skippedCategories = [];

  if (mode === 'one-per-topic') {
    let winIdx = 0;
    for (const cat of nonEmptyCategories) {
      if (selectedSet && !selectedSet.has(cat.id)) {
        skippedCategories.push(cat);
        continue;
      }
      windows.push({
        index: winIdx,
        name: cat.name,
        categories: [cat],
        totalTabs: cat.tabs.length,
      });
      winIdx += 1;
    }
  } else if (mode === 'single-window') {
    const included = [];
    for (const cat of nonEmptyCategories) {
      if (selectedSet && !selectedSet.has(cat.id)) {
        skippedCategories.push(cat);
      } else {
        included.push(cat);
      }
    }
    if (included.length > 0) {
      windows.push({
        index: 0,
        name: windowNames[0]?.trim() || 'Ventana Unificada',
        categories: included,
        totalTabs: included.reduce((acc, c) => acc + c.tabs.length, 0),
      });
    }
  } else {
    // mode === 'custom-count'
    const count = clampWindowCount(windowCount);
    const buckets = Array.from({ length: count }, (_, idx) => ({
      index: idx,
      name: (windowNames[idx] || '').trim() || `Ventana ${idx + 1}`,
      categories: [],
      totalTabs: 0,
    }));

    const explicit = assignments && typeof assignments === 'object' ? assignments : {};
    const unassigned = [];

    for (const cat of nonEmptyCategories) {
      const target = explicit[cat.id];
      if (target === 'skip') {
        skippedCategories.push(cat);
      } else if (typeof target === 'number' && target >= 0 && target < count) {
        buckets[target].categories.push(cat);
        buckets[target].totalTabs += cat.tabs.length;
      } else {
        unassigned.push(cat);
      }
    }

    // Auto-balancear cualquier categoría no asignada aún
    unassigned.sort((a, b) => b.tabs.length - a.tabs.length);
    for (const cat of unassigned) {
      let minIdx = 0;
      for (let i = 1; i < count; i += 1) {
        if (buckets[i].totalTabs < buckets[minIdx].totalTabs) minIdx = i;
      }
      buckets[minIdx].categories.push(cat);
      buckets[minIdx].totalTabs += cat.tabs.length;
    }

    windows.push(...buckets);
  }

  const activeWindows = windows.filter((w) => w.categories.length > 0);
  const totalTabs = activeWindows.reduce((acc, w) => acc + w.totalTabs, 0);

  return {
    mode,
    windows,
    activeWindows,
    skippedCategories,
    totalWindows: activeWindows.length,
    totalTabs,
  };
}

/**
 * Calcula un resumen exacto previo a ejecutar el plan en Chrome
 * (descontando pestañas fijadas e incógnito que no se moverán).
 */
export function summarizeWindowPlan(plan, options = {}) {
  const { skipPinned = true } = options;

  let plannedWindowsCount = 0;
  let movableTabsCount = 0;
  let groupsToCreateCount = 0;
  let skippedPinnedCount = 0;
  let skippedIncognitoCount = 0;

  for (const win of plan?.windows || []) {
    let winMovable = 0;
    for (const cat of win.categories || []) {
      let catMovable = 0;
      for (const tab of cat.tabs || []) {
        if (tab.windowIncognito) {
          skippedIncognitoCount += 1;
          continue;
        }
        if (skipPinned && tab.pinned) {
          skippedPinnedCount += 1;
          continue;
        }
        catMovable += 1;
        winMovable += 1;
        movableTabsCount += 1;
      }
      if (catMovable > 0) {
        groupsToCreateCount += 1;
      }
    }
    if (winMovable > 0) {
      plannedWindowsCount += 1;
    }
  }

  const untouchedCategoriesCount = (plan?.skippedCategories || []).length;
  const untouchedTabsCount = (plan?.skippedCategories || []).reduce(
    (acc, c) => acc + (c.tabs?.length || 0),
    0
  );

  return {
    plannedWindowsCount,
    movableTabsCount,
    groupsToCreateCount,
    skippedPinnedCount,
    skippedIncognitoCount,
    untouchedCategoriesCount,
    untouchedTabsCount,
  };
}
