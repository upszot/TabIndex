/**
 * Utilidades puras para parseo, normalización, sanitización y formateo de URLs.
 */

const TRACKING_PARAM_PREFIXES = ['utm_', 'mc_', 'hsa_', 'oly_', 'pk_'];
const TRACKING_PARAM_EXACT = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'igshid',
  'si',
  'ref_src',
  'ref_url',
  'spm',
  'yclid',
  '_hsenc',
  '_hsmi',
  'vero_id',
  'mkt_tok',
]);

const INTERNAL_PROTOCOLS = new Set([
  'chrome:',
  'chrome-extension:',
  'edge:',
  'about:',
  'devtools:',
  'file:',
  'chrome-search:',
  'chrome-untrusted:',
]);

/**
 * Parsea una URL de forma segura sin lanzar excepciones.
 */
export function parseSafeUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return {
      valid: false,
      raw: '',
      protocol: '',
      hostname: '',
      cleanHostname: '',
      pathname: '',
      search: '',
      hash: '',
    };
  }

  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    const hostname = (parsed.hostname || '').toLowerCase();
    const cleanHostname = hostname.startsWith('www.') ? hostname.slice(4) : hostname;
    return {
      valid: true,
      raw: trimmed,
      url: parsed,
      protocol: parsed.protocol.toLowerCase(),
      hostname,
      cleanHostname,
      pathname: parsed.pathname || '/',
      search: parsed.search || '',
      hash: parsed.hash || '',
    };
  } catch {
    return {
      valid: false,
      raw: trimmed,
      protocol: '',
      hostname: '',
      cleanHostname: '',
      pathname: '',
      search: '',
      hash: '',
    };
  }
}

/**
 * Determina si un parámetro query corresponde a tracking de marketing/analítica.
 */
function isTrackingParam(name) {
  const lower = name.toLowerCase();
  if (TRACKING_PARAM_EXACT.has(lower)) return true;
  return TRACKING_PARAM_PREFIXES.some((prefix) => lower.startsWith(prefix));
}

/**
 * Normaliza una URL para detección de duplicados.
 * @param {string} rawUrl
 * @param {{ mode?: 'normalized' | 'exact', ignoreHash?: boolean }} [options]
 */
export function normalizeUrlForDedup(rawUrl, options = {}) {
  const { mode = 'normalized', ignoreHash = true } = options;
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (mode === 'exact') return trimmed;

  const parsed = parseSafeUrl(trimmed);
  if (!parsed.valid) return trimmed.toLowerCase();

  const u = new URL(parsed.url.href);
  // Quitar puertos por defecto explícitos
  if ((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) {
    u.port = '';
  }

  // Filtrar parámetros de tracking y ordenar los restantes
  const kept = [];
  for (const [key, value] of u.searchParams.entries()) {
    if (!isTrackingParam(key)) {
      kept.push([key, value]);
    }
  }
  kept.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));

  const newSearch = new URLSearchParams();
  for (const [k, v] of kept) {
    newSearch.append(k, v);
  }
  const searchStr = newSearch.toString();

  // Normalizar trailing slash
  let pathname = u.pathname || '/';
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.replace(/\/+$/, '');
  }

  const host = u.host.toLowerCase();
  const hash = ignoreHash ? '' : u.hash;
  const queryPart = searchStr ? `?${searchStr}` : '';

  if (u.protocol === 'http:' || u.protocol === 'https:') {
    const cleanHost = host.startsWith('www.') ? host.slice(4) : host;
    return `${u.protocol}//${cleanHost}${pathname}${queryPart}${hash}`;
  }

  return `${u.protocol}//${host}${pathname}${queryPart}${hash}`;
}

/**
 * Sanitiza una URL antes de enviarla opcionalmente a un modelo de IA.
 * Elimina credenciales, fragmentos y (por defecto) query strings potencialmente sensibles.
 */
export function sanitizeUrlForAI(rawUrl, options = {}) {
  const { stripQuery = true } = options;
  const parsed = parseSafeUrl(rawUrl);
  if (!parsed.valid) return '';

  const u = new URL(parsed.url.href);
  u.username = '';
  u.password = '';
  u.hash = '';
  if (stripQuery) {
    u.search = '';
  }
  return u.toString();
}

/**
 * Indica si la URL corresponde a páginas internas del navegador o archivos locales.
 */
export function isInternalBrowserUrl(rawUrl) {
  const parsed = parseSafeUrl(rawUrl);
  if (!parsed.valid) return false;
  return INTERNAL_PROTOCOLS.has(parsed.protocol);
}

/**
 * Indica si la URL pertenece a la propia extensión TabIndex.
 */
export function isOwnExtensionUrl(rawUrl, extensionId) {
  if (!rawUrl || !extensionId) return false;
  return rawUrl.startsWith(`chrome-extension://${extensionId}/`);
}

/**
 * Normaliza texto eliminando tildes/diacríticos y pasando a minúsculas.
 */
export function normalizeText(text) {
  if (!text || typeof text !== 'string') return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/**
 * Genera un identificador / slug limpio apto para IDs y anclas Markdown.
 */
export function slugify(text) {
  const normalized = normalizeText(text);
  const slug = normalized
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'otros';
}

/**
 * Escapa caracteres HTML para evitar inyección XSS en UI y exportaciones.
 */
export function escapeHtml(text) {
  if (text == null) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Valida que una URL sea segura para usar en atributos href de exportaciones HTML.
 */
export function safeHref(rawUrl) {
  const parsed = parseSafeUrl(rawUrl);
  if (!parsed.valid) return '#';
  const allowed = new Set(['http:', 'https:', 'file:', 'ftp:', 'mailto:']);
  if (!allowed.has(parsed.protocol)) return '#';
  return parsed.raw;
}
