import {
  COLOR_ACCENTS,
  VALID_TAB_GROUP_COLORS,
  getVisualStyleForCategoryName,
} from './default-taxonomy.js';
import { normalizeText, normalizeUrlForDedup, parseSafeUrl } from './url-utils.js';

const RESTORABLE_PROTOCOLS = new Set(['http:', 'https:', 'file:']);

export function isRestorableUrl(rawUrl) {
  const parsed = parseSafeUrl(rawUrl);
  return parsed.valid && RESTORABLE_PROTOCOLS.has(parsed.protocol);
}

/**
 * Construye un registro limpio de grupo guardado listo para persistir en storage.
 */
export function createSavedGroupRecord(category, options = {}) {
  const {
    id = `grp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    color,
    icon,
    deduplicate = true,
    savedAt = new Date().toISOString(),
  } = options;

  const finalName = String(name || category?.name || 'Grupo guardado').trim() || 'Grupo guardado';
  const rawColor = color || category?.tabGroupColor;
  const visual = VALID_TAB_GROUP_COLORS.includes(rawColor)
    ? { tabGroupColor: rawColor, accentHex: COLOR_ACCENTS[rawColor] }
    : getVisualStyleForCategoryName(finalName);

  const seenKeys = new Set();
  const savedTabs = [];
  const sourceTabIds = [];
  let skippedUnsupportedCount = 0;

  for (const tab of category?.tabs || []) {
    const url = (tab.url || '').trim();
    if (!isRestorableUrl(url)) {
      skippedUnsupportedCount += 1;
      continue;
    }
    if (typeof tab.id === 'number') {
      sourceTabIds.push(tab.id);
    }
    const key = normalizeUrlForDedup(url);
    if (deduplicate && seenKeys.has(key)) continue;
    seenKeys.add(key);

    const parsed = parseSafeUrl(url);
    savedTabs.push({
      title: (tab.title || '').trim() || parsed.cleanHostname || url,
      url,
      cleanHostname: tab.cleanHostname || parsed.cleanHostname || '',
      favIconUrl: tab.favIconUrl || '',
    });
  }

  return {
    record: {
      id,
      name: finalName,
      icon: String(icon || category?.icon || '📦').trim() || '📦',
      tabGroupColor: visual.tabGroupColor,
      accentHex: visual.accentHex,
      savedAt,
      tabs: savedTabs,
    },
    sourceTabIds,
    skippedUnsupportedCount,
  };
}

/**
 * Filtra grupos guardados por texto en nombre de grupo, título de pestaña o URL.
 */
export function filterSavedGroups(groups = [], query = '') {
  const norm = normalizeText(query).trim();
  if (!norm) return groups;
  const terms = norm.split(/\s+/).filter(Boolean);

  return (groups || []).filter((grp) => {
    const groupMatch = terms.every((t) => normalizeText(grp.name).includes(t));
    if (groupMatch) return true;
    return (grp.tabs || []).some((tab) => {
      const hay = normalizeText(`${grp.name} ${tab.title} ${tab.url} ${tab.cleanHostname}`);
      return terms.every((t) => hay.includes(t));
    });
  });
}

/**
 * Serializa todos los grupos guardados en un JSON portable de respaldo.
 */
export function exportSavedGroupsJson(groups = []) {
  return JSON.stringify(
    {
      schema: 'tabindex-saved-groups/v1',
      exportedAt: new Date().toISOString(),
      groups,
    },
    null,
    2
  );
}

/**
 * Valida y normaliza un archivo JSON importado de grupos guardados.
 */
export function parseSavedGroupsImport(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('El archivo seleccionado no contiene JSON válido.');
  }

  const rawGroups = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.groups)
    ? parsed.groups
    : null;

  if (!rawGroups) {
    throw new Error('Formato no reconocido: se esperaba un arreglo "groups".');
  }

  const normalized = [];
  for (const item of rawGroups) {
    if (!item || typeof item !== 'object' || !Array.isArray(item.tabs)) continue;
    const { record } = createSavedGroupRecord(item, {
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : undefined,
      name: item.name,
      color: item.tabGroupColor,
      icon: item.icon,
      savedAt: typeof item.savedAt === 'string' ? item.savedAt : new Date().toISOString(),
    });
    if (record.tabs.length > 0) {
      normalized.push(record);
    }
  }

  if (normalized.length === 0) {
    throw new Error('No se encontraron grupos válidos con URLs restaurables en el archivo.');
  }

  return normalized;
}
