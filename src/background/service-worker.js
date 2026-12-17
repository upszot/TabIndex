/**
 * Service Worker de TabIndex (Manifest V3).
 * Gestiona la apertura/enfoque de la pestaña única del índice y los atajos de teclado.
 */

const INDEX_PAGE_PATH = 'src/index-page/index.html';

async function openOrFocusIndexPage(view = 'topics') {
  const baseUrl = chrome.runtime.getURL(INDEX_PAGE_PATH);
  const targetUrl = view && view !== 'topics' ? `${baseUrl}#${encodeURIComponent(view)}` : baseUrl;

  const existingTabs = await chrome.tabs.query({ url: `${baseUrl}*` });
  if (existingTabs.length > 0) {
    const existing = existingTabs[0];
    await chrome.windows.update(existing.windowId, { focused: true });
    await chrome.tabs.update(existing.id, { active: true });
    try {
      await chrome.tabs.sendMessage(existing.id, { type: 'TABINDEX_REFRESH', view });
    } catch {
      // La pestaña puede estar aún cargando; recargar con el hash deseado si es necesario
      if (existing.url !== targetUrl) {
        await chrome.tabs.update(existing.id, { url: targetUrl });
      }
    }
    return existing;
  }

  return chrome.tabs.create({ url: targetUrl, active: true });
}

chrome.commands.onCommand.addListener((command) => {
  if (command === 'open-tab-index') {
    openOrFocusIndexPage('topics');
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'OPEN_INDEX_PAGE') {
    openOrFocusIndexPage(message.view || 'topics')
      .then((tab) => sendResponse({ ok: true, tabId: tab?.id }))
      .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  return false;
});
