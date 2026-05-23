#!/usr/bin/env node
//
// Yarn 3's node-modules linker with `nmHoistingLimits: workspaces`
// does not symlink the root workspace package into child workspace
// `node_modules/` directories. This means
// `require('@anojht/react-native-audio-player')` from example-expo/
// (or any other child workspace) fails — even though the child's
// package.json lists it as `"workspace:*"`.
//
// Real consumers won't hit this: they install the package from npm
// normally. This script is only needed for the monorepo dev setup.
//
// It creates a symlink
//   <workspace>/node_modules/@anojht/react-native-audio-player → <repo-root>
// for each child workspace that lists the package as a dependency.
// Handles scoped names by creating the scope directory first.

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PKG = require(path.join(ROOT, 'package.json'));
const PKG_NAME = PKG.name; // "@anojht/react-native-audio-player"

const workspaces = Array.isArray(PKG.workspaces)
  ? PKG.workspaces
  : PKG.workspaces?.packages ?? [];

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

  // Ensure node_modules/ exists (it may not if `yarn install` hasn't
  // been run in the child workspace yet — in that case, skip silently
  // so we don't create a stale directory).
  const nm = path.join(wsDir, 'node_modules');
  if (!fs.existsSync(nm)) continue;

  // For scoped packages (@scope/name), create the scope directory first.
  const targetDir = path.dirname(target);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  fs.symlinkSync(ROOT, target, 'junction');
  console.log(`linked ${PKG_NAME} → ${path.relative(wsDir, ROOT)} in ${ws}/`);
}
