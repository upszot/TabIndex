import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBalancedAssignments,
  buildWindowPlan,
  clampWindowCount,
  summarizeWindowPlan,
} from '../src/core/window-planner.js';

const sampleCategories = [
  {
    id: 'desarrollo',
    name: 'Desarrollo y Código',
    tabGroupColor: 'blue',
    tabs: [
      { id: 1, pinned: false, windowIncognito: false },
      { id: 2, pinned: false, windowIncognito: false },
      { id: 3, pinned: false, windowIncognito: false },
      { id: 4, pinned: true, windowIncognito: false },
    ],
  },
  {
    id: 'chrome-group:pert',
    name: 'Pert',
    tabGroupColor: 'green',
    tabs: [
      { id: 5, pinned: false, windowIncognito: false },
      { id: 6, pinned: false, windowIncognito: false },
      { id: 7, pinned: false, windowIncognito: false },
    ],
  },
  {
    id: 'ia-datos',
    name: 'IA y Ciencia de Datos',
    tabGroupColor: 'purple',
    tabs: [
      { id: 8, pinned: false, windowIncognito: false },
      { id: 9, pinned: false, windowIncognito: true },
    ],
  },
  {
    id: 'noticias',
    name: 'Noticias',
    tabGroupColor: 'orange',
    tabs: [{ id: 10, pinned: false, windowIncognito: false }],
  },
];

test('clampWindowCount acota el número de ventanas al rango 1..12', () => {
  assert.equal(clampWindowCount(0), 1);
  assert.equal(clampWindowCount(25), 12);
  assert.equal(clampWindowCount('4'), 4);
  assert.equal(clampWindowCount('invalid'), 2);
});

test('buildBalancedAssignments distribuye temas equilibradamente y respeta skip', () => {
  const assignments = buildBalancedAssignments(sampleCategories, 2, ['noticias']);
  assert.equal(assignments.noticias, 'skip');
  // desarrollo (4) -> win 0, pert (3) -> win 1, ia-datos (2) -> win 1 (carga 4 vs 5)
  assert.equal(assignments.desarrollo, 0);
  assert.equal(assignments['chrome-group:pert'], 1);
  assert.equal(assignments['ia-datos'], 1);
});

test('buildWindowPlan soporta modo custom-count con nombres personalizados y skip', () => {
  const plan = buildWindowPlan(sampleCategories, {
    mode: 'custom-count',
    windowCount: 2,
    windowNames: ['Trabajo', 'Estudio'],
    assignments: {
      desarrollo: 0,
      'chrome-group:pert': 0,
      'ia-datos': 1,
      noticias: 'skip',
    },
  });

  assert.equal(plan.totalWindows, 2);
  assert.equal(plan.windows[0].name, 'Trabajo');
  assert.equal(plan.windows[0].categories.length, 2);
  assert.equal(plan.windows[0].totalTabs, 7);
  assert.equal(plan.windows[1].name, 'Estudio');
  assert.equal(plan.windows[1].totalTabs, 2);
  assert.equal(plan.skippedCategories.length, 1);
  assert.equal(plan.skippedCategories[0].id, 'noticias');
});

test('buildWindowPlan soporta modos one-per-topic y single-window', () => {
  const onePer = buildWindowPlan(sampleCategories, {
    mode: 'one-per-topic',
    selectedCategoryIds: ['desarrollo', 'chrome-group:pert'],
  });
  assert.equal(onePer.totalWindows, 2);
  assert.equal(onePer.skippedCategories.length, 2);

  const single = buildWindowPlan(sampleCategories, {
    mode: 'single-window',
    selectedCategoryIds: ['desarrollo', 'ia-datos'],
  });
  assert.equal(single.totalWindows, 1);
  assert.equal(single.windows[0].categories.length, 2);
  assert.equal(single.windows[0].totalTabs, 6);
});

test('summarizeWindowPlan descuenta correctamente pestañas fijadas e incógnito', () => {
  const plan = buildWindowPlan(sampleCategories, {
    mode: 'custom-count',
    windowCount: 2,
    assignments: {
      desarrollo: 0,
      'chrome-group:pert': 0,
      'ia-datos': 1,
      noticias: 'skip',
    },
  });

  const summary = summarizeWindowPlan(plan, { skipPinned: true });
  assert.equal(summary.plannedWindowsCount, 2);
  assert.equal(summary.movableTabsCount, 7); // 9 totales en plan - 1 pinned - 1 incognito
  assert.equal(summary.groupsToCreateCount, 3);
  assert.equal(summary.skippedPinnedCount, 1);
  assert.equal(summary.skippedIncognitoCount, 1);
  assert.equal(summary.untouchedCategoriesCount, 1);
  assert.equal(summary.untouchedTabsCount, 1);
});
