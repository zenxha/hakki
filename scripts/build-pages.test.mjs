import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureDefaultFavicon } from './build-pages.mjs';

test('injects default HAKKI favicon when index.html has no icon link', () => {
  const html = '<!doctype html><html><head>\n  <title>Demo</title>\n</head><body></body></html>';
  const out = ensureDefaultFavicon(html);
  assert.match(out, /<link rel="icon" type="image\/svg\+xml" href="\.\.\/favicon\.svg" \/>/);
  assert.ok(out.indexOf('favicon.svg') < out.indexOf('</head>'));
});

test('preserves per-project rel="icon" override', () => {
  const html = '<html><head><link rel="icon" href="./custom.svg" /></head><body></body></html>';
  assert.equal(ensureDefaultFavicon(html), html);
});

test('preserves per-project rel="shortcut icon" override', () => {
  const html = '<html><head><link rel="shortcut icon" href="./custom.ico"></head><body></body></html>';
  assert.equal(ensureDefaultFavicon(html), html);
});

test('leaves html unchanged when </head> is absent', () => {
  const html = '<div>fragment</div>';
  assert.equal(ensureDefaultFavicon(html), html);
});
