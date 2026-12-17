import {
  DEFAULT_TAXONOMY,
  getVisualStyleForCategoryName,
} from './default-taxonomy.js';
import {
  isInternalBrowserUrl,
  normalizeText,
  normalizeUrlForDedup,
  parseSafeUrl,
  slugify,
} from './url-utils.js';

/**
 * Verifica si un hostname coincide exactamente o es subdominio de `ruleDomain`.
 */
function matchesDomain(hostname, ruleDomain) {
  if (!hostname || !ruleDomain) return false;
  const host = hostname.toLowerCase().replace(/^www\./, '');
  const target = ruleDomain.toLowerCase().trim().replace(/^www\./, '');
  if (!target) return false;
  return host === target || host.endsWith(`.${target}`);
}

/**
 * Busca coincidencia de una frase/palabra clave con límites de palabra razonables.
 */
function includesKeyword(haystackNormalized, keyword) {
  const kw = normalizeText(keyword).trim();
  if (!kw) return false;
  const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(^|[^a-z0-9])${escaped}($|[^a-z0-9])`, 'i');
  return pattern.test(haystackNormalized);
}

function toChromeGroupsMap(chromeTabGroups) {
  if (!chromeTabGroups) return new Map();
  if (chromeTabGroups instanceof Map) return chromeTabGroups;
  const map = new Map();
  if (Array.isArray(chromeTabGroups)) {
    for (const g of chromeTabGroups) {
      if (g && typeof g.id === 'number') map.set(g.id, g);
    }
  }
  return map;
}

/**
 * Resuelve metadatos de categoría (reutilizando la taxonomía existente si coincide por id o nombre).
 */
export function resolveCategoryMeta(categoryNameOrId, taxonomy = DEFAULT_TAXONOMY, preferredColor = null) {
  const trimmed = String(categoryNameOrId || '').trim() || 'Otros / Sin Clasificar';
  const normalizedName = normalizeText(trimmed);
  const slug = slugify(trimmed);

  const existing = taxonomy.find(
    (cat) => cat.id === trimmed || cat.id === slug || normalizeText(cat.name) === normalizedName
  );
  if (existing) {
    return {
      categoryId: existing.id,
      categoryName: existing.name,
      icon: existing.icon,
      tabGroupColor: preferredColor || existing.tabGroupColor,
      accentHex: preferredColor
        ? getVisualStyleForCategoryName(existing.name, preferredColor).accentHex
        : existing.accentHex,
    };
  }

  const visual = getVisualStyleForCategoryName(trimmed, preferredColor);
  return {
    categoryId: slug,
    categoryName: trimmed,
    icon: '🏷️',
    tabGroupColor: visual.tabGroupColor,
    accentHex: visual.accentHex,
  };
}

/**
 * Evalúa si una regla personalizada del usuario aplica a una pestaña.
 */
function matchesCustomRule(rule, tab, parsedUrl) {
  if (!rule || rule.enabled === false) return false;
  const pattern = String(rule.pattern || '').trim();
  if (!pattern) return false;

  const type = rule.matchType || 'domain';
  const rawUrl = tab.url || '';
  const title = tab.title || '';

  if (type === 'domain') {
    return matchesDomain(parsedUrl.hostname, pattern);
  }
  if (type === 'url') {
    return rawUrl.toLowerCase().includes(pattern.toLowerCase());
  }
  if (type === 'title') {
    return normalizeText(title).includes(normalizeText(pattern));
  }
  if (type === 'regex') {
    try {
      const re = new RegExp(pattern, 'i');
      return re.test(rawUrl) || re.test(title);
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Clasifica una pestaña individual respetando este orden de prioridad:
 * 1) Reasignación manual directa (Drag & Drop / Mover) hecha por el usuario en TabIndex
 * 2) Grupo manual existente en Chrome Tab Groups (si `respectChromeTabGroups` está activo)
 * 3) Reglas personalizadas del usuario (dominio / URL / título / regex)
 * 4) Regla especial para URLs internas del navegador (chrome://, file://, etc.)
 * 5) Motor heurístico ponderado por dominio + ruta URL + título
 * 6) Fallback a "Otros / Sin Clasificar"
 */
export function categorizeTab(tab, options = {}) {
  const {
    customRules = [],
    taxonomy = DEFAULT_TAXONOMY,
    chromeTabGroups = null,
    respectChromeTabGroups = true,
    manualTabAssignments = null,
    dedupKey = null,
  } = options;

  const parsedUrl = parseSafeUrl(tab.url || '');

  // 1. Reasignación manual directa hecha por el usuario para esta URL (Drag & Drop o Mover)
  if (manualTabAssignments) {
    const key = dedupKey || normalizeUrlForDedup(tab.url || '');
    const assigned =
      manualTabAssignments instanceof Map
        ? manualTabAssignments.get(key)
        : manualTabAssignments[key];
    if (assigned) {
      if (
        typeof assigned === 'object' &&
        typeof assigned.categoryId === 'string' &&
        assigned.categoryId.startsWith('chrome-group:')
      ) {
        const groupTitle = String(assigned.categoryName || '').trim() || 'Grupo Chrome';
        const visual = getVisualStyleForCategoryName(groupTitle, assigned.color || null);
        return {
          categoryId: assigned.categoryId,
          categoryName: groupTitle,
          icon: assigned.icon || '🗂️',
          tabGroupColor: visual.tabGroupColor,
          accentHex: visual.accentHex,
          confidence: 1,
          score: 250,
          fromChromeGroup: true,
          isManualAssignment: true,
          matchedBy: `Asignación manual a grupo (${groupTitle})`,
        };
      }

      const target =
        typeof assigned === 'string' ? assigned : assigned.categoryId || assigned.categoryName;
      const meta = resolveCategoryMeta(target, taxonomy, assigned.color || null);
      return {
        ...meta,
        confidence: 1,
        score: 250,
        isManualAssignment: true,
        matchedBy: 'Asignación manual de pestaña',
      };
    }
  }

  // 2. Grupo manual existente en Chrome (ej. "PERT")
  if (respectChromeTabGroups && typeof tab.groupId === 'number' && tab.groupId !== -1) {
    const groupsMap = toChromeGroupsMap(chromeTabGroups);
    const chromeGroup = groupsMap.get(tab.groupId);
    if (chromeGroup) {
      const groupTitle = (chromeGroup.title || '').trim() || `Grupo Chrome #${chromeGroup.id}`;
      const visual = getVisualStyleForCategoryName(groupTitle, chromeGroup.color);
      return {
        categoryId: `chrome-group:${slugify(groupTitle)}`,
        categoryName: groupTitle,
        icon: '🗂️',
        tabGroupColor: visual.tabGroupColor,
        accentHex: visual.accentHex,
        confidence: 1,
        score: 200,
        fromChromeGroup: true,
        chromeGroupId: chromeGroup.id,
        matchedBy: `Grupo manual de Chrome (${groupTitle})`,
      };
    }
  }

  // 3. Reglas personalizadas del usuario
  for (const rule of customRules) {
    if (matchesCustomRule(rule, tab, parsedUrl)) {
      const meta = resolveCategoryMeta(rule.categoryName, taxonomy, rule.color);
      return {
        ...meta,
        confidence: 1,
        score: 100,
        matchedBy: `Regla personalizada (${rule.matchType || 'domain'}: ${rule.pattern})`,
      };
    }
  }

  // 4. URLs internas del navegador
  if (isInternalBrowserUrl(tab.url || '')) {
    const sysCat = taxonomy.find((c) => c.id === 'sistema') || resolveCategoryMeta('Sistema y Navegador', taxonomy);
    return {
      categoryId: sysCat.id || sysCat.categoryId,
      categoryName: sysCat.name || sysCat.categoryName,
      icon: sysCat.icon || '⚙️',
      tabGroupColor: sysCat.tabGroupColor || 'grey',
      accentHex: sysCat.accentHex || '#64748b',
      confidence: 0.95,
      score: 10,
      matchedBy: `Esquema interno (${parsedUrl.protocol})`,
    };
  }

  const normalizedPath = normalizeText(parsedUrl.pathname);
  const normalizedTitle = normalizeText(tab.title || '');

  let best = null;

  for (const cat of taxonomy) {
    if (cat.id === 'otros') continue;

    let score = 0;
    const reasons = [];

    // 5a. Coincidencia por dominio (más específico recibe un pequeño desempate)
    let bestDomainMatch = '';
    for (const domain of cat.domains || []) {
      if (matchesDomain(parsedUrl.hostname, domain)) {
        if (domain.length > bestDomainMatch.length) {
          bestDomainMatch = domain;
        }
      }
    }
    if (bestDomainMatch) {
      score += 10 + bestDomainMatch.length * 0.01;
      reasons.push(`dominio:${bestDomainMatch}`);
    }

    // 5b. Palabras clave en ruta URL
    let pathScore = 0;
    for (const kw of cat.pathKeywords || []) {
      if (includesKeyword(normalizedPath, kw)) {
        pathScore += 4;
        if (reasons.length < 3) reasons.push(`ruta:${kw}`);
        if (pathScore >= 12) break;
      }
    }
    score += pathScore;

    // 5c. Palabras clave en título
    let titleScore = 0;
    for (const kw of cat.titleKeywords || []) {
      if (includesKeyword(normalizedTitle, kw)) {
        titleScore += 3;
        if (reasons.length < 3) reasons.push(`titulo:${kw}`);
        if (titleScore >= 12) break;
      }
    }
    score += titleScore;

    if (score >= 3 && (!best || score > best.score)) {
      best = {
        categoryId: cat.id,
        categoryName: cat.name,
        icon: cat.icon,
        tabGroupColor: cat.tabGroupColor,
        accentHex: cat.accentHex,
        score: Number(score.toFixed(2)),
        confidence: Math.min(1, Number((score / 12).toFixed(2))),
        matchedBy: reasons.join(', '),
      };
    }
  }

  if (best) return best;

  const fallback = taxonomy.find((c) => c.id === 'otros') || {
    id: 'otros',
    name: 'Otros / Sin Clasificar',
    icon: '📁',
    tabGroupColor: 'grey',
    accentHex: '#94a3b8',
  };

  return {
    categoryId: fallback.id,
    categoryName: fallback.name,
    icon: fallback.icon,
    tabGroupColor: fallback.tabGroupColor,
    accentHex: fallback.accentHex,
    score: 0,
    confidence: 0,
    matchedBy: 'Sin coincidencia (fallback)',
  };
}
