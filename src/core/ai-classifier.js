import { DEFAULT_TAXONOMY } from './default-taxonomy.js';
import { isInternalBrowserUrl, sanitizeUrlForAI } from './url-utils.js';

export const AI_PROVIDERS = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    defaultModel: 'gemini-2.5-flash',
    originPermission: 'https://generativelanguage.googleapis.com/*',
  },
  openai: {
    id: 'openai',
    name: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    originPermission: 'https://api.openai.com/*',
  },
};

/**
 * Extrae y parsea JSON de una respuesta de modelo (soporta bloques ```json ... ```).
 */
export function extractJsonFromModelText(rawText) {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('La respuesta del modelo IA estuvo vacía.');
  }
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('El modelo IA no devolvió un JSON válido.');
  }
}

/**
 * Construye el prompt compacto para clasificar un lote de pestañas por tema.
 */
export function buildClassificationPrompt(tabBatch, taxonomyNames) {
  const categoriesList = taxonomyNames.join(', ');
  return [
    'Eres un organizador de pestañas de navegador.',
    'Clasifica cada pestaña en un tema claro y conciso en español.',
    `Usa preferentemente estas categorías cuando apliquen: ${categoriesList}.`,
    'Si varias pestañas tratan sobre un tema específico distinto, puedes proponer un nombre de tema corto (2-4 palabras).',
    'Devuelve EXCLUSIVAMENTE un objeto JSON válido con la forma:',
    '{"assignments":[{"id":1,"category":"Nombre del tema"}]}',
    '',
    'Pestañas a clasificar:',
    JSON.stringify(tabBatch),
  ].join('\n');
}

async function callGemini({ apiKey, model, prompt, fetchImpl }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Error Gemini HTTP ${response.status}: ${errText.slice(0, 180)}`);
  }

  const data = await response.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  return extractJsonFromModelText(text);
}

async function callOpenAI({ apiKey, model, prompt, fetchImpl }) {
  const endpoint = 'https://api.openai.com/v1/chat/completions';
  const response = await fetchImpl(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: 'Responde únicamente con JSON válido.' },
        { role: 'user', content: prompt },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Error OpenAI HTTP ${response.status}: ${errText.slice(0, 180)}`);
  }

  const data = await response.json();
  const text = data?.choices?.[0]?.message?.content;
  return extractJsonFromModelText(text);
}

/**
 * Clasifica una lista de pestañas mediante el proveedor de IA configurado.
 *
 * @param {Array<{ id: number, title: string, url: string }>} tabs
 * @param {{ provider: 'gemini'|'openai', apiKey: string, model?: string, stripQuery?: boolean, includeInternal?: boolean }} config
 * @param {{ fetchImpl?: typeof fetch, batchSize?: number, taxonomy?: Array<object> }} [options]
 */
export async function classifyTabsWithAI(tabs, config, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    batchSize = 60,
    taxonomy = DEFAULT_TAXONOMY,
  } = options;

  if (!config || !config.apiKey || !config.apiKey.trim()) {
    throw new Error('Configura primero una API key válida para usar la clasificación con IA.');
  }

  const providerId = config.provider === 'openai' ? 'openai' : 'gemini';
  const providerMeta = AI_PROVIDERS[providerId];
  const model = (config.model || '').trim() || providerMeta.defaultModel;
  const stripQuery = config.stripQuery !== false;
  const includeInternal = Boolean(config.includeInternal);

  const eligibleTabs = tabs.filter((t) => includeInternal || !isInternalBrowserUrl(t.url));
  const overrides = new Map();

  if (eligibleTabs.length === 0) {
    return { overrides, processedCount: 0, provider: providerId, model };
  }

  const taxonomyNames = taxonomy
    .filter((c) => c.id !== 'sistema' && c.id !== 'otros')
    .map((c) => c.name);

  for (let i = 0; i < eligibleTabs.length; i += batchSize) {
    const slice = eligibleTabs.slice(i, i + batchSize);
    const payload = slice.map((t) => ({
      id: t.id,
      title: String(t.title || '').slice(0, 140),
      url: sanitizeUrlForAI(t.url, { stripQuery }).slice(0, 220),
    }));

    const prompt = buildClassificationPrompt(payload, taxonomyNames);
    const parsed =
      providerId === 'openai'
        ? await callOpenAI({ apiKey: config.apiKey.trim(), model, prompt, fetchImpl })
        : await callGemini({ apiKey: config.apiKey.trim(), model, prompt, fetchImpl });

    const assignments = Array.isArray(parsed?.assignments) ? parsed.assignments : [];
    for (const item of assignments) {
      if (item && item.id != null && typeof item.category === 'string' && item.category.trim()) {
        overrides.set(Number(item.id), {
          categoryName: item.category.trim(),
          reason: `IA (${providerMeta.name}: ${model})`,
        });
      }
    }
  }

  return {
    overrides,
    processedCount: overrides.size,
    provider: providerId,
    model,
  };
}

/**
 * Construye el prompt especializado para re-analizar pestañas que ya están dentro de grupos,
 * permitiendo renombrar grupos imprecisos y mover pestañas fuera de lugar al tema adecuado.
 */
export function buildReanalysisPrompt(tabBatch, taxonomyNames, existingGroupNames = []) {
  const categoriesList = taxonomyNames.join(', ');
  const existingNote =
    existingGroupNames.length > 0
      ? `Grupos existentes en el navegador que puedes reutilizar si encajan bien: ${existingGroupNames.join(', ')}.`
      : '';

  return [
    'Eres un organizador experto de pestañas de Chrome.',
    'El usuario seleccionó algunos de sus grupos actuales para RE-ANALIZAR sus pestañas.',
    'Tu tarea es evaluar cada pestaña según su título y URL (sin quedarte atado al grupo anterior si no corresponde):',
    '- Si una pestaña pertenece a otro tema, muévela a un tema más preciso.',
    '- Si un grupo tiene un nombre genérico o mezclado, propón nombres de temas claros y cortos en español (1 a 3 palabras, ej. "Kubernetes", "Desarrollo y Código", "IA", "Finanzas").',
    `Categorías base sugeridas: ${categoriesList}.`,
    existingNote,
    'Devuelve EXCLUSIVAMENTE un objeto JSON válido con la forma:',
    '{"assignments":[{"id":1,"category":"Nombre del tema"}]}',
    '',
    'Pestañas seleccionadas para re-analizar:',
    JSON.stringify(tabBatch),
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Re-analiza mediante IA únicamente las pestañas de los grupos seleccionados por el usuario.
 */
export async function reanalyzeTabsWithAI(tabs, config, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    batchSize = 60,
    taxonomy = DEFAULT_TAXONOMY,
    existingGroupNames = [],
  } = options;

  if (!config || !config.apiKey || !config.apiKey.trim()) {
    throw new Error('Configura primero una API key válida en Configuración → IA para re-analizar con IA.');
  }

  const providerId = config.provider === 'openai' ? 'openai' : 'gemini';
  const providerMeta = AI_PROVIDERS[providerId];
  const model = (config.model || '').trim() || providerMeta.defaultModel;
  const stripQuery = config.stripQuery !== false;
  const includeInternal = Boolean(config.includeInternal);

  const eligibleTabs = (tabs || []).filter((t) => includeInternal || !isInternalBrowserUrl(t.url));
  const overrides = new Map();

  if (eligibleTabs.length === 0) {
    return { overrides, processedCount: 0, provider: providerId, model };
  }

  const taxonomyNames = taxonomy
    .filter((c) => c.id !== 'sistema' && c.id !== 'otros')
    .map((c) => c.name);

  for (let i = 0; i < eligibleTabs.length; i += batchSize) {
    const slice = eligibleTabs.slice(i, i + batchSize);
    const payload = slice.map((t) => ({
      id: t.id,
      currentGroup: String(t.currentGroupName || '').slice(0, 60),
      title: String(t.title || '').slice(0, 140),
      url: sanitizeUrlForAI(t.url, { stripQuery }).slice(0, 220),
    }));

    const prompt = buildReanalysisPrompt(payload, taxonomyNames, existingGroupNames);
    const parsed =
      providerId === 'openai'
        ? await callOpenAI({ apiKey: config.apiKey.trim(), model, prompt, fetchImpl })
        : await callGemini({ apiKey: config.apiKey.trim(), model, prompt, fetchImpl });

    const assignments = Array.isArray(parsed?.assignments) ? parsed.assignments : [];
    for (const item of assignments) {
      if (item && item.id != null && typeof item.category === 'string' && item.category.trim()) {
        overrides.set(Number(item.id), {
          categoryName: item.category.trim(),
          reason: `Re-análisis IA (${providerMeta.name}: ${model})`,
        });
      }
    }
  }

  return {
    overrides,
    processedCount: overrides.size,
    provider: providerId,
    model,
  };
}
