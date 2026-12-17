import assert from 'node:assert/strict';
import test from 'node:test';
import { categorizeTab } from '../src/core/categorizer.js';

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
