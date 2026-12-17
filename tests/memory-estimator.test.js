import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTabIndex } from '../src/core/index-builder.js';
import {
  buildMemoryReport,
  estimateTabMemory,
  formatBytes,
  formatIdleDuration,
} from '../src/core/memory-estimator.js';

const NOW = Date.UTC(2026, 11, 17, 15, 0, 0);

test('estimateTabMemory reporta 0 MB e impacto 0 para pestañas hibernadas (discarded)', () => {
  const res = estimateTabMemory(
    {
      url: 'https://www.figma.com/file/abc',
      cleanHostname: 'figma.com',
      discarded: true,
      lastAccessed: NOW - 5 * 60 * 60 * 1000,
    },
    NOW
  );
  assert.equal(res.memoryState, 'discarded');
  assert.equal(res.estimatedMB, 0);
  assert.equal(res.impactScore, 0);
  assert.equal(res.canDiscard, false);
});

test('estimateTabMemory diferencia perfiles de peso y bonifica audio y tiempo inactivo', () => {
  const figma = estimateTabMemory(
    { url: 'https://www.figma.com/file/1', cleanHostname: 'figma.com', discarded: false, lastAccessed: NOW - 3 * 60 * 60 * 1000 },
    NOW
  );
  const wiki = estimateTabMemory(
    { url: 'https://es.wikipedia.org/wiki/Chrome', cleanHostname: 'es.wikipedia.org', discarded: false, lastAccessed: NOW - 3 * 60 * 60 * 1000 },
    NOW
  );
  const ytAudio = estimateTabMemory(
    { url: 'https://www.youtube.com/watch?v=1', cleanHostname: 'youtube.com', audible: true, discarded: false, lastAccessed: NOW },
    NOW
  );
  const ytSilent = estimateTabMemory(
    { url: 'https://www.youtube.com/watch?v=1', cleanHostname: 'youtube.com', audible: false, discarded: false, lastAccessed: NOW },
    NOW
  );

  assert.ok(figma.estimatedMB > wiki.estimatedMB);
  assert.ok(ytAudio.estimatedMB > ytSilent.estimatedMB);
  assert.equal(ytAudio.memoryStateLabel, 'Activa (Audio)');
});

test('buildMemoryReport ordena por impacto, consumo estimado y tiempo sin usar', () => {
  const index = buildTabIndex([
    {
      id: 1,
      focused: true,
      tabs: [
        {
          id: 1,
          index: 0,
          title: 'Wikipedia vieja',
          url: 'https://es.wikipedia.org/wiki/Linux',
          discarded: false,
          lastAccessed: NOW - 72 * 60 * 60 * 1000, // 3 días
        },
        {
          id: 2,
          index: 1,
          title: 'Figma reciente',
          url: 'https://www.figma.com/file/123',
          discarded: false,
          lastAccessed: NOW - 2 * 60 * 60 * 1000, // 2 horas
        },
        {
          id: 3,
          index: 2,
          title: 'YouTube hibernado',
          url: 'https://www.youtube.com/watch?v=xyz',
          discarded: true,
          lastAccessed: NOW - 48 * 60 * 60 * 1000,
        },
      ],
    },
  ]);

  const byMemory = buildMemoryReport(index, { sortBy: 'memory', nowMs: NOW });
  assert.equal(byMemory.tabs[0].id, 2); // Figma primero en MB
  assert.equal(byMemory.tabs[2].id, 3); // Hibernada última (0 MB)
  assert.equal(byMemory.summary.activeInRamCount, 2);
  assert.equal(byMemory.summary.discardedCount, 1);
  assert.equal(byMemory.summary.idleOverThresholdCount, 2);

  const byIdle = buildMemoryReport(index, { sortBy: 'idle', nowMs: NOW });
  assert.equal(byIdle.tabs[0].id, 1); // 3 días sin usar primero
});

test('formatIdleDuration y formatBytes formatean correctamente en español', () => {
  assert.equal(formatIdleDuration(30 * 1000), 'Activa ahora');
  assert.equal(formatIdleDuration(25 * 60 * 1000), 'hace 25 min');
  assert.equal(formatIdleDuration(5 * 60 * 60 * 1000), 'hace 5 h');
  assert.equal(formatIdleDuration(24 * 60 * 60 * 1000), 'hace 1 día');
  assert.equal(formatIdleDuration(3 * 24 * 60 * 60 * 1000), 'hace 3 días');

  assert.equal(formatBytes(512 * 1024 * 1024), '512 MB');
  assert.equal(formatBytes(16 * 1024 ** 3), '16.0 GB');
});
