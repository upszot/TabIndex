import assert from 'node:assert/strict';
import test from 'node:test';
import {
  escapeHtml,
  isInternalBrowserUrl,
  isOwnExtensionUrl,
  normalizeUrlForDedup,
  parseSafeUrl,
  safeHref,
  sanitizeUrlForAI,
  slugify,
} from '../src/core/url-utils.js';

test('parseSafeUrl parsea URLs válidas y elimina www.', () => {
  const res = parseSafeUrl('https://www.GitHub.com/user/repo?tab=1#top');
  assert.equal(res.valid, true);
  assert.equal(res.hostname, 'www.github.com');
  assert.equal(res.cleanHostname, 'github.com');
  assert.equal(res.pathname, '/user/repo');
});

test('parseSafeUrl maneja entradas inválidas sin lanzar error', () => {
  assert.equal(parseSafeUrl('not-a-url').valid, false);
  assert.equal(parseSafeUrl('').valid, false);
  assert.equal(parseSafeUrl(null).valid, false);
});

test('normalizeUrlForDedup elimina tracking params, trailing slash, www y hash', () => {
  const a = normalizeUrlForDedup('https://www.example.com/blog/post/?utm_source=twitter&b=2&a=1#sec1');
  const b = normalizeUrlForDedup('https://example.com/blog/post?a=1&fbclid=xyz&b=2#sec2');
  assert.equal(a, b);
  assert.equal(a, 'https://example.com/blog/post?a=1&b=2');
});

test('normalizeUrlForDedup respeta modo exact y ignoreHash=false', () => {
  const raw = 'https://www.example.com/a/?utm_source=x#h1';
  assert.equal(normalizeUrlForDedup(raw, { mode: 'exact' }), raw);
  assert.equal(
    normalizeUrlForDedup(raw, { mode: 'normalized', ignoreHash: false }),
    'https://example.com/a#h1'
  );
});

test('sanitizeUrlForAI remueve credenciales, hash y query string por defecto', () => {
  const sanitized = sanitizeUrlForAI('https://user:secret@app.example.com/doc/123?token=abc#section');
  assert.equal(sanitized, 'https://app.example.com/doc/123');

  const keepQuery = sanitizeUrlForAI('https://example.com/search?q=chrome', { stripQuery: false });
  assert.equal(keepQuery, 'https://example.com/search?q=chrome');
});

test('isInternalBrowserUrl y isOwnExtensionUrl identifican correctamente URLs especiales', () => {
  assert.equal(isInternalBrowserUrl('chrome://extensions/'), true);
  assert.equal(isInternalBrowserUrl('file:///home/user/index.html'), true);
  assert.equal(isInternalBrowserUrl('https://google.com'), false);

  assert.equal(isOwnExtensionUrl('chrome-extension://abc123/src/index-page/index.html', 'abc123'), true);
  assert.equal(isOwnExtensionUrl('chrome-extension://other/index.html', 'abc123'), false);
});

test('slugify, escapeHtml y safeHref protegen formato y seguridad', () => {
  assert.equal(slugify('Educación y Aprendizaje'), 'educacion-y-aprendizaje');
  assert.equal(escapeHtml('<script>"a" & \'b\'</script>'), '&lt;script&gt;&quot;a&quot; &amp; &#39;b&#39;&lt;/script&gt;');
  assert.equal(safeHref('javascript:alert(1)'), '#');
  assert.equal(safeHref('https://example.com/ok'), 'https://example.com/ok');
});
