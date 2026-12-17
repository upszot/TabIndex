import { VALID_TAB_GROUP_COLORS } from '../core/default-taxonomy.js';
import { isOwnExtensionUrl } from '../core/url-utils.js';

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
 * Agrupa las pestañas reales en Chrome Tab Groups por categoría dentro de cada ventana.
 * Omite pestañas fijadas (pinned) y verifica que cada pestaña siga viva antes de agrupar.
 */
export async function groupTabsByCategory(indexData, options = {}) {
  const { minTabsPerGroup = 1 } = options;
  const extensionId = chrome.runtime.id;

  // Consultar estado actual en vivo para evitar errores con pestañas cerradas o movidas
  const liveTabs = await chrome.tabs.query({});
  const liveById = new Map();
  for (const t of liveTabs) {
    const url = t.url || t.pendingUrl || '';
    if (!isOwnExtensionUrl(url, extensionId)) {
      liveById.set(t.id, t);
    }
  }

  // Agrupar por (windowId -> categoryId -> { meta, tabIds })
  const byWindow = new Map();
  let skippedPinned = 0;

  for (const cat of indexData.categories || []) {
    for (const tab of cat.tabs || []) {
      const live = liveById.get(tab.id);
      if (!live) continue;
      if (live.pinned) {
        skippedPinned += 1;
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

  let groupsCreated = 0;
  let groupedTabs = 0;
  const affectedWindows = new Set();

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
        collapsed: false,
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
