import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyTabsWithAI,
  extractJsonFromModelText,
  reanalyzeTabsWithAI,
} from '../src/core/ai-classifier.js';

test('extractJsonFromModelText extrae JSON crudo y dentro de bloques markdown', () => {
  assert.deepEqual(extractJsonFromModelText('{"assignments":[{"id":1,"category":"Dev"}]}'), {
    assignments: [{ id: 1, category: 'Dev' }],
  });

  const fenced = 'Aquí tienes el resultado:\n```json\n{"assignments":[{"id":2,"category":"Noticias"}]}\n```';
  assert.deepEqual(extractJsonFromModelText(fenced), {
    assignments: [{ id: 2, category: 'Noticias' }],
  });

  assert.throws(() => extractJsonFromModelText('no es json'), /JSON válido/);
});

test('classifyTabsWithAI sanitiza URLs, omite chrome://, soporta batching y Gemini', async () => {
  const capturedBodies = [];
  const mockFetch = async (url, init) => {
    assert.match(url, /generativelanguage\.googleapis\.com/);
    const body = JSON.parse(init.body);
    capturedBodies.push(body.contents[0].parts[0].text);
    return {
      ok: true,
      async json() {
        const isFirstBatch = capturedBodies.length === 1;
        const assignments = isFirstBatch
          ? [{ id: 1, category: 'Desarrollo y Código' }, { id: 2, category: 'Investigación' }]
          : [{ id: 3, category: 'Finanzas y Banca' }];
        return {
          candidates: [{ content: { parts: [{ text: JSON.stringify({ assignments }) }] } }],
        };
      },
    };
  };

  const tabs = [
    { id: 1, title: 'PR #12', url: 'https://github.com/a/b?token=SUPER_SECRET#diff' },
    { id: 2, title: 'Paper', url: 'https://example.org/paper?auth=secret' },
    { id: 3, title: 'Banco', url: 'https://bank.example/account' },
    { id: 4, title: 'Extensiones', url: 'chrome://extensions/' },
  ];

  const res = await classifyTabsWithAI(
    tabs,
    { provider: 'gemini', apiKey: 'test-key', stripQuery: true },
    { fetchImpl: mockFetch, batchSize: 2 }
  );

  // Batching: 3 pestañas elegibles (chrome:// omitida) -> 2 llamadas con batchSize=2
  assert.equal(capturedBodies.length, 2);
  // Verifica que ningún secreto en query params ni URLs chrome:// fueron enviados
  assert.equal(capturedBodies.join('\n').includes('SUPER_SECRET'), false);
  assert.equal(capturedBodies.join('\n').includes('chrome://extensions'), false);

  assert.equal(res.processedCount, 3);
  assert.equal(res.overrides.get(2).categoryName, 'Investigación');
  assert.equal(res.overrides.has(4), false);
});

test('classifyTabsWithAI soporta OpenAI y maneja errores HTTP y falta de API key', async () => {
  await assert.rejects(
    () => classifyTabsWithAI([{ id: 1, title: 'A', url: 'https://a.com' }], { provider: 'openai', apiKey: '' }),
    /API key/
  );

  const mockOpenAIOk = async (url, init) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(init.headers.Authorization, 'Bearer sk-test');
    return {
      ok: true,
      async json() {
        return {
          choices: [{ message: { content: '{"assignments":[{"id":7,"category":"Diseño"}]}' } }],
        };
      },
    };
  };

  const okRes = await classifyTabsWithAI(
    [{ id: 7, title: 'UI Kit', url: 'https://figma.com/file/1' }],
    { provider: 'openai', apiKey: 'sk-test' },
    { fetchImpl: mockOpenAIOk }
  );
  assert.equal(okRes.overrides.get(7).categoryName, 'Diseño');

  const mockFail = async () => ({ ok: false, status: 429, async text() { return 'Rate limit'; } });
  await assert.rejects(
    () =>
      classifyTabsWithAI(
        [{ id: 7, title: 'UI Kit', url: 'https://figma.com/file/1' }],
        { provider: 'openai', apiKey: 'sk-test' },
        { fetchImpl: mockFail }
      ),
    /HTTP 429/
  );
});

test('reanalyzeTabsWithAI envía currentGroup y URLs sanitizadas para re-evaluar grupos seleccionados', async () => {
  let sentPrompt = '';
  const mockFetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    sentPrompt = body.contents[0].parts[0].text;
    return {
      ok: true,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [{ text: '{"assignments":[{"id":2,"category":"Kubernetes"}]}' }],
              },
            },
          ],
        };
      },
    };
  };

  const res = await reanalyzeTabsWithAI(
    [
      {
        id: 2,
        currentGroupName: 'Grupo Viejo',
        title: 'K8s Pods',
        url: 'https://kubernetes.io/docs/concepts?secret=HIDE_ME',
      },
    ],
    { provider: 'gemini', apiKey: 'key-1', stripQuery: true },
    { fetchImpl: mockFetch, existingGroupNames: ['Pert', 'IA'] }
  );

  assert.equal(sentPrompt.includes('Grupo Viejo'), true);
  assert.equal(sentPrompt.includes('HIDE_ME'), false);
  assert.equal(res.overrides.get(2).categoryName, 'Kubernetes');
});
