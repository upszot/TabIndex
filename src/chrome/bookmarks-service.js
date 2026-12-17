import { normalizeUrlForDedup, parseSafeUrl } from '../core/url-utils.js';

function isBookmarkableUrl(rawUrl) {
  const parsed = parseSafeUrl(rawUrl);
  if (!parsed.valid) return false;
  return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'file:';
}

/**
 * Devuelve las carpetas raíz disponibles en Favoritos de Chrome
 * (ej. "Otros favoritos" y "Barra de favoritos") sin hardcodear IDs.
 */
export async function getBookmarkRootFolders() {
  const tree = await chrome.bookmarks.getTree();
  const rootChildren = tree?.[0]?.children || [];
  // Preferir "Otros favoritos" primero si existe (suele ser índice 1) para no llenar la barra
  const folders = rootChildren.map((node) => ({
    id: node.id,
    title: node.title || `Carpeta ${node.id}`,
  }));
  if (folders.length >= 2) {
    return [folders[1], folders[0], ...folders.slice(2)];
  }
  return folders;
}

async function findOrCreateFolder(parentId, title) {
  const children = await chrome.bookmarks.getChildren(parentId);
  const targetLower = title.trim().toLowerCase();
  const existing = children.find(
    (node) => !node.url && (node.title || '').trim().toLowerCase() === targetLower
  );
  if (existing) {
    return { folder: existing, created: false };
  }
  const created = await chrome.bookmarks.create({ parentId, title: title.trim() });
  return { folder: created, created: true };
}

/**
 * Guarda un índice (o un subconjunto de categorías) en Favoritos de Chrome ordenado por tema.
 *
 * @param {object} indexData
 * @param {{
 *   mode?: 'merge' | 'dated',
 *   parentFolderId?: string,
 *   rootFolderName?: string,
 *   sessionName?: string,
 *   categoryIds?: string[] | null,
 * }} [options]
 */
export async function saveIndexToBookmarks(indexData, options = {}) {
  const {
    mode = 'merge',
    parentFolderId,
    rootFolderName = 'TabIndex',
    sessionName,
    categoryIds = null,
  } = options;

  let targetParentId = parentFolderId;
  if (!targetParentId) {
    const roots = await getBookmarkRootFolders();
    targetParentId = roots[0]?.id || '1';
  }

  const rootRes = await findOrCreateFolder(targetParentId, rootFolderName || 'TabIndex');
  let baseFolder = rootRes.folder;
  let foldersCreated = rootRes.created ? 1 : 0;

  if (mode === 'dated') {
    const defaultSession = `Índice ${new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'short',
      timeStyle: 'short',
    }).format(new Date())}`;
    const datedTitle = (sessionName || '').trim() || defaultSession;
    baseFolder = await chrome.bookmarks.create({
      parentId: baseFolder.id,
      title: datedTitle,
    });
    foldersCreated += 1;
  }

  const selectedSet = Array.isArray(categoryIds) && categoryIds.length > 0 ? new Set(categoryIds) : null;
  const categories = (indexData?.categories || []).filter(
    (cat) => !selectedSet || selectedSet.has(cat.id)
  );

  let createdCount = 0;
  let skippedDuplicateCount = 0;
  let skippedUnsupportedCount = 0;
  const savedTabIds = [];

  for (const cat of categories) {
    const validTabs = (cat.tabs || []).filter((t) => isBookmarkableUrl(t.url));
    skippedUnsupportedCount += (cat.tabs || []).length - validTabs.length;
    if (validTabs.length === 0) continue;

    let catFolder;
    if (mode === 'merge') {
      const catRes = await findOrCreateFolder(baseFolder.id, cat.name);
      catFolder = catRes.folder;
      if (catRes.created) foldersCreated += 1;
    } else {
      catFolder = await chrome.bookmarks.create({
        parentId: baseFolder.id,
        title: cat.name,
      });
      foldersCreated += 1;
    }

    // Recolectar URLs ya existentes en esta carpeta para no duplicar
    const existingChildren = await chrome.bookmarks.getChildren(catFolder.id);
    const existingKeys = new Set(
      existingChildren
        .filter((node) => Boolean(node.url))
        .map((node) => normalizeUrlForDedup(node.url))
    );

    for (const tab of validTabs) {
      const dedupKey = normalizeUrlForDedup(tab.url);
      if (existingKeys.has(dedupKey)) {
        skippedDuplicateCount += 1;
        savedTabIds.push(tab.id);
        continue;
      }
      await chrome.bookmarks.create({
        parentId: catFolder.id,
        title: tab.title || tab.url,
        url: tab.url,
      });
      existingKeys.add(dedupKey);
      createdCount += 1;
      savedTabIds.push(tab.id);
    }
  }

  return {
    mode,
    targetFolderId: baseFolder.id,
    targetFolderTitle: baseFolder.title,
    foldersCreated,
    createdCount,
    skippedDuplicateCount,
    skippedUnsupportedCount,
    savedTabIds,
  };
}
