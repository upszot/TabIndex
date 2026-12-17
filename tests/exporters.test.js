import assert from 'node:assert/strict';
import test from 'node:test';
import { exportToHtml, exportToJson, exportToMarkdown } from '../src/core/exporters.js';
import { buildTabIndex } from '../src/core/index-builder.js';

const mockIndex = buildTabIndex(
  [
    {
      id: 1,
      focused: true,
      tabs: [
        {
          id: 10,
          index: 0,
          title: 'Docs [v2] <script>alert(1)</script>',
          url: 'https://github.com/org/repo (1)',
        },
        {
          id: 11,
          index: 1,
          title: 'Malicious Link',
          url: 'javascript:alert(1)',
        },
      ],
    },
  ],
  { generatedAt: '2026-12-17T12:00:00.000Z' }
);

test('exportToMarkdown genera TOC, secciones y escapa corchetes y paréntesis', () => {
  const md = exportToMarkdown(mockIndex);
  assert.match(md, /^# Índice Temático de Pestañas/m);
  assert.match(md, /## Tabla de contenidos/);
  assert.match(md, /Docs \\\[v2\\\]/);
  assert.match(md, /https:\/\/github\.com\/org\/repo%20\(1%29/);
});

test('exportToHtml genera HTML5 seguro escapando XSS y neutralizando esquemas peligrosos', () => {
  const html = exportToHtml(mockIndex);
  assert.match(html, /^<!DOCTYPE html>/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(html, /href="javascript:/);
  assert.match(html, /href="#"/);
});

test('exportToJson devuelve JSON válido con el resumen original', () => {
  const json = exportToJson(mockIndex);
  const parsed = JSON.parse(json);
  assert.equal(parsed.summary.totalTabs, 2);
  assert.equal(parsed.summary.totalWindows, 1);
});
