/**
 * Gestión persistente en chrome.storage.local para reglas personalizadas,
 * snapshots históricos, configuración de IA y preferencias de interfaz.
 */

import { createSavedGroupRecord } from '../core/saved-groups.js';
import { normalizeUrlForDedup, slugify } from '../core/url-utils.js';

const STORAGE_KEYS = {
  CUSTOM_RULES: 'tabindex_custom_rules',
  CUSTOM_TOPICS: 'tabindex_custom_topics',
  MANUAL_ASSIGNMENTS: 'tabindex_manual_assignments',
  WINDOW_LAYOUTS: 'tabindex_window_layouts',
  SAVED_GROUPS: 'tabindex_saved_groups',
  SNAPSHOTS: 'tabindex_snapshots',
  AI_CONFIG: 'tabindex_ai_config',
  PREFERENCES: 'tabindex_preferences',
  READ_LATER: 'tabindex_read_later',
};

const MAX_SNAPSHOTS = 50;
const MAX_READ_LATER = 1000;
const MAX_SAVED_GROUPS = 150;

export const DEFAULT_AI_CONFIG = {
  provider: 'gemini',
  model: 'gemini-2.5-flash',
  apiKey: '',
  stripQuery: true,
  includeInternal: false,
};

export const DEFAULT_PREFERENCES = {
  theme: 'system', // 'system' | 'light' | 'dark'
  sortCategoriesBy: 'count', // 'count' | 'alpha'
  dedupMode: 'normalized', // 'normalized' | 'exact'
  ignoreHash: true,
  bookmarkMode: 'merge', // 'merge' | 'dated'
  bookmarkRootName: 'TabIndex',
  syncChromeReadingList: false,
  respectChromeTabGroups: true,
  groupPreserveExisting: true,
  groupConsolidateWindows: false,
};

function generateId(prefix) {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return `${prefix}_${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// --- Reglas personalizadas ---

export async function getCustomRules() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.CUSTOM_RULES);
  return Array.isArray(data[STORAGE_KEYS.CUSTOM_RULES]) ? data[STORAGE_KEYS.CUSTOM_RULES] : [];
}

export async function saveCustomRules(rules) {
  await chrome.storage.local.set({ [STORAGE_KEYS.CUSTOM_RULES]: rules });
  return rules;
}

export async function addCustomRule(ruleInput) {
  const rules = await getCustomRules();
  const newRule = {
    id: generateId('rule'),
    enabled: true,
    matchType: ruleInput.matchType || 'domain',
    pattern: String(ruleInput.pattern || '').trim(),
    categoryName: String(ruleInput.categoryName || '').trim(),
    color: ruleInput.color || null,
    createdAt: new Date().toISOString(),
  };
  const updated = [newRule, ...rules];
  await saveCustomRules(updated);
  return newRule;
}

export async function deleteCustomRule(ruleId) {
  const rules = await getCustomRules();
  const updated = rules.filter((r) => r.id !== ruleId);
  await saveCustomRules(updated);
  return updated;
}

export async function toggleCustomRule(ruleId) {
  const rules = await getCustomRules();
  const updated = rules.map((r) => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r));
  await saveCustomRules(updated);
  return updated;
}

// --- Snapshots ---

export async function getSnapshots() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SNAPSHOTS);
  return Array.isArray(data[STORAGE_KEYS.SNAPSHOTS]) ? data[STORAGE_KEYS.SNAPSHOTS] : [];
}

export async function saveSnapshot(indexData, customName = '') {
  const snapshots = await getSnapshots();
  const now = new Date();
  const defaultName = `Sesión ${new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(now)}`;

  const snapshot = {
    id: generateId('snap'),
    name: (customName || '').trim() || defaultName,
    createdAt: now.toISOString(),
    index: {
      generatedAt: indexData.generatedAt,
      dedupMode: indexData.dedupMode,
      summary: indexData.summary,
      windows: indexData.windows,
      categories: indexData.categories,
      duplicates: indexData.duplicates,
    },
  };

  const updated = [snapshot, ...snapshots].slice(0, MAX_SNAPSHOTS);
  await chrome.storage.local.set({ [STORAGE_KEYS.SNAPSHOTS]: updated });
  return snapshot;
}

export async function deleteSnapshot(snapshotId) {
  const snapshots = await getSnapshots();
  const updated = snapshots.filter((s) => s.id !== snapshotId);
  await chrome.storage.local.set({ [STORAGE_KEYS.SNAPSHOTS]: updated });
  return updated;
}

export async function renameSnapshot(snapshotId, newName) {
  const trimmed = String(newName || '').trim();
  if (!trimmed) return getSnapshots();
  const snapshots = await getSnapshots();
  const updated = snapshots.map((s) => (s.id === snapshotId ? { ...s, name: trimmed } : s));
  await chrome.storage.local.set({ [STORAGE_KEYS.SNAPSHOTS]: updated });
  return updated;
}

// --- Configuración de IA ---

export async function getAIConfig() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.AI_CONFIG);
  return { ...DEFAULT_AI_CONFIG, ...(data[STORAGE_KEYS.AI_CONFIG] || {}) };
}

export async function saveAIConfig(config) {
  const merged = { ...DEFAULT_AI_CONFIG, ...config };
  await chrome.storage.local.set({ [STORAGE_KEYS.AI_CONFIG]: merged });
  return merged;
}

// --- Preferencias ---

export async function getPreferences() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.PREFERENCES);
  return { ...DEFAULT_PREFERENCES, ...(data[STORAGE_KEYS.PREFERENCES] || {}) };
}

export async function savePreferences(partialPrefs) {
  const current = await getPreferences();
  const merged = { ...current, ...partialPrefs };
  await chrome.storage.local.set({ [STORAGE_KEYS.PREFERENCES]: merged });
  return merged;
}

// --- Bandeja "Leer más tarde" ---

export async function getReadLaterItems() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.READ_LATER);
  return Array.isArray(data[STORAGE_KEYS.READ_LATER]) ? data[STORAGE_KEYS.READ_LATER] : [];
}

/**
 * Agrega una o más pestañas a la bandeja "Leer más tarde", deduplicando por URL normalizada.
 */
export async function addTabsToReadLater(tabs) {
  const existing = await getReadLaterItems();
  const existingByKey = new Map(existing.map((item) => [item.dedupKey, item]));
  const now = new Date().toISOString();

  let addedCount = 0;
  let skippedDuplicateCount = 0;
  const newItems = [];

  for (const tab of tabs || []) {
    const url = (tab.url || '').trim();
    if (!url || !/^https?:\/\//i.test(url)) continue;
    const dedupKey = tab.dedupKey || normalizeUrlForDedup(url);

    if (existingByKey.has(dedupKey)) {
      // Si ya existía pero estaba marcado como leído, lo reactivamos como pendiente
      const prev = existingByKey.get(dedupKey);
      if (prev.read) {
        prev.read = false;
        prev.readAt = null;
        prev.savedAt = now;
        addedCount += 1;
      } else {
        skippedDuplicateCount += 1;
      }
      continue;
    }

    const cat = tab.category || {};
    const entry = {
      id: generateId('rl'),
      title: (tab.title || url).trim(),
      url,
      dedupKey,
      cleanHostname: tab.cleanHostname || '',
      favIconUrl: tab.favIconUrl || '',
      categoryId: cat.categoryId || tab.categoryId || 'otros',
      categoryName: cat.categoryName || tab.categoryName || 'Otros / Sin Clasificar',
      categoryIcon: cat.icon || tab.categoryIcon || '📁',
      categoryAccentHex: cat.accentHex || tab.categoryAccentHex || '#64748b',
      savedAt: now,
      read: false,
      readAt: null,
    };
    existingByKey.set(dedupKey, entry);
    newItems.push(entry);
    addedCount += 1;
  }

  const updated = [...newItems, ...existing].slice(0, MAX_READ_LATER);
  await chrome.storage.local.set({ [STORAGE_KEYS.READ_LATER]: updated });

  return {
    items: updated,
    addedCount,
    skippedDuplicateCount,
  };
}

export async function setReadLaterStatus(itemId, isRead) {
  const items = await getReadLaterItems();
  const now = new Date().toISOString();
  const updated = items.map((item) =>
    item.id === itemId ? { ...item, read: Boolean(isRead), readAt: isRead ? now : null } : item
  );
  await chrome.storage.local.set({ [STORAGE_KEYS.READ_LATER]: updated });
  return updated;
}

export async function deleteReadLaterItem(itemId) {
  const items = await getReadLaterItems();
  const updated = items.filter((item) => item.id !== itemId);
  await chrome.storage.local.set({ [STORAGE_KEYS.READ_LATER]: updated });
  return updated;
}

export async function clearReadLaterReadItems() {
  const items = await getReadLaterItems();
  const updated = items.filter((item) => !item.read);
  await chrome.storage.local.set({ [STORAGE_KEYS.READ_LATER]: updated });
  return updated;
}

// --- Temas personalizados / editados ---

export async function getCustomTopics() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.CUSTOM_TOPICS);
  return Array.isArray(data[STORAGE_KEYS.CUSTOM_TOPICS]) ? data[STORAGE_KEYS.CUSTOM_TOPICS] : [];
}

function parseCommaList(value) {
  if (Array.isArray(value)) return value.map((s) => String(s).trim()).filter(Boolean);
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Crea o actualiza un tema (puede ser un tema nuevo personalizado o una edición de uno por defecto).
 */
export async function upsertCustomTopic(topicInput) {
  const topics = await getCustomTopics();
  const name = String(topicInput.name || '').trim();
  if (!name) throw new Error('El nombre del tema es obligatorio.');

  const id = String(topicInput.id || '').trim() || slugify(name);
  const record = {
    id,
    name,
    icon: String(topicInput.icon || '🏷️').trim() || '🏷️',
    tabGroupColor: topicInput.tabGroupColor || 'blue',
    domains: parseCommaList(topicInput.domains),
    titleKeywords: parseCommaList(topicInput.titleKeywords),
    updatedAt: new Date().toISOString(),
  };

  const idx = topics.findIndex((t) => t.id === id);
  const updated = idx >= 0 ? topics.map((t, i) => (i === idx ? record : t)) : [record, ...topics];
  await chrome.storage.local.set({ [STORAGE_KEYS.CUSTOM_TOPICS]: updated });
  return updated;
}

export async function deleteCustomTopic(topicId) {
  const topics = await getCustomTopics();
  const updated = topics.filter((t) => t.id !== topicId);
  await chrome.storage.local.set({ [STORAGE_KEYS.CUSTOM_TOPICS]: updated });
  return updated;
}

// --- Reasignaciones manuales de pestañas (por URL normalizada) ---

export async function getManualTabAssignments() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.MANUAL_ASSIGNMENTS);
  const map = data[STORAGE_KEYS.MANUAL_ASSIGNMENTS];
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
}

export async function setManualTabAssignment(dedupKey, categoryNameOrObj) {
  if (!dedupKey) return getManualTabAssignments();
  const current = await getManualTabAssignments();
  const updated = {
    ...current,
    [dedupKey]:
      typeof categoryNameOrObj === 'string'
        ? { categoryName: categoryNameOrObj.trim() }
        : categoryNameOrObj,
  };
  await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_ASSIGNMENTS]: updated });
  return updated;
}

export async function removeManualTabAssignment(dedupKey) {
  const current = await getManualTabAssignments();
  if (!(dedupKey in current)) return current;
  const updated = { ...current };
  delete updated[dedupKey];
  await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_ASSIGNMENTS]: updated });
  return updated;
}

export async function removeManualTabAssignments(dedupKeys = []) {
  const current = await getManualTabAssignments();
  let changed = false;
  const updated = { ...current };
  for (const key of dedupKeys) {
    if (key in updated) {
      delete updated[key];
      changed = true;
    }
  }
  if (!changed) return current;
  await chrome.storage.local.set({ [STORAGE_KEYS.MANUAL_ASSIGNMENTS]: updated });
  return updated;
}

// --- Plantillas guardadas de distribución de ventanas ---

export async function getWindowLayouts() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.WINDOW_LAYOUTS);
  return Array.isArray(data[STORAGE_KEYS.WINDOW_LAYOUTS]) ? data[STORAGE_KEYS.WINDOW_LAYOUTS] : [];
}

export async function saveWindowLayout(layoutInput) {
  const layouts = await getWindowLayouts();
  const name = String(layoutInput.name || '').trim() || `Plantilla ${layouts.length + 1}`;
  const entry = {
    id: generateId('layout'),
    name,
    mode: layoutInput.mode || 'custom-count',
    windowCount: Number(layoutInput.windowCount || 2),
    windowNames: Array.isArray(layoutInput.windowNames) ? layoutInput.windowNames : [],
    assignments: layoutInput.assignments && typeof layoutInput.assignments === 'object' ? layoutInput.assignments : {},
    selectedCategoryIds: Array.isArray(layoutInput.selectedCategoryIds)
      ? layoutInput.selectedCategoryIds
      : [],
    createdAt: new Date().toISOString(),
  };

  const updated = [entry, ...layouts.filter((l) => l.name.toLowerCase() !== name.toLowerCase())].slice(0, 20);
  await chrome.storage.local.set({ [STORAGE_KEYS.WINDOW_LAYOUTS]: updated });
  return { layout: entry, layouts: updated };
}

export async function deleteWindowLayout(layoutId) {
  const layouts = await getWindowLayouts();
  const updated = layouts.filter((l) => l.id !== layoutId);
  await chrome.storage.local.set({ [STORAGE_KEYS.WINDOW_LAYOUTS]: updated });
  return updated;
}

// --- Grupos guardados (archivar, cerrar y restaurar como Tab Group) ---

export async function getSavedGroups() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SAVED_GROUPS);
  return Array.isArray(data[STORAGE_KEYS.SAVED_GROUPS]) ? data[STORAGE_KEYS.SAVED_GROUPS] : [];
}

export async function saveArchivedGroup(category, options = {}) {
  const existing = await getSavedGroups();
  const { record, sourceTabIds, skippedUnsupportedCount } = createSavedGroupRecord(category, {
    ...options,
    id: generateId('grp'),
  });
  if (record.tabs.length === 0) {
    throw new Error('Este grupo no contiene URLs restaurables (http/https/file) para guardar.');
  }

  const updated = [record, ...existing].slice(0, MAX_SAVED_GROUPS);
  await chrome.storage.local.set({ [STORAGE_KEYS.SAVED_GROUPS]: updated });
  return {
    group: record,
    groups: updated,
    sourceTabIds,
    skippedUnsupportedCount,
  };
}

export async function renameSavedGroup(groupId, newName) {
  const trimmed = String(newName || '').trim();
  if (!trimmed) return getSavedGroups();
  const groups = await getSavedGroups();
  const updated = groups.map((g) => (g.id === groupId ? { ...g, name: trimmed } : g));
  await chrome.storage.local.set({ [STORAGE_KEYS.SAVED_GROUPS]: updated });
  return updated;
}

export async function deleteSavedGroup(groupId) {
  const groups = await getSavedGroups();
  const updated = groups.filter((g) => g.id !== groupId);
  await chrome.storage.local.set({ [STORAGE_KEYS.SAVED_GROUPS]: updated });
  return updated;
}

export async function removeTabFromSavedGroup(groupId, tabIndex) {
  const groups = await getSavedGroups();
  const updated = groups
    .map((g) => {
      if (g.id !== groupId) return g;
      const nextTabs = (g.tabs || []).filter((_, idx) => idx !== tabIndex);
      return { ...g, tabs: nextTabs };
    })
    .filter((g) => (g.tabs || []).length > 0);
  await chrome.storage.local.set({ [STORAGE_KEYS.SAVED_GROUPS]: updated });
  return updated;
}

export async function importSavedGroups(importedGroups = []) {
  const existing = await getSavedGroups();
  const existingIds = new Set(existing.map((g) => g.id));
  const fresh = [];
  for (const grp of importedGroups) {
    const id = existingIds.has(grp.id) ? generateId('grp') : grp.id;
    existingIds.add(id);
    fresh.push({ ...grp, id });
  }
  const updated = [...fresh, ...existing].slice(0, MAX_SAVED_GROUPS);
  await chrome.storage.local.set({ [STORAGE_KEYS.SAVED_GROUPS]: updated });
  return { addedCount: fresh.length, groups: updated };
}
