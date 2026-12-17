import { escapeHtml, safeHref, slugify } from './url-utils.js';

function formatReadableDate(isoString) {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(isoString));
  } catch {
    return isoString || '';
  }
}

function escapeMarkdownText(text) {
  return String(text || '')
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/\r?\n/g, ' ')
    .trim();
}

function formatMarkdownUrl(url) {
  return String(url || '').replace(/\s/g, '%20').replace(/\)/g, '%29');
}

/**
 * Exporta el índice temático a un documento Markdown limpio con tabla de contenidos.
 */
export function exportToMarkdown(index, options = {}) {
  const {
    title = 'Índice Temático de Pestañas',
    includeWindowTag = true,
    includeDomain = false,
  } = options;

  const lines = [];
  const summary = index.summary || {};

  lines.push(`# ${title}`);
  lines.push('');
  lines.push(`> Generado el **${formatReadableDate(index.generatedAt)}** · **${summary.totalTabs ?? 0}** pestañas en **${summary.totalWindows ?? 0}** ventanas · **${summary.totalCategories ?? 0}** temas`);
  lines.push('');

  // Tabla de contenidos
  lines.push('## Tabla de contenidos');
  lines.push('');
  for (const cat of index.categories || []) {
    const anchor = slugify(cat.name);
    lines.push(`- [${escapeMarkdownText(cat.name)}](#${anchor}) (${cat.tabs.length})`);
  }
  lines.push('');

  // Secciones por tema
  for (const cat of index.categories || []) {
    lines.push(`## ${cat.name}`);
    lines.push('');
    for (const tab of cat.tabs) {
      const safeTitle = escapeMarkdownText(tab.title || tab.url);
      const safeUrl = formatMarkdownUrl(tab.url);
      const metaParts = [];
      if (includeDomain && tab.cleanHostname) metaParts.push(tab.cleanHostname);
      if (includeWindowTag && tab.windowNumber) metaParts.push(`Ventana ${tab.windowNumber}`);
      if (tab.pinned) metaParts.push('Fijada');
      const suffix = metaParts.length > 0 ? ` _(${metaParts.join(' · ')})_` : '';
      lines.push(`- [${safeTitle}](${safeUrl})${suffix}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * Exporta el índice a un archivo HTML5 autocontenido, navegable y con buscador offline.
 */
export function exportToHtml(index, options = {}) {
  const { title = 'Índice Temático de Pestañas' } = options;
  const summary = index.summary || {};
  const formattedDate = formatReadableDate(index.generatedAt);

  const tocItems = (index.categories || [])
    .map((cat) => {
      const id = escapeHtml(cat.id);
      const name = escapeHtml(cat.name);
      const color = escapeHtml(cat.accentHex || '#3b82f6');
      return `<li><a href="#cat-${id}"><span class="dot" style="background:${color}"></span><span class="toc-name">${name}</span><span class="badge">${cat.tabs.length}</span></a></li>`;
    })
    .join('\n          ');

  const sections = (index.categories || [])
    .map((cat) => {
      const id = escapeHtml(cat.id);
      const name = escapeHtml(cat.name);
      const icon = escapeHtml(cat.icon || '📁');
      const color = escapeHtml(cat.accentHex || '#3b82f6');
      const items = cat.tabs
        .map((tab) => {
          const href = escapeHtml(safeHref(tab.url));
          const tabTitle = escapeHtml(tab.title || tab.url);
          const displayUrl = escapeHtml(tab.url);
          const host = escapeHtml(tab.cleanHostname || '');
          const winLabel = tab.windowNumber ? `V${tab.windowNumber}` : '';
          const searchData = escapeHtml(`${tab.title} ${tab.url} ${cat.name}`.toLowerCase());
          return `<li class="tab-item" data-search="${searchData}">
            <a class="tab-link" href="${href}" target="_blank" rel="noopener noreferrer">
              <span class="tab-title">${tabTitle}</span>
              <span class="tab-url">${displayUrl}</span>
            </a>
            <div class="tab-meta">
              ${host ? `<span class="chip">${host}</span>` : ''}
              ${winLabel ? `<span class="chip chip-win">${escapeHtml(winLabel)}</span>` : ''}
            </div>
          </li>`;
        })
        .join('\n          ');

      return `<section class="cat-card" id="cat-${id}">
        <header class="cat-header" style="border-left: 4px solid ${color}">
          <h2><span>${icon}</span> ${name}</h2>
          <span class="badge">${cat.tabs.length}</span>
        </header>
        <ul class="tab-list">
          ${items}
        </ul>
      </section>`;
    })
    .join('\n      ');

  return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      --bg: #f8fafc;
      --surface: #ffffff;
      --border: #e2e8f0;
      --text: #0f172a;
      --muted: #64748b;
      --accent: #3b82f6;
      --chip-bg: #f1f5f9;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0f172a;
        --surface: #1e293b;
        --border: #334155;
        --text: #f1f5f9;
        --muted: #94a3b8;
        --accent: #60a5fa;
        --chip-bg: #0f172a;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: var(--bg);
      color: var(--text);
      line-height: 1.5;
    }
    .layout {
      display: grid;
      grid-template-columns: 270px 1fr;
      min-height: 100vh;
    }
    aside {
      border-right: 1px solid var(--border);
      background: var(--surface);
      padding: 20px 16px;
      position: sticky;
      top: 0;
      height: 100vh;
      overflow-y: auto;
    }
    aside h1 {
      font-size: 1.05rem;
      margin: 0 0 6px;
    }
    .subtitle {
      font-size: 0.8rem;
      color: var(--muted);
      margin: 0 0 16px;
    }
    .toc {
      list-style: none;
      padding: 0;
      margin: 0;
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .toc a {
      display: flex;
      align-items: center;
      gap: 8px;
      text-decoration: none;
      color: var(--text);
      padding: 7px 10px;
      border-radius: 8px;
      font-size: 0.88rem;
    }
    .toc a:hover { background: var(--chip-bg); }
    .dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
    .toc-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .badge {
      background: var(--chip-bg);
      color: var(--muted);
      font-size: 0.75rem;
      padding: 2px 8px;
      border-radius: 999px;
      font-weight: 600;
    }
    main {
      padding: 24px 32px;
      max-width: 1100px;
      width: 100%;
    }
    .toolbar {
      display: flex;
      gap: 12px;
      align-items: center;
      margin-bottom: 20px;
      flex-wrap: wrap;
    }
    #search {
      flex: 1;
      min-width: 240px;
      padding: 10px 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-size: 0.92rem;
    }
    .cat-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      margin-bottom: 18px;
      overflow: hidden;
    }
    .cat-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 16px;
      border-bottom: 1px solid var(--border);
    }
    .cat-header h2 { margin: 0; font-size: 1rem; display: flex; align-items: center; gap: 8px; }
    .tab-list { list-style: none; padding: 0; margin: 0; }
    .tab-item {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 16px;
      border-bottom: 1px solid var(--border);
    }
    .tab-item:last-child { border-bottom: none; }
    .tab-link {
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1;
      text-decoration: none;
      color: inherit;
    }
    .tab-title {
      font-weight: 500;
      font-size: 0.92rem;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tab-link:hover .tab-title { color: var(--accent); text-decoration: underline; }
    .tab-url {
      font-size: 0.78rem;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .tab-meta { display: flex; gap: 6px; flex-shrink: 0; }
    .chip {
      font-size: 0.74rem;
      padding: 2px 8px;
      border-radius: 6px;
      background: var(--chip-bg);
      color: var(--muted);
    }
    .hidden { display: none !important; }
    @media (max-width: 820px) {
      .layout { grid-template-columns: 1fr; }
      aside { position: static; height: auto; border-right: none; border-bottom: 1px solid var(--border); }
      main { padding: 16px; }
    }
  </style>
</head>
<body>
  <div class="layout">
    <aside>
      <h1>${escapeHtml(title)}</h1>
      <p class="subtitle">${escapeHtml(formattedDate)} · ${summary.totalTabs ?? 0} pestañas · ${summary.totalWindows ?? 0} ventanas</p>
      <ul class="toc">
        ${tocItems}
      </ul>
    </aside>
    <main>
      <div class="toolbar">
        <input id="search" type="search" placeholder="Filtrar por título, URL o tema..." autocomplete="off" />
        <span id="counter" class="badge">${summary.totalTabs ?? 0} pestañas</span>
      </div>
      ${sections}
    </main>
  </div>
  <script>
    (function () {
      const input = document.getElementById('search');
      const counter = document.getElementById('counter');
      const cards = Array.from(document.querySelectorAll('.cat-card'));
      input.addEventListener('input', function () {
        const q = input.value.trim().toLowerCase();
        let visible = 0;
        cards.forEach(function (card) {
          let cardVisible = 0;
          card.querySelectorAll('.tab-item').forEach(function (item) {
            const match = !q || (item.dataset.search || '').includes(q);
            item.classList.toggle('hidden', !match);
            if (match) { cardVisible++; visible++; }
          });
          card.classList.toggle('hidden', cardVisible === 0);
        });
        counter.textContent = visible + ' pestañas';
      });
    })();
  </script>
</body>
</html>`;
}

/**
 * Exporta el índice completo a JSON formateado.
 */
export function exportToJson(index) {
  return JSON.stringify(index, null, 2);
}
