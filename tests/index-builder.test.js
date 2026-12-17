import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTabIndex, filterIndex } from '../src/core/index-builder.js';

const sampleWindows = [
  {
    id: 100,
    focused: true,
    incognito: false,
    tabs: [
      { id: 1, index: 0, title: 'GitHub Repo', url: 'https://github.com/org/repo', pinned: true, active: false },
      { id: 2, index: 1, title: 'YouTube Talk', url: 'https://www.youtube.com/watch?v=abc&utm_source=x', pinned: false, active: true },
      { id: 3, index: 2, title: 'Random Page', url: 'https://random-xyz.example/', pinned: false, active: false },
    ],
  },
  {
    id: 200,
    focused: false,
    incognito: false,
    tabs: [
      { id: 4, index: 0, title: 'YouTube Talk copy', url: 'https://youtube.com/watch?v=abc#t=10', pinned: false, active: false },
      { id: 5, index: 1, title: 'GitHub Repo copy', url: 'https://github.com/org/repo/', pinned: false, active: true },
    ],
  },
];

test('buildTabIndex agrega ventanas, métricas, orden y detecta duplicados normalizados', () => {
  const index = buildTabIndex(sampleWindows, { generatedAt: '2026-12-17T12:00:00.000Z' });

  assert.equal(index.summary.totalWindows, 2);
  assert.equal(index.summary.totalTabs, 5);
  assert.equal(index.summary.duplicateGroupsCount, 2);
  assert.equal(index.summary.duplicateTabsCount, 2);

  // "otros" siempre queda al final
  const lastCat = index.categories[index.categories.length - 1];
  assert.equal(lastCat.id, 'otros');

  // Para GitHub, conserva la pestaña fijada (id 1) aunque la id 5 esté activa
  const ghDup = index.duplicates.find((d) => d.dedupKey.includes('github.com'));
  assert.equal(ghDup.keepTabId, 1);
  assert.deepEqual(ghDup.removableTabIds, [5]);

  // Para YouTube, conserva la activa en ventana enfocada (id 2)
  const ytDup = index.duplicates.find((d) => d.dedupKey.includes('youtube.com'));
  assert.equal(ytDup.keepTabId, 2);
  assert.deepEqual(ytDup.removableTabIds, [4]);
});

test('buildTabIndex aplica aiOverrides sobre la clasificación local', () => {
  const overrides = new Map([[3, { categoryName: 'Investigación Especial', reason: 'IA test' }]]);
  const index = buildTabIndex(sampleWindows, { aiOverrides: overrides });

  const customCat = index.categories.find((c) => c.name === 'Investigación Especial');
  assert.ok(customCat);
  assert.equal(customCat.tabCount, 1);
  assert.equal(customCat.tabs[0].id, 3);
  assert.equal(customCat.tabs[0].category.classifiedByAI, true);
});

test('filterIndex filtra por búsqueda, ventana y duplicados sin mutar el índice original', () => {
  const index = buildTabIndex(sampleWindows);

  const byWindow = filterIndex(index, { windowId: 200 });
  assert.equal(byWindow.filteredSummary.visibleTabs, 2);
  assert.equal(index.summary.totalTabs, 5);

  const byQuery = filterIndex(index, { query: 'youtube' });
  assert.equal(byQuery.filteredSummary.visibleTabs, 2);
  assert.equal(byQuery.filteredSummary.visibleCategories, 1);

  const onlyDups = filterIndex(index, { onlyDuplicates: true });
  assert.equal(onlyDups.filteredSummary.visibleTabs, 4);
});

test('buildTabIndex preserva estados de memoria y último acceso de Chrome', () => {
  const ts = 1765980000000;
  const index = buildTabIndex([
    {
      id: 1,
      tabs: [
        {
          id: 99,
          title: 'Docs',
          url: 'https://docs.google.com/document/d/1',
          discarded: true,
          frozen: false,
          audible: true,
          lastAccessed: ts,
        },
      ],
    },
  ]);

  const tab = index.categories[0].tabs[0];
  assert.equal(tab.discarded, true);
  assert.equal(tab.frozen, false);
  assert.equal(tab.audible, true);
  assert.equal(tab.lastAccessed, ts);
});

test('buildTabIndex protege grupos manuales de Chrome (PERT) incluso cuando se aplican aiOverrides', () => {
  const index = buildTabIndex(
    [
      {
        id: 1,
        tabs: [
          { id: 10, title: 'Docs PERT', url: 'https://docs.google.com/doc/1', groupId: 77 },
          { id: 11, title: 'Otra pestaña', url: 'https://example.org/foo', groupId: -1 },
        ],
      },
    ],
    {
      chromeTabGroups: [{ id: 77, title: 'PERT', color: 'purple', windowId: 1 }],
      respectChromeTabGroups: true,
      aiOverrides: new Map([
        [10, { categoryName: 'Trabajo Genérico' }],
        [11, { categoryName: 'Lecturas' }],
      ]),
    }
  );

  const pertCat = index.categories.find((c) => c.name === 'PERT');
  assert.ok(pertCat);
  assert.equal(pertCat.isChromeGroup, true);
  assert.deepEqual(pertCat.chromeGroupIds, [77]);
  assert.equal(pertCat.tabs[0].id, 10);
  assert.equal(index.summary.chromeGroupsCount, 1);

  const aiCat = index.categories.find((c) => c.name === 'Lecturas');
  assert.ok(aiCat);
  assert.equal(aiCat.tabs[0].id, 11);
});
