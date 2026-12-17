import { VALID_TAB_GROUP_COLORS } from '../core/default-taxonomy.js';
import { isRestorableUrl } from '../core/saved-groups.js';
import { isOwnExtensionUrl } from '../core/url-utils.js';

/**
 * Obtiene todos los Chrome Tab Groups abiertos actualmente (ej. grupos manuales como "PERT").
 */
export async function getChromeTabGroups() {
  if (!chrome.tabGroups?.query) return [];
  try {
    const groups = await chrome.tabGroups.query({});
    return (groups || []).map((g) => ({
      id: g.id,
      title: g.title || '',
      color: g.color || 'grey',
      windowId: g.windowId,
      collapsed: Boolean(g.collapsed),
    }));
  } catch {
    return [];
  }
}

/**
 * Actualiza título y/o color de uno o más Chrome Tab Groups existentes.
 */
export async function updateChromeTabGroups(groupIds, { title, color }) {
  if (!chrome.tabGroups?.update) return 0;
  let updated = 0;
  for (const id of groupIds || []) {
    if (typeof id !== 'number') continue;
    const payload = {};
    if (typeof title === 'string') payload.title = title.trim();
    if (color && VALID_TAB_GROUP_COLORS.includes(color)) payload.color = color;
    if (Object.keys(payload).length === 0) continue;
    try {
      await chrome.tabGroups.update(id, payload);
      updated += 1;
    } catch {
      // El grupo puede haber sido cerrado
    }
  }
  return updated;
}

/**
 * Escanea todas las ventanas accesibles de Chrome y devuelve sus pestañas,
 * excluyendo las pestañas pertenecientes a la propia extensión TabIndex.
 */
export async function scanAllWindows() {
  const extensionId = chrome.runtime.id;
  const rawWindows = await chrome.windows.getAll({
    populate: true,
    windowTypes: ['normal', 'popup'],
  });

  const result = [];
  for (const win of rawWindows) {
    const filteredTabs = (win.tabs || []).filter((tab) => {
      const url = tab.url || tab.pendingUrl || '';
      return !isOwnExtensionUrl(url, extensionId);
    });
    if (filteredTabs.length > 0) {
      result.push({
        id: win.id,
        focused: Boolean(win.focused),
        incognito: Boolean(win.incognito),
        tabs: filteredTabs,
      });
    }
  }
  return result;
}

/**
 * Enfoca la ventana y activa la pestaña indicada.
 */
export async function focusTab(tabId, windowId) {
  if (typeof windowId === 'number') {
    await chrome.windows.update(windowId, { focused: true });
  }
  await chrome.tabs.update(tabId, { active: true });
}

/**
 * Cierra una o más pestañas por ID.
 */
export async function closeTabs(tabIds) {
  const validIds = (tabIds || []).filter((id) => typeof id === 'number');
  if (validIds.length === 0) return 0;
  await chrome.tabs.remove(validIds);
  return validIds.length;
}

/**
 * Agrupa las pestañas reales en Chrome Tab Groups por tema.
 *
 * @param {object} indexData
 * @param {{
 *   minTabsPerGroup?: number,
 *   preserveExistingGroups?: boolean,
 *   consolidateAcrossWindows?: boolean,
 *   categoryIds?: string[] | null,
 *   collapseGroups?: boolean,
 * }} [options]
 */
export async function groupTabsByCategory(indexData, options = {}) {
  const {
    minTabsPerGroup = 1,
    preserveExistingGroups = true,
    consolidateAcrossWindows = false,
    categoryIds = null,
    collapseGroups = false,
  } = options;

  const extensionId = chrome.runtime.id;
  const selectedCatSet =
    Array.isArray(categoryIds) && categoryIds.length > 0 ? new Set(categoryIds) : null;

  // Consultar estado actual en vivo para evitar errores con pestañas cerradas o movidas
  const liveTabs = await chrome.tabs.query({});
  const liveById = new Map();
  for (const t of liveTabs) {
    const url = t.url || t.pendingUrl || '';
    if (!isOwnExtensionUrl(url, extensionId)) {
      liveById.set(t.id, t);
    }
  }

  let skippedPinned = 0;
  let skippedAlreadyGrouped = 0;
  let groupsCreated = 0;
  let groupedTabs = 0;
  const affectedWindows = new Set();

  const targetCategories = (indexData.categories || []).filter(
    (cat) => !selectedCatSet || selectedCatSet.has(cat.id)
  );

  if (consolidateAcrossWindows) {
    // Consolidar cada tema en una sola ventana (separando normales e incógnito por regla de Chrome)
    for (const cat of targetCategories) {
      if (preserveExistingGroups && cat.isChromeGroup) {
        skippedAlreadyGrouped += (cat.tabs || []).length;
        continue;
      }

      const byIncognito = new Map(); // boolean -> liveTab[]
      for (const tab of cat.tabs || []) {
        const live = liveById.get(tab.id);
        if (!live) continue;
        if (live.pinned) {
          skippedPinned += 1;
          continue;
        }
        if (preserveExistingGroups && typeof live.groupId === 'number' && live.groupId !== -1) {
          skippedAlreadyGrouped += 1;
          continue;
        }
        const key = Boolean(live.incognito);
        if (!byIncognito.has(key)) byIncognito.set(key, []);
        byIncognito.get(key).push(live);
      }

      const color = VALID_TAB_GROUP_COLORS.includes(cat.tabGroupColor) ? cat.tabGroupColor : 'grey';

      for (const tabsInMode of byIncognito.values()) {
        if (tabsInMode.length < minTabsPerGroup) continue;

        // Elegir la ventana que ya tiene más pestañas de este tema para minimizar movimientos
        const countsByWin = new Map();
        for (const t of tabsInMode) {
          countsByWin.set(t.windowId, (countsByWin.get(t.windowId) || 0) + 1);
        }
        let targetWindowId = tabsInMode[0].windowId;
        let maxCount = 0;
        for (const [winId, count] of countsByWin.entries()) {
          if (count > maxCount) {
            maxCount = count;
            targetWindowId = winId;
          }
        }

        const toMove = tabsInMode
          .filter((t) => t.windowId !== targetWindowId)
          .map((t) => t.id);

        if (toMove.length > 0) {
          await chrome.tabs.move(toMove, { windowId: targetWindowId, index: -1 });
        }

        const tabIds = tabsInMode.map((t) => t.id);
        const groupId = await chrome.tabs.group({
          tabIds,
          createProperties: { windowId: targetWindowId },
        });
        await chrome.tabGroups.update(groupId, {
          title: cat.name,
          color,
          collapsed: Boolean(collapseGroups),
        });

        groupsCreated += 1;
        groupedTabs += tabIds.length;
        affectedWindows.add(targetWindowId);
      }
    }

    return {
      groupsCreated,
      groupedTabs,
      skippedPinned,
      skippedAlreadyGrouped,
      windowsAffected: affectedWindows.size,
    };
  }

  // Modo por ventana (no mueve pestañas entre ventanas)
  const byWindow = new Map();

  for (const cat of targetCategories) {
    if (preserveExistingGroups && cat.isChromeGroup) {
      skippedAlreadyGrouped += (cat.tabs || []).length;
      continue;
    }

    for (const tab of cat.tabs || []) {
      const live = liveById.get(tab.id);
      if (!live) continue;
      if (live.pinned) {
        skippedPinned += 1;
        continue;
      }
      if (preserveExistingGroups && typeof live.groupId === 'number' && live.groupId !== -1) {
        skippedAlreadyGrouped += 1;
        continue;
      }

      if (!byWindow.has(live.windowId)) {
        byWindow.set(live.windowId, new Map());
      }
      const winMap = byWindow.get(live.windowId);
      if (!winMap.has(cat.id)) {
        winMap.set(cat.id, {
          name: cat.name,
          color: VALID_TAB_GROUP_COLORS.includes(cat.tabGroupColor) ? cat.tabGroupColor : 'grey',
          tabIds: [],
        });
      }
      winMap.get(cat.id).tabIds.push(live.id);
    }
  }

  for (const [windowId, winMap] of byWindow.entries()) {
    for (const groupInfo of winMap.values()) {
      if (groupInfo.tabIds.length < minTabsPerGroup) continue;
      const groupId = await chrome.tabs.group({
        tabIds: groupInfo.tabIds,
        createProperties: { windowId },
      });
      await chrome.tabGroups.update(groupId, {
        title: groupInfo.name,
        color: groupInfo.color,
        collapsed: Boolean(collapseGroups),
      });
      groupsCreated += 1;
      groupedTabs += groupInfo.tabIds.length;
      affectedWindows.add(windowId);
    }
  }

  return {
    groupsCreated,
    groupedTabs,
    skippedPinned,
    skippedAlreadyGrouped,
    windowsAffected: affectedWindows.size,
  };
}

/**
 * Desagrupa todas las pestañas que actualmente pertenecen a algún Tab Group.
 */
export async function ungroupAllTabs() {
  const liveTabs = await chrome.tabs.query({});
  const groupedIds = liveTabs
    .filter((t) => typeof t.groupId === 'number' && t.groupId !== -1)
    .map((t) => t.id);
  if (groupedIds.length === 0) return 0;
  await chrome.tabs.ungroup(groupedIds);
  return groupedIds.length;
}

/**
 * Abre una URL en una pestaña nueva.
 */
export async function openUrl(url) {
  if (!url) return null;
  return chrome.tabs.create({ url, active: true });
}

/**
 * Abre un conjunto de URLs en una ventana nueva (útil para restaurar categorías desde un snapshot).
 */
export async function openUrlsInNewWindow(urls) {
  const valid = (urls || []).filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u));
  if (valid.length === 0) return null;
  return chrome.windows.create({ url: valid, focused: true });
}

/**
 * Verifica o solicita permiso de host opcional para llamadas de IA.
 */
export async function ensureHostPermission(originPattern) {
  if (!originPattern) return false;
  const hasPermission = await chrome.permissions.contains({ origins: [originPattern] });
  if (hasPermission) return true;
  return chrome.permissions.request({ origins: [originPattern] });
}

/**
 * Lee la memoria RAM física total y disponible del sistema (chrome.system.memory).
 */
export async function getSystemMemoryInfo() {
  if (!chrome.system?.memory?.getInfo) {
    return null;
  }
  try {
    const info = await chrome.system.memory.getInfo();
    const totalBytes = Number(info.capacity || 0);
    const availableBytes = Number(info.availableCapacity || 0);
    const usedBytes = Math.max(0, totalBytes - availableBytes);
    const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;
    return {
      totalBytes,
      availableBytes,
      usedBytes,
      usedPercent,
    };
  } catch {
    return null;
  }
}

/**
 * Hiberna (descarta de memoria RAM sin cerrar) las pestañas indicadas usando chrome.tabs.discard().
 * Omite pestañas activas, ya hibernadas, propias de TabIndex y (por defecto) fijadas o con audio.
 */
export async function discardTabs(tabIds, options = {}) {
  const { skipPinned = true, skipAudible = true } = options;
  const idSet = new Set((tabIds || []).filter((id) => typeof id === 'number'));
  if (idSet.size === 0) return { discardedCount: 0, skippedCount: 0 };

  const extensionId = chrome.runtime.id;
  const liveTabs = await chrome.tabs.query({});
  let discardedCount = 0;
  let skippedCount = 0;

  for (const tab of liveTabs) {
    if (!idSet.has(tab.id)) continue;
    const url = tab.url || tab.pendingUrl || '';
    if (
      isOwnExtensionUrl(url, extensionId) ||
      tab.active ||
      tab.discarded ||
      (skipPinned && tab.pinned) ||
      (skipAudible && tab.audible)
    ) {
      skippedCount += 1;
      continue;
    }

    try {
      await chrome.tabs.discard(tab.id);
      discardedCount += 1;
    } catch {
      skippedCount += 1;
    }
  }

  return { discardedCount, skippedCount };
}

/**
 * Cierra un conjunto de pestañas de forma segura, respetando opcionalmente pestañas fijadas
 * y excluyendo siempre las pestañas propias de TabIndex.
 */
export async function closeTabsSafely(tabIds, options = {}) {
  const { skipPinned = true, skipActive = false } = options;
  const idSet = new Set((tabIds || []).filter((id) => typeof id === 'number'));
  if (idSet.size === 0) return { closedCount: 0, skippedCount: 0 };

  const extensionId = chrome.runtime.id;
  const liveTabs = await chrome.tabs.query({});
  const toClose = [];
  let skippedCount = 0;

  for (const tab of liveTabs) {
    if (!idSet.has(tab.id)) continue;
    const url = tab.url || tab.pendingUrl || '';
    if (
      isOwnExtensionUrl(url, extensionId) ||
      (skipPinned && tab.pinned) ||
      (skipActive && tab.active)
    ) {
      skippedCount += 1;
      continue;
    }
    toClose.push(tab.id);
  }

  if (toClose.length > 0) {
    await chrome.tabs.remove(toClose);
  }

  return { closedCount: toClose.length, skippedCount };
}

/**
 * Ejecuta un plan de reorganización de ventanas en Chrome:
 * crea las ventanas planificadas adoptando las pestañas existentes (sin dejar pestañas vacías),
 * mueve las pestañas en orden por tema y opcionalmente crea Chrome Tab Groups con nombre y color.
 *
 * @param {object} plan Resultado de buildWindowPlan()
 * @param {{ createTabGroups?: boolean, collapseGroups?: boolean, skipPinned?: boolean }} [options]
 */
export async function applyWindowPlan(plan, options = {}) {
  const {
    createTabGroups = true,
    collapseGroups = false,
    skipPinned = true,
  } = options;

  const extensionId = chrome.runtime.id;
  const liveTabs = await chrome.tabs.query({});
  const liveById = new Map();
  for (const t of liveTabs) {
    const url = t.url || t.pendingUrl || '';
    if (!isOwnExtensionUrl(url, extensionId)) {
      liveById.set(t.id, t);
    }
  }

  let windowsCreated = 0;
  let tabsMoved = 0;
  let groupsCreated = 0;
  let skippedPinned = 0;
  let skippedIncognito = 0;
  const movedDedupKeys = [];

  for (const plannedWin of plan?.windows || []) {
    const catBatches = [];
    const allWindowTabIds = [];

    for (const cat of plannedWin.categories || []) {
      const catTabIds = [];
      for (const tab of cat.tabs || []) {
        const live = liveById.get(tab.id);
        if (!live) continue;
        if (live.incognito) {
          skippedIncognito += 1;
          continue;
        }
        if (skipPinned && live.pinned) {
          skippedPinned += 1;
          continue;
        }
        catTabIds.push(live.id);
        allWindowTabIds.push(live.id);
        if (tab.dedupKey) movedDedupKeys.push(tab.dedupKey);
      }

      if (catTabIds.length > 0) {
        catBatches.push({
          name: cat.name,
          color: VALID_TAB_GROUP_COLORS.includes(cat.tabGroupColor) ? cat.tabGroupColor : 'grey',
          tabIds: catTabIds,
        });
      }
    }

    if (allWindowTabIds.length === 0) continue;

    // Adoptar la primera pestaña directamente en la ventana nueva (evita pestaña en blanco)
    const firstTabId = allWindowTabIds[0];
    const restTabIds = allWindowTabIds.slice(1);
    const createdWin = await chrome.windows.create({
      tabId: firstTabId,
      focused: false,
    });
    windowsCreated += 1;
    tabsMoved += 1;

    if (restTabIds.length > 0) {
      await chrome.tabs.move(restTabIds, {
        windowId: createdWin.id,
        index: -1,
      });
      tabsMoved += restTabIds.length;
    }

    if (createTabGroups) {
      for (const batch of catBatches) {
        const groupableIds = batch.tabIds.filter((id) => !liveById.get(id)?.pinned);
        if (groupableIds.length === 0) continue;
        try {
          const groupId = await chrome.tabs.group({
            tabIds: groupableIds,
            createProperties: { windowId: createdWin.id },
          });
          await chrome.tabGroups.update(groupId, {
            title: batch.name,
            color: batch.color,
            collapsed: Boolean(collapseGroups),
          });
          groupsCreated += 1;
        } catch {
          // Continuar con el resto de grupos si alguna pestaña cambió durante la operación
        }
      }
    } else {
      try {
        await chrome.tabs.ungroup(allWindowTabIds);
      } catch {
        // Ignorar si ya estaban desagrupadas
      }
    }
  }

  return {
    windowsCreated,
    tabsMoved,
    groupsCreated,
    skippedPinned,
    skippedIncognito,
    movedDedupKeys,
  };
}

/**
 * Restaura un grupo guardado abriendo todas sus pestañas y agrupándolas automáticamente
 * en un Chrome Tab Group con su nombre y color originales (en la ventana actual o en ventana nueva).
 */
export async function restoreSavedGroup(savedGroup, options = {}) {
  const {
    inNewWindow = false,
    createTabGroup = true,
    collapsed = false,
  } = options;

  const urls = (savedGroup?.tabs || [])
    .map((t) => (t.url || '').trim())
    .filter((u) => isRestorableUrl(u));

  if (urls.length === 0) {
    throw new Error('Este grupo guardado no tiene URLs válidas para restaurar.');
  }

  const color = VALID_TAB_GROUP_COLORS.includes(savedGroup.tabGroupColor)
    ? savedGroup.tabGroupColor
    : 'blue';

  let targetWindowId;
  let tabIds = [];

  if (inNewWindow) {
    const win = await chrome.windows.create({ url: urls, focused: true });
    targetWindowId = win.id;
    tabIds = (win.tabs || []).map((t) => t.id).filter((id) => typeof id === 'number');
    if (tabIds.length === 0) {
      const queried = await chrome.tabs.query({ windowId: win.id });
      tabIds = queried.map((t) => t.id);
    }
  } else {
    const currentWin = await chrome.windows.getCurrent();
    targetWindowId = currentWin.id;
    for (const url of urls) {
      const created = await chrome.tabs.create({
        windowId: targetWindowId,
        url,
        active: false,
      });
      if (typeof created.id === 'number') {
        tabIds.push(created.id);
      }
    }
  }

  let groupId = null;
  if (createTabGroup && tabIds.length > 0) {
    groupId = await chrome.tabs.group({
      tabIds,
      createProperties: { windowId: targetWindowId },
    });
    await chrome.tabGroups.update(groupId, {
      title: savedGroup.name || 'Grupo restaurado',
      color,
      collapsed: Boolean(collapsed),
    });
  }

  return {
    restoredCount: tabIds.length,
    windowId: targetWindowId,
    groupId,
  };
}

/**
 * Aplica una propuesta de re-análisis directamente sobre los Chrome Tab Groups,
 * afectando ÚNICAMENTE a las pestañas de los grupos seleccionados (los no tildados no se tocan).
 * Reutiliza automáticamente cualquier Chrome Tab Group existente con el mismo nombre en la ventana destino.
 *
 * @param {Array<{ name: string, tabGroupColor: string, tabs: Array<object> }>} proposedGroups
 * @param {{ consolidateAcrossWindows?: boolean, collapseGroups?: boolean, skipPinned?: boolean }} [options]
 */
export async function applyReanalysisInChrome(proposedGroups = [], options = {}) {
  const {
    consolidateAcrossWindows = false,
    collapseGroups = false,
    skipPinned = true,
  } = options;

  const extensionId = chrome.runtime.id;
  const [liveTabs, existingGroups] = await Promise.all([
    chrome.tabs.query({}),
    getChromeTabGroups(),
  ]);

  const liveById = new Map();
  const windowIncognitoMap = new Map();
  for (const t of liveTabs) {
    windowIncognitoMap.set(t.windowId, Boolean(t.incognito));
    const url = t.url || t.pendingUrl || '';
    if (!isOwnExtensionUrl(url, extensionId)) {
      liveById.set(t.id, t);
    }
  }

  // Mapa mutable de grupos existentes por ventana y título en minúsculas para evitar duplicar grupos
  const existingByWinAndTitle = new Map();
  const keyFor = (winId, title) => `${winId}::${String(title || '').trim().toLowerCase()}`;
  for (const g of existingGroups) {
    if (g.title && g.title.trim()) {
      existingByWinAndTitle.set(keyFor(g.windowId, g.title), g.id);
    }
  }

  let groupsAffected = 0;
  let tabsProcessed = 0;
  let skippedPinned = 0;
  const movedDedupKeys = [];

  async function assignToGroupInWindow(windowId, tabIds, groupName, color) {
    if (tabIds.length === 0) return;
    const validColor = VALID_TAB_GROUP_COLORS.includes(color) ? color : 'grey';
    const lookupKey = keyFor(windowId, groupName);
    const existingGroupId = existingByWinAndTitle.get(lookupKey);

    let groupId;
    if (typeof existingGroupId === 'number') {
      try {
        groupId = await chrome.tabs.group({ groupId: existingGroupId, tabIds });
      } catch {
        // Si el grupo previo desapareció al vaciarse sus pestañas, creamos uno nuevo
        groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
      }
    } else {
      groupId = await chrome.tabs.group({ tabIds, createProperties: { windowId } });
    }

    await chrome.tabGroups.update(groupId, {
      title: groupName,
      color: validColor,
      collapsed: Boolean(collapseGroups),
    });

    existingByWinAndTitle.set(lookupKey, groupId);
    groupsAffected += 1;
    tabsProcessed += tabIds.length;
  }

  for (const group of proposedGroups) {
    const groupName = String(group.name || '').trim() || 'Sin nombre';
    const color = group.tabGroupColor || 'grey';
    const eligibleLiveTabs = [];

    for (const tab of group.tabs || []) {
      const live = liveById.get(tab.id);
      if (!live) continue;
      if (skipPinned && live.pinned) {
        skippedPinned += 1;
        continue;
      }
      eligibleLiveTabs.push(live);
      if (tab.dedupKey) movedDedupKeys.push(tab.dedupKey);
    }

    if (eligibleLiveTabs.length === 0) continue;

    if (consolidateAcrossWindows) {
      // Separar normal vs incógnito para respetar límites de Chrome
      const byIncognito = new Map();
      for (const live of eligibleLiveTabs) {
        const inc = Boolean(live.incognito);
        if (!byIncognito.has(inc)) byIncognito.set(inc, []);
        byIncognito.get(inc).push(live);
      }

      for (const [isIncognito, tabsInMode] of byIncognito.entries()) {
        // 1) Preferir una ventana que ya tenga un grupo con ese mismo nombre
        let targetWindowId = null;
        for (const g of existingGroups) {
          if (
            g.title &&
            g.title.trim().toLowerCase() === groupName.toLowerCase() &&
            Boolean(windowIncognitoMap.get(g.windowId)) === isIncognito
          ) {
            targetWindowId = g.windowId;
            break;
          }
        }

        // 2) Si no existe, elegir la ventana que ya concentra más pestañas de este grupo
        if (targetWindowId == null) {
          const counts = new Map();
          for (const t of tabsInMode) {
            counts.set(t.windowId, (counts.get(t.windowId) || 0) + 1);
          }
          let maxCount = 0;
          for (const [winId, count] of counts.entries()) {
            if (count > maxCount) {
              maxCount = count;
              targetWindowId = winId;
            }
          }
        }

        const toMove = tabsInMode.filter((t) => t.windowId !== targetWindowId).map((t) => t.id);
        if (toMove.length > 0) {
          await chrome.tabs.move(toMove, { windowId: targetWindowId, index: -1 });
        }

        const tabIds = tabsInMode.map((t) => t.id);
        await assignToGroupInWindow(targetWindowId, tabIds, groupName, color);
      }
    } else {
      // Modo por ventana (no mueve pestañas entre ventanas)
      const byWin = new Map();
      for (const live of eligibleLiveTabs) {
        if (!byWin.has(live.windowId)) byWin.set(live.windowId, []);
        byWin.get(live.windowId).push(live.id);
      }

      for (const [winId, tabIds] of byWin.entries()) {
        await assignToGroupInWindow(winId, tabIds, groupName, color);
      }
    }
  }

  return {
    groupsAffected,
    tabsProcessed,
    skippedPinned,
    movedDedupKeys,
  };
}
