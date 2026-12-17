/**
 * Gestión persistente en chrome.storage.local para reglas personalizadas,
 * snapshots históricos, configuración de IA y preferencias de interfaz.
 */

const STORAGE_KEYS = {
  CUSTOM_RULES: 'tabindex_custom_rules',
  SNAPSHOTS: 'tabindex_snapshots',
  AI_CONFIG: 'tabindex_ai_config',
  PREFERENCES: 'tabindex_preferences',
};

const MAX_SNAPSHOTS = 50;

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
