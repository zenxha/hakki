#!/usr/bin/env node
/**
 * Builds the HAKKI GitHub Pages bundle into ./dist:
 *   dist/               <- portal landing gallery + projects.json + .nojekyll
 *   dist/<slug>/        <- each discovered kind="web" project built with subpath-safe assets
 *
 * Usage:
 *   node scripts/build-pages.mjs [--install]
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { discoverProjects, REPO_ROOT } from './discover.mjs';

const REPO_URL_BASE = 'https://github.com/zenxha/hakki/tree/develop';
const OUT_DIR = path.join(REPO_ROOT, 'dist');
const PORTAL_DIR = path.join(REPO_ROOT, 'portal');

function runCmd(cmd, cwd) {
  console.log(`  $ ${cmd}`);
  const res = spawnSync(cmd, { cwd, shell: true, stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} in ${cwd}`);
  }
}

function copyStaticDir(src, dest) {
  fs.cpSync(src, dest, {
    recursive: true,
    filter: (p) => {
      const base = path.basename(p);
      return base !== 'node_modules' && base !== '.git' && base !== '.DS_Store';
    },
  });
}

const FAVICON_LINK_RE = /<link\b[^>]*\brel\s*=\s*(?:["'][^"']*\bicon\b[^"']*["']|icon\b)/i;

export function ensureDefaultFavicon(html, href = '../favicon.svg') {
  if (FAVICON_LINK_RE.test(html)) {
    return html;
  }
  return html.replace(
    /<\/head>/i,
    `  <link rel="icon" type="image/svg+xml" href="${href}" />\n</head>`
  );
}

function injectProjectDefaultFavicon(targetDir) {
  const indexPath = path.join(targetDir, 'index.html');
  if (!fs.existsSync(indexPath)) return;
  const html = fs.readFileSync(indexPath, 'utf8');
  const updated = ensureDefaultFavicon(html, '../favicon.svg');
  if (updated !== html) {
    fs.writeFileSync(indexPath, updated, 'utf8');
  }
}

function main() {
  const wantInstall = process.argv.includes('--install');
  const { projects, errors } = discoverProjects(REPO_ROOT);

  if (errors.length > 0) {
    console.error('Manifest validation failed:');
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }

  // Clean & copy portal shell
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  copyStaticDir(PORTAL_DIR, OUT_DIR);
  fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '');

  const catalog = [];

  for (const p of projects) {
    let liveUrl = p.url || null;

    if (p.kind === 'web' && !p.url) {
      console.log(`\n=== Building web project: ${p.slug} (${p.title}) ===`);
      if (wantInstall && p.install) {
        runCmd(p.install, p.dir);
      }
      if (p.build) {
        runCmd(p.build, p.dir);
      }
      const srcDist = p.dist ? path.join(p.dir, p.dist) : p.dir;
      if (!fs.existsSync(srcDist)) {
        throw new Error(`Expected build output at ${srcDist} for projects/${p.slug}`);
      }
      const targetDir = path.join(OUT_DIR, p.slug);
      copyStaticDir(srcDist, targetDir);
      injectProjectDefaultFavicon(targetDir);
      liveUrl = `./${p.slug}/`;
    }

    catalog.push({
      slug: p.slug,
      title: p.title,
      tagline: p.tagline,
      kind: p.kind,
      status: p.status,
      tags: p.tags,
      liveUrl,
      repoUrl: `${REPO_URL_BASE}/projects/${p.slug}`,
    });
  }

  fs.writeFileSync(
    path.join(OUT_DIR, 'projects.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        projects: catalog,
      },
      null,
      2
    ) + '\n',
    'utf8'
  );

  console.log(`\n✓ Built HAKKI Pages bundle in ./dist (${catalog.length} project(s) indexed)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
