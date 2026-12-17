import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSavedGroupRecord,
  exportSavedGroupsJson,
  filterSavedGroups,
  isRestorableUrl,
  parseSavedGroupsImport,
} from '../src/core/saved-groups.js';

test('isRestorableUrl permite http/https/file y rechaza chrome:// o javascript:', () => {
  assert.equal(isRestorableUrl('https://github.com/upszot/TabIndex'), true);
  assert.equal(isRestorableUrl('file:///home/user/doc.pdf'), true);
  assert.equal(isRestorableUrl('chrome://extensions/'), false);
  assert.equal(isRestorableUrl('javascript:alert(1)'), false);
});

test('createSavedGroupRecord filtra URLs internas, deduplica y conserva metadatos del grupo', () => {
  const category = {
    id: 'chrome-group:pert',
    name: 'Pert',
    icon: '🗂️',
    tabGroupColor: 'green',
    tabs: [
      { id: 1, title: 'Docs A', url: 'https://pert.example.com/a?utm_source=x' },
      { id: 2, title: 'Docs A dup', url: 'https://pert.example.com/a' },
      { id: 3, title: 'Repo', url: 'https://gitlab.example.com/pert/app' },
      { id: 4, title: 'Chrome Settings', url: 'chrome://settings/' },
    ],
  };

  const { record, sourceTabIds, skippedUnsupportedCount } = createSavedGroupRecord(category, {
    name: 'Pert — Sprint 12',
    color: 'green',
  });

  assert.equal(record.name, 'Pert — Sprint 12');
  assert.equal(record.tabGroupColor, 'green');
  assert.equal(record.tabs.length, 2);
  assert.deepEqual(sourceTabIds, [1, 2, 3]);
  assert.equal(skippedUnsupportedCount, 1);
});

test('filterSavedGroups busca por nombre de grupo, título y URL', () => {
  const groups = [
    {
      id: 'g1',
      name: 'Pert',
      tabs: [{ title: 'Tablero Jira', url: 'https://jira.empresa.com/pert', cleanHostname: 'jira.empresa.com' }],
    },
    {
      id: 'g2',
      name: 'IA',
      tabs: [{ title: 'Claude', url: 'https://claude.ai/chat', cleanHostname: 'claude.ai' }],
    },
  ];

  assert.equal(filterSavedGroups(groups, 'pert').length, 1);
  assert.equal(filterSavedGroups(groups, 'claude.ai').length, 1);
  assert.equal(filterSavedGroups(groups, 'inexistente').length, 0);
});

test('exportSavedGroupsJson y parseSavedGroupsImport hacen round-trip y validan errores', () => {
  const { record } = createSavedGroupRecord({
    name: 'Pert',
    tabGroupColor: 'green',
    tabs: [{ id: 1, title: 'GitLab', url: 'https://gitlab.com/pert' }],
  });

  const json = exportSavedGroupsJson([record]);
  const imported = parseSavedGroupsImport(json);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].name, 'Pert');
  assert.equal(imported[0].tabs[0].url, 'https://gitlab.com/pert');

  assert.throws(() => parseSavedGroupsImport('{bad json'), /JSON válido/);
  assert.throws(() => parseSavedGroupsImport('{"groups":[]}'), /No se encontraron grupos/);
});
