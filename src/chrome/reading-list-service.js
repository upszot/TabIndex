import { parseSafeUrl } from '../core/url-utils.js';

function isReadingListUrl(rawUrl) {
  const parsed = parseSafeUrl(rawUrl);
  return parsed.valid && (parsed.protocol === 'http:' || parsed.protocol === 'https:');
}

export function isChromeReadingListAvailable() {
  return Boolean(globalThis.chrome?.readingList && typeof chrome.readingList.addEntry === 'function');
}

/**
 * Envía una lista de pestañas o enlaces a la Lista de lectura nativa de Chrome.
 * Omite automáticamente URLs no http/https y entradas que ya existen.
 */
export async function addTabsToChromeReadingList(tabs) {
  if (!isChromeReadingListAvailable()) {
    throw new Error('Tu versión de Chrome no expone la API chrome.readingList.');
  }

  const existingEntries = await chrome.readingList.query({});
  const existingUrls = new Set(existingEntries.map((e) => e.url));

  let addedCount = 0;
  let skippedExistingCount = 0;
  let skippedUnsupportedCount = 0;

  for (const tab of tabs || []) {
    const url = tab.url || '';
    if (!isReadingListUrl(url)) {
      skippedUnsupportedCount += 1;
      continue;
    }
    if (existingUrls.has(url)) {
      skippedExistingCount += 1;
      continue;
    }
    try {
      await chrome.readingList.addEntry({
        title: (tab.title || url).slice(0, 240),
        url,
        hasBeenRead: false,
      });
      existingUrls.add(url);
      addedCount += 1;
    } catch {
      // Puede fallar si Chrome normalizó una URL duplicada o rechaza un esquema especial
      skippedExistingCount += 1;
    }
  }

  return {
    addedCount,
    skippedExistingCount,
    skippedUnsupportedCount,
  };
}
