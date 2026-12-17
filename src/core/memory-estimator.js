import { parseSafeUrl } from './url-utils.js';

/**
 * Perfiles orientativos de consumo de memoria (MB) en Chrome cuando una pestaña
 * está activa en RAM (no hibernada/discarded).
 *
 * Nota: Chrome Stable no expone MB exactos por proceso a extensiones (chrome.processes
 * es exclusivo de Dev/Canary). Esta heurística combina estado real de Chrome
 * (discarded, frozen, audible, lastAccessed) con el peso típico de cada sitio/webapp.
 */
const WEIGHT_PROFILES = [
  {
    tier: 'very-high',
    tierLabel: 'Muy alto',
    baseMB: 380,
    domains: [
      'figma.com',
      'canva.com',
      'miro.com',
      'meet.google.com',
      'zoom.us',
      'teams.microsoft.com',
      'slack.com',
      'app.slack.com',
      'discord.com',
      'twitch.tv',
      'youtube.com',
      'music.youtube.com',
      'stackblitz.com',
      'codesandbox.io',
      'replit.com',
      'vscode.dev',
      'github.dev',
      'colab.research.google.com',
      'maps.google.com',
      'earth.google.com',
      'excalidraw.com',
      'webflow.com',
      'framer.com',
      'photopea.com',
    ],
  },
  {
    tier: 'high',
    tierLabel: 'Alto',
    baseMB: 245,
    domains: [
      'docs.google.com',
      'sheets.google.com',
      'slides.google.com',
      'drive.google.com',
      'mail.google.com',
      'calendar.google.com',
      'outlook.live.com',
      'outlook.office.com',
      'notion.so',
      'notion.site',
      'atlassian.net',
      'trello.com',
      'asana.com',
      'linear.app',
      'monday.com',
      'clickup.com',
      'airtable.com',
      'chatgpt.com',
      'chat.openai.com',
      'claude.ai',
      'gemini.google.com',
      'aistudio.google.com',
      'perplexity.ai',
      'facebook.com',
      'instagram.com',
      'x.com',
      'twitter.com',
      'reddit.com',
      'linkedin.com',
      'tiktok.com',
      'web.whatsapp.com',
      'web.telegram.org',
      'netflix.com',
      'primevideo.com',
      'disneyplus.com',
      'max.com',
      'spotify.com',
      'open.spotify.com',
      'amazon.com',
      'amazon.es',
      'mercadolibre.com',
      'mercadolibre.com.ar',
      'mercadolibre.com.mx',
      'tradingview.com',
      'console.cloud.google.com',
      'console.aws.amazon.com',
      'portal.azure.com',
    ],
  },
  {
    tier: 'medium',
    tierLabel: 'Medio',
    baseMB: 145,
    domains: [
      'github.com',
      'gitlab.com',
      'bitbucket.org',
      'stackoverflow.com',
      'medium.com',
      'substack.com',
      'infobae.com',
      'clarin.com',
      'lanacion.com.ar',
      'elpais.com',
      'nytimes.com',
      'bbc.com',
      'theverge.com',
      'techcrunch.com',
      'coursera.org',
      'udemy.com',
      'platzi.com',
      'booking.com',
      'airbnb.com',
      'ebay.com',
      'aliexpress.com',
      'localhost',
      '127.0.0.1',
    ],
  },
  {
    tier: 'light',
    tierLabel: 'Ligero',
    baseMB: 75,
    domains: [
      'wikipedia.org',
      'developer.mozilla.org',
      'readthedocs.io',
      'readthedocs.org',
      'news.ycombinator.com',
      'arxiv.org',
      'w3.org',
      'datatracker.ietf.org',
      'npmjs.com',
      'pypi.org',
    ],
  },
];

const CATEGORY_FALLBACK_MB = {
  'video-entretenimiento': { tier: 'very-high', tierLabel: 'Muy alto', baseMB: 340 },
  diseno: { tier: 'very-high', tierLabel: 'Muy alto', baseMB: 330 },
  'trabajo-productividad': { tier: 'high', tierLabel: 'Alto', baseMB: 230 },
  'ia-datos': { tier: 'high', tierLabel: 'Alto', baseMB: 225 },
  'social-comunicacion': { tier: 'high', tierLabel: 'Alto', baseMB: 220 },
  compras: { tier: 'high', tierLabel: 'Alto', baseMB: 195 },
  finanzas: { tier: 'medium', tierLabel: 'Medio', baseMB: 170 },
  noticias: { tier: 'medium', tierLabel: 'Medio', baseMB: 165 },
  desarrollo: { tier: 'medium', tierLabel: 'Medio', baseMB: 150 },
  educacion: { tier: 'medium', tierLabel: 'Medio', baseMB: 145 },
  documentacion: { tier: 'light', tierLabel: 'Ligero', baseMB: 85 },
  sistema: { tier: 'light', tierLabel: 'Ligero', baseMB: 55 },
  otros: { tier: 'medium', tierLabel: 'Medio', baseMB: 120 },
};

function matchesProfileDomain(hostname, target) {
  if (!hostname || !target) return false;
  return hostname === target || hostname.endsWith(`.${target}`);
}

/**
 * Formatea una duración de inactividad en texto legible en español.
 */
export function formatIdleDuration(idleMs) {
  if (idleMs == null || idleMs < 0) return 'Desconocido';
  const minutes = Math.floor(idleMs / 60000);
  if (minutes < 2) return 'Activa ahora';
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return `hace ${days} ${days === 1 ? 'día' : 'días'}`;
}

/**
 * Formatea bytes en GB o MB legibles.
 */
export function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  const gb = bytes / (1024 ** 3);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 ** 2);
  return `${Math.round(mb)} MB`;
}

/**
 * Calcula el estado de memoria, estimación en MB e índice de impacto de una pestaña.
 */
export function estimateTabMemory(tab, nowMs = Date.now()) {
  const parsed = parseSafeUrl(tab.url || '');
  const cleanHost = (tab.cleanHostname || parsed.cleanHostname || '').toLowerCase();
  const lastAccessed = typeof tab.lastAccessed === 'number' ? tab.lastAccessed : null;
  const idleMs = lastAccessed != null ? Math.max(0, nowMs - lastAccessed) : null;
  const idleLabel = tab.active ? 'Activa ahora' : formatIdleDuration(idleMs);

  // Si Chrome ya la hibernó (discarded), no ocupa RAM de renderizado activa
  if (tab.discarded) {
    return {
      memoryState: 'discarded',
      memoryStateLabel: 'Hibernada (0 MB)',
      estimatedMB: 0,
      tier: 'discarded',
      tierLabel: 'Liberada',
      idleMs,
      idleLabel,
      impactScore: 0,
      canDiscard: false,
    };
  }

  let profile = null;
  if (parsed.protocol === 'chrome:' || parsed.protocol === 'about:' || parsed.protocol === 'chrome-extension:') {
    profile = { tier: 'light', tierLabel: 'Ligero', baseMB: 55 };
  } else {
    for (const candidate of WEIGHT_PROFILES) {
      if (candidate.domains.some((d) => matchesProfileDomain(cleanHost, d))) {
        profile = candidate;
        break;
      }
    }
  }

  if (!profile) {
    const catId = tab.category?.categoryId || 'otros';
    profile = CATEGORY_FALLBACK_MB[catId] || CATEGORY_FALLBACK_MB.otros;
  }

  let estimatedMB = profile.baseMB;
  if (tab.audible) {
    estimatedMB += 85;
  }
  if (tab.frozen) {
    estimatedMB = Math.round(estimatedMB * 0.7);
  }

  // Factor de inactividad: pestañas abiertas hace horas/días que siguen en RAM suben en prioridad de limpieza
  const idleHours = idleMs != null ? idleMs / (1000 * 60 * 60) : 0;
  const idleMultiplier = tab.active
    ? 0.85
    : idleHours >= 48
    ? 1.55
    : idleHours >= 24
    ? 1.4
    : idleHours >= 4
    ? 1.25
    : idleHours >= 1
    ? 1.12
    : 1;

  const frozenFactor = tab.frozen ? 0.65 : 1;
  const impactScore = Math.round(estimatedMB * idleMultiplier * frozenFactor);

  return {
    memoryState: tab.frozen ? 'frozen' : 'active',
    memoryStateLabel: tab.frozen ? 'Congelada' : tab.audible ? 'Activa (Audio)' : 'Activa en RAM',
    estimatedMB,
    tier: profile.tier,
    tierLabel: profile.tierLabel,
    idleMs,
    idleLabel,
    impactScore,
    canDiscard: !tab.active && !tab.discarded,
  };
}

/**
 * Construye el reporte de memoria y el ranking ordenado de pestañas a partir de un índice.
 * @param {object} index
 * @param {{ sortBy?: 'impact' | 'memory' | 'idle', nowMs?: number, idleThresholdMinutes?: number }} [options]
 */
export function buildMemoryReport(index, options = {}) {
  const {
    sortBy = 'impact',
    nowMs = Date.now(),
    idleThresholdMinutes = 60,
  } = options;

  const allTabs = (index?.categories || []).flatMap((cat) => cat.tabs || []);
  const thresholdMs = idleThresholdMinutes * 60 * 1000;

  let activeInRamCount = 0;
  let frozenCount = 0;
  let discardedCount = 0;
  let estimatedTotalMB = 0;
  let idleOverThresholdCount = 0;
  let idleOver24hCount = 0;

  const rankedTabs = allTabs.map((tab) => {
    const memory = estimateTabMemory(tab, nowMs);
    if (memory.memoryState === 'discarded') {
      discardedCount += 1;
    } else if (memory.memoryState === 'frozen') {
      frozenCount += 1;
      estimatedTotalMB += memory.estimatedMB;
    } else {
      activeInRamCount += 1;
      estimatedTotalMB += memory.estimatedMB;
    }

    if (memory.canDiscard && memory.idleMs != null && memory.idleMs >= thresholdMs) {
      idleOverThresholdCount += 1;
    }
    if (!tab.pinned && memory.idleMs != null && memory.idleMs >= 24 * 60 * 60 * 1000) {
      idleOver24hCount += 1;
    }

    return {
      ...tab,
      memory,
    };
  });

  rankedTabs.sort((a, b) => {
    if (sortBy === 'memory') {
      if (b.memory.estimatedMB !== a.memory.estimatedMB) {
        return b.memory.estimatedMB - a.memory.estimatedMB;
      }
      return b.memory.impactScore - a.memory.impactScore;
    }
    if (sortBy === 'idle') {
      const aIdle = a.memory.idleMs ?? -1;
      const bIdle = b.memory.idleMs ?? -1;
      if (bIdle !== aIdle) return bIdle - aIdle;
      return b.memory.estimatedMB - a.memory.estimatedMB;
    }
    // default: 'impact'
    if (b.memory.impactScore !== a.memory.impactScore) {
      return b.memory.impactScore - a.memory.impactScore;
    }
    return b.memory.estimatedMB - a.memory.estimatedMB;
  });

  return {
    sortBy,
    summary: {
      totalTabs: rankedTabs.length,
      activeInRamCount,
      frozenCount,
      discardedCount,
      estimatedTotalMB,
      idleOverThresholdCount,
      idleOver24hCount,
    },
    tabs: rankedTabs,
  };
}
