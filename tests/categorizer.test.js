import assert from 'node:assert/strict';
import test from 'node:test';
import { categorizeTab } from '../src/core/categorizer.js';
import { DEFAULT_TAXONOMY, mergeTaxonomy } from '../src/core/default-taxonomy.js';

test('categorizeTab clasifica dominios conocidos con precisión', () => {
  assert.equal(
    categorizeTab({ url: 'https://github.com/openai/openai-node', title: 'Repo' }).categoryId,
    'desarrollo'
  );
  assert.equal(
    categorizeTab({ url: 'https://www.youtube.com/watch?v=123', title: 'Video' }).categoryId,
    'video-entretenimiento'
  );
  assert.equal(
    categorizeTab({ url: 'https://claude.ai/chat/1', title: 'Claude' }).categoryId,
    'ia-datos'
  );
  assert.equal(
    categorizeTab({ url: 'https://www.mercadolibre.com.ar/item', title: 'Auriculares' }).categoryId,
    'compras'
  );
});

test('categorizeTab distingue subdominios específicos de Google', () => {
  assert.equal(
    categorizeTab({ url: 'https://docs.google.com/document/d/1', title: 'Informe' }).categoryId,
    'trabajo-productividad'
  );
  assert.equal(
    categorizeTab({ url: 'https://colab.research.google.com/drive/1', title: 'Notebook' }).categoryId,
    'ia-datos'
  );
  assert.equal(
    categorizeTab({ url: 'https://scholar.google.com/scholar?q=ai', title: 'Papers' }).categoryId,
    'documentacion'
  );
});

test('categorizeTab clasifica por palabras clave en ruta y título para dominios desconocidos', () => {
  const res = categorizeTab({
    url: 'https://sitio-desconocido.org/cursos/python',
    title: 'Curso completo para aprender programación',
  });
  assert.equal(res.categoryId, 'educacion');
});

test('categorizeTab asigna URLs internas a sistema y sin coincidencias a otros', () => {
  assert.equal(
    categorizeTab({ url: 'chrome://settings/', title: 'Configuración' }).categoryId,
    'sistema'
  );
  assert.equal(
    categorizeTab({ url: 'https://ejemplo-neutro-xyz.org/hola', title: 'Página personal' }).categoryId,
    'otros'
  );
});

test('categorizeTab prioriza reglas personalizadas (incluyendo nuevos temas y regex seguro)', () => {
  const rules = [
    { id: 'r1', enabled: false, matchType: 'domain', pattern: 'github.com', categoryName: 'Deshabilitada' },
    { id: 'r2', enabled: true, matchType: 'regex', pattern: '[invalid(', categoryName: 'Rota' },
    { id: 'r3', enabled: true, matchType: 'domain', pattern: 'intranet.empresa.com', categoryName: 'Cliente Acme', color: 'orange' },
    { id: 'r4', enabled: true, matchType: 'title', pattern: 'factura 2026', categoryName: 'Finanzas y Banca' },
  ];

  // La regla deshabilitada no afecta github.com
  assert.equal(
    categorizeTab({ url: 'https://github.com/a/b', title: 'Repo' }, { customRules: rules }).categoryId,
    'desarrollo'
  );

  // Subdominio coincide con regla de dominio y crea tema personalizado
  const custom = categorizeTab(
    { url: 'https://portal.intranet.empresa.com/home', title: 'Inicio' },
    { customRules: rules }
  );
  assert.equal(custom.categoryName, 'Cliente Acme');
  assert.equal(custom.tabGroupColor, 'orange');

  // Regla por título reutiliza categoría existente
  const byTitle = categorizeTab(
    { url: 'https://ejemplo.org/doc', title: 'Resumen Factura 2026' },
    { customRules: rules }
  );
  assert.equal(byTitle.categoryId, 'finanzas');
});

test('categorizeTab respeta Chrome Tab Groups manuales (ej. PERT) por encima de la clasificación automática', () => {
  const chromeTabGroups = [{ id: 42, title: 'PERT', color: 'orange', windowId: 1 }];
  const tab = {
    id: 10,
    groupId: 42,
    url: 'https://github.com/miempresa/pert-repo',
    title: 'PERT Repo',
  };

  // Por defecto (respectChromeTabGroups = true) conserva el grupo PERT
  const kept = categorizeTab(tab, { chromeTabGroups });
  assert.equal(kept.categoryName, 'PERT');
  assert.equal(kept.tabGroupColor, 'orange');
  assert.equal(kept.fromChromeGroup, true);
  assert.equal(kept.chromeGroupId, 42);

  // Si se desactiva respectChromeTabGroups, clasifica automáticamente como Desarrollo
  const auto = categorizeTab(tab, { chromeTabGroups, respectChromeTabGroups: false });
  assert.equal(auto.categoryId, 'desarrollo');
  assert.equal(Boolean(auto.fromChromeGroup), false);
});

test('mergeTaxonomy permite editar temas por defecto y agregar temas personalizados nuevos', () => {
  const merged = mergeTaxonomy(DEFAULT_TAXONOMY, [
    {
      id: 'desarrollo',
      name: 'Dev & Infra',
      icon: '🛠️',
      tabGroupColor: 'cyan',
      domains: ['intranet.dev.local'],
    },
    {
      id: 'pert',
      name: 'PERT',
      icon: '📌',
      tabGroupColor: 'orange',
      domains: ['pert.miempresa.com'],
      titleKeywords: ['pert'],
    },
  ]);

  const dev = merged.find((c) => c.id === 'desarrollo');
  assert.equal(dev.name, 'Dev & Infra');
  assert.equal(dev.icon, '🛠️');
  assert.equal(dev.tabGroupColor, 'cyan');
  assert.equal(dev.isEditedDefault, true);
  assert.ok(dev.domains.includes('intranet.dev.local'));
  assert.ok(dev.domains.includes('github.com'));

  const pert = categorizeTab(
    { url: 'https://pert.miempresa.com/tablero', title: 'Tablero' },
    { taxonomy: merged }
  );
  assert.equal(pert.categoryId, 'pert');
  assert.equal(pert.categoryName, 'PERT');
  assert.equal(pert.tabGroupColor, 'orange');
});

test('categorizeTab respeta manualTabAssignments sobre reglas automáticas y grupos Chrome (Drag & Drop local)', () => {
  const chromeTabGroups = [{ id: 42, title: 'PERT', color: 'orange', windowId: 1 }];

  // Sacar manualmente una pestaña de PERT hacia Desarrollo (solo en TabIndex hasta aplicar)
  const movedOut = categorizeTab(
    { id: 10, groupId: 42, url: 'https://github.com/org/special-doc', title: 'Special' },
    {
      chromeTabGroups,
      respectChromeTabGroups: true,
      manualTabAssignments: {
        'https://github.com/org/special-doc': { categoryId: 'desarrollo', categoryName: 'Desarrollo y Código' },
      },
    }
  );
  assert.equal(movedOut.categoryId, 'desarrollo');
  assert.equal(movedOut.isManualAssignment, true);

  // Arrastrar una pestaña suelta DENTRO de la tarjeta PERT [Grupo Chrome]
  const movedIn = categorizeTab(
    { id: 11, groupId: -1, url: 'https://example.org/pert-doc', title: 'Pert Doc' },
    {
      chromeTabGroups,
      respectChromeTabGroups: true,
      manualTabAssignments: {
        'https://example.org/pert-doc': {
          categoryId: 'chrome-group:pert',
          categoryName: 'PERT',
          icon: '🗂️',
          color: 'orange',
        },
      },
    }
  );
  assert.equal(movedIn.categoryId, 'chrome-group:pert');
  assert.equal(movedIn.categoryName, 'PERT');
  assert.equal(movedIn.fromChromeGroup, true);
  assert.equal(movedIn.isManualAssignment, true);
});
