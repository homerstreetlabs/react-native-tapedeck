#!/usr/bin/env node
//
// Monorepo dev-only: creates a symlink so child workspaces can resolve
// the root package. Skips silently when run outside the monorepo (e.g.
// when a consumer installs the package from npm).

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const pkgPath = path.join(ROOT, 'package.json');
if (!fs.existsSync(pkgPath)) process.exit(0);

const PKG = require(pkgPath);
const workspaces = Array.isArray(PKG.workspaces)
  ? PKG.workspaces
  : PKG.workspaces?.packages ?? [];

// No workspaces = not a monorepo = consumer install. Exit cleanly.
if (workspaces.length === 0) process.exit(0);

const PKG_NAME = PKG.name;

for (const ws of workspaces) {
  const wsDir = path.join(ROOT, ws);
  const wsPkgPath = path.join(wsDir, 'package.json');
  if (!fs.existsSync(wsPkgPath)) continue;

  const wsPkg = JSON.parse(fs.readFileSync(wsPkgPath, 'utf8'));
  const allDeps = {
    ...wsPkg.dependencies,
    ...wsPkg.devDependencies,
    ...wsPkg.peerDependencies,
  };
  if (!allDeps[PKG_NAME]) continue;

  const target = path.join(wsDir, 'node_modules', ...PKG_NAME.split('/'));
  if (fs.existsSync(target)) continue;

  const nm = path.join(wsDir, 'node_modules');
  if (!fs.existsSync(nm)) continue;

  const targetDir = path.dirname(target);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  fs.symlinkSync(ROOT, target, 'junction');
  console.log(`linked ${PKG_NAME} → ${path.relative(wsDir, ROOT)} in ${ws}/`);
}
