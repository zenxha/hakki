import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkTrackedFileSizes,
  discoverProjects,
  REPO_ROOT,
  validateManifest,
} from './discover.mjs';

test('discovers projects/ear with valid schema', () => {
  const { projects, errors } = discoverProjects(REPO_ROOT);
  assert.deepEqual(errors, []);
  assert.ok(projects.some((p) => p.slug === 'ear' && p.kind === 'web'));
});

test('rejects reserved slugs and missing fields', () => {
  const bad1 = validateManifest('portal', { title: 'x', tagline: 'y', kind: 'lab', tags: [] }, REPO_ROOT);
  assert.ok(bad1.some((e) => e.includes('reserved')));

  const bad2 = validateManifest('demo', { title: '', tagline: 'y', kind: 'nope', tags: 'bad' }, REPO_ROOT);
  assert.ok(bad2.length >= 3);
});

test('binary file size guard passes on current repository', () => {
  const violations = checkTrackedFileSizes(REPO_ROOT);
  assert.deepEqual(violations, []);
});
