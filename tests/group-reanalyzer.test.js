import assert from 'node:assert/strict';
import test from 'node:test';
import { buildReanalysisProposal } from '../src/core/group-reanalyzer.js';
import { buildTabIndex } from '../src/core/index-builder.js';

const sampleChromeGroups = [
  { id: 10, title: 'Pert', color: 'green', windowId: 1 },
  { id: 20, title: 'Mezclado', color: 'grey', windowId: 1 },
  { id: 30, title: 'Grupo 1', color: 'blue', windowId: 2 },
];

const sampleIndex = buildTabIndex(
  [
    {
      id: 1,
      tabs: [
        { id: 1, title: 'Pert Jira', url: 'https://jira.empresa.com/pert', groupId: 10 },
        { id: 2, title: 'GitHub Repo', url: 'https://github.com/org/repo', groupId: 20 },
        { id: 3, title: 'YouTube Video', url: 'https://www.youtube.com/watch?v=123', groupId: 20 },
        { id: 4, title: 'Claude Chat', url: 'https://claude.ai/chat/1', groupId: 20 },
      ],
    },
    {
      id: 2,
      tabs: [
        { id: 5, title: 'GitHub PR', url: 'https://github.com/org/pr', groupId: 30 },
        { id: 6, title: 'StackOverflow', url: 'https://stackoverflow.com/questions/1', groupId: 30 },
      ],
    },
  ],
  {
    chromeTabGroups: sampleChromeGroups,
    respectChromeTabGroups: true,
  }
);

test('buildReanalysisProposal re-analiza solo los grupos tildados sin tocar los demás (ej. Pert)', () => {
  const proposal = buildReanalysisProposal(sampleIndex, ['chrome-group:mezclado']);

  assert.equal(proposal.summary.selectedGroupsCount, 1);
  assert.equal(proposal.summary.totalTabs, 3);
  assert.equal(proposal.summary.movedTabsCount, 3);
  assert.equal(proposal.summary.resultingGroupsCount, 3);

  // Confirmar que Pert (tab 1) no está incluido en el re-análisis
  const allProposedTabIds = proposal.proposedGroups.flatMap((g) => g.tabs.map((t) => t.id));
  assert.equal(allProposedTabIds.includes(1), false);
  assert.deepEqual(allProposedTabIds.sort(), [2, 3, 4]);
});

test('buildReanalysisProposal detecta renombre puro y aplica groupEdits e aiOverrides', () => {
  const renameProp = buildReanalysisProposal(sampleIndex, ['chrome-group:grupo-1']);
  assert.equal(renameProp.isPureRename, true);
  assert.equal(renameProp.proposedGroups.length, 1);
  assert.equal(renameProp.proposedGroups[0].id, 'desarrollo');

  // Edición manual de nombre y color en la vista previa
  const edited = buildReanalysisProposal(sampleIndex, ['chrome-group:grupo-1'], {
    groupEdits: {
      desarrollo: { name: 'DevOps & Código', color: 'cyan' },
    },
  });
  assert.equal(edited.proposedGroups[0].name, 'DevOps & Código');
  assert.equal(edited.proposedGroups[0].tabGroupColor, 'cyan');

  // Re-análisis con IA proponiendo nombres específicos
  const aiProp = buildReanalysisProposal(sampleIndex, ['chrome-group:mezclado'], {
    aiOverrides: new Map([
      [2, { categoryName: 'DevOps' }],
      [3, { categoryName: 'Charlas Tech' }],
      [4, { categoryName: 'IA' }],
    ]),
  });
  const names = aiProp.proposedGroups.map((g) => g.name).sort();
  assert.deepEqual(names, ['Charlas Tech', 'DevOps', 'IA']);
});
