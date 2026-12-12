#!/usr/bin/env node
/**
 * HAKKI Monorepo Auto-Discovery, Schema Validation, Binary Size Guard & Path-Filtered Test Runner.
 * Zero external dependencies (Node.js built-ins only).
 *
 * Usage:
 *   node scripts/discover.mjs --validate
 *   node scripts/discover.mjs --check-size
 *   node scripts/discover.mjs --run-tests [--install] [--changed origin/develop]
 *   node scripts/discover.mjs --json [--changed origin/develop]
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');

const VALID_KINDS = new Set(['web', 'ml', 'cli', 'lab']);
const VALID_STATUSES = new Set(['live', 'wip', 'archived']);
const RESERVED_SLUGS = new Set(['portal', 'shared', 'scripts', 'assets', 'projects']);
const MAX_TRACKED_FILE_BYTES = 10 * 1024 * 1024; // 10 MiB

export function validateManifest(slug, raw, projectDir) {
  const errors = [];

  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || RESERVED_SLUGS.has(slug)) {
    errors.push(`Invalid or reserved project slug "${slug}"`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return [`projects/${slug}/hakki.json must be a JSON object`];
  }
  if (typeof raw.title !== 'string' || raw.title.trim().length === 0) {
    errors.push(`projects/${slug}/hakki.json: "title" must be a non-empty string`);
  }
  if (typeof raw.tagline !== 'string' || raw.tagline.trim().length === 0) {
    errors.push(`projects/${slug}/hakki.json: "tagline" must be a non-empty string`);
  }
  if (!VALID_KINDS.has(raw.kind)) {
    errors.push(`projects/${slug}/hakki.json: "kind" must be one of ${[...VALID_KINDS].join(', ')}`);
  }
  if (raw.status !== undefined && !VALID_STATUSES.has(raw.status)) {
    errors.push(`projects/${slug}/hakki.json: "status" must be one of ${[...VALID_STATUSES].join(', ')}`);
  }
  if (!Array.isArray(raw.tags) || raw.tags.some((t) => typeof t !== 'string')) {
    errors.push(`projects/${slug}/hakki.json: "tags" must be an array of strings`);
  }
  for (const optKey of ['install', 'test', 'build', 'dist', 'url']) {
    if (raw[optKey] !== undefined && typeof raw[optKey] !== 'string') {
      errors.push(`projects/${slug}/hakki.json: "${optKey}" must be a string if provided`);
    }
  }
  if (raw.kind === 'web' && !raw.url && !raw.dist) {
    const hasStaticIndex = fs.existsSync(path.join(projectDir, 'index.html'));
    if (!hasStaticIndex) {
      errors.push(
        `projects/${slug}/hakki.json: kind="web" requires "dist", "url", or a root index.html`
      );
    }
  }

  return errors;
}

export function discoverProjects(repoRoot = REPO_ROOT) {
  const projectsDir = path.join(repoRoot, 'projects');
  if (!fs.existsSync(projectsDir)) {
    return { projects: [], errors: [] };
  }

  const entries = fs
    .readdirSync(projectsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
    .sort((a, b) => a.name.localeCompare(b.name));

  const projects = [];
  const errors = [];

  for (const dir of entries) {
    const slug = dir.name;
    const projectDir = path.join(projectsDir, slug);
    const manifestPath = path.join(projectDir, 'hakki.json');

    if (!fs.existsSync(manifestPath)) {
      errors.push(`projects/${slug}/ is missing a required hakki.json manifest`);
      continue;
    }

    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (err) {
      errors.push(`projects/${slug}/hakki.json is invalid JSON: ${err.message}`);
      continue;
    }

    const manifestErrors = validateManifest(slug, raw, projectDir);
    if (manifestErrors.length > 0) {
      errors.push(...manifestErrors);
      continue;
    }

    projects.push({
      slug,
      dir: projectDir,
      relPath: `projects/${slug}`,
      title: raw.title.trim(),
      tagline: raw.tagline.trim(),
      kind: raw.kind,
      status: raw.status || 'live',
      tags: raw.tags,
      install: raw.install || null,
      test: raw.test || null,
      build: raw.build || null,
      dist: raw.dist || null,
      url: raw.url || null,
    });
  }

  return { projects, errors };
}

export function filterChangedProjects(projects, baseRef, repoRoot = REPO_ROOT) {
  if (!baseRef) return projects;
  let changedFiles = [];
  try {
    const out = execSync(`git diff --name-only ${baseRef}...HEAD`, {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    changedFiles = out
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch {
    // Fallback to all projects if baseRef isn't available locally
    return projects;
  }

  if (changedFiles.length === 0) return projects;

  // Global infrastructure changes trigger testing all projects
  const globalTouched = changedFiles.some(
    (f) =>
      f.startsWith('shared/') ||
      f.startsWith('scripts/') ||
      f.startsWith('portal/') ||
      f.startsWith('.github/')
  );
  if (globalTouched) return projects;

  const touchedSlugs = new Set();
  for (const f of changedFiles) {
    const match = /^projects\/([^/]+)\//.exec(f);
    if (match) touchedSlugs.add(match[1]);
  }
  return projects.filter((p) => touchedSlugs.has(p.slug));
}

export function checkTrackedFileSizes(repoRoot = REPO_ROOT, maxBytes = MAX_TRACKED_FILE_BYTES) {
  const out = execSync('git ls-files -z', { cwd: repoRoot });
  const files = out.toString('utf8').split('\0').filter(Boolean);
  const violations = [];

  for (const rel of files) {
    const full = path.join(repoRoot, rel);
    if (!fs.existsSync(full)) continue;
    const st = fs.statSync(full);
    if (st.size > maxBytes) {
      violations.push({ path: rel, bytes: st.size, limitBytes: maxBytes });
    }
  }
  return violations;
}

function runShell(cmd, cwd) {
  console.log(`  $ ${cmd}`);
  const res = spawnSync(cmd, { cwd, shell: true, stdio: 'inherit' });
  return res.status === 0;
}

function main() {
  const args = process.argv.slice(2);
  const wantValidate = args.includes('--validate');
  const wantSize = args.includes('--check-size');
  const wantTests = args.includes('--run-tests');
  const wantInstall = args.includes('--install');
  const wantJson = args.includes('--json');
  const changedIdx = args.indexOf('--changed');
  const baseRef = changedIdx >= 0 ? args[changedIdx + 1] : null;

  const { projects, errors } = discoverProjects(REPO_ROOT);

  if (errors.length > 0) {
    console.error('Manifest validation failed:');
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  if (wantSize) {
    const violations = checkTrackedFileSizes(REPO_ROOT);
    if (violations.length > 0) {
      console.error('Tracked binary size limit exceeded (> 10 MiB):');
      for (const v of violations) {
        const mb = (v.bytes / (1024 * 1024)).toFixed(2);
        console.error(`  - ${v.path} (${mb} MiB) — host large models/datasets via GitHub Releases or HF Hub`);
      }
      process.exit(1);
    }
    if (!wantJson) {
      console.log('✓ Binary size check passed (all tracked files <= 10 MiB)');
    }
  }

  const selected = filterChangedProjects(projects, baseRef, REPO_ROOT);

  if (wantJson) {
    console.log(JSON.stringify(selected, null, 2));
    return;
  }

  if (wantValidate || (!wantTests && !wantSize)) {
    console.log(`✓ Validated ${projects.length} project manifest(s): ${projects.map((p) => p.slug).join(', ')}`);
  }

  if (wantTests) {
    if (selected.length === 0) {
      console.log('No projects affected by this diff — skipping project tests.');
      return;
    }
    for (const p of selected) {
      console.log(`\n=== Testing projects/${p.slug} (${p.title}) ===`);
      if (wantInstall && p.install) {
        if (!runShell(p.install, p.dir)) process.exit(1);
      }
      if (p.test) {
        if (!runShell(p.test, p.dir)) process.exit(1);
      } else {
        console.log('  (no test command defined)');
      }
    }
    console.log(`\n✓ Passed tests for ${selected.length} project(s).`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
