const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '..');

const config = getDefaultConfig(projectRoot);

// Tell Metro to watch the monorepo root so it can resolve
// `react-native-audio-player` (the root workspace package) and its
// src/ + web/ directories.
config.watchFolders = [workspaceRoot];

// Node module resolution: look in example-expo/node_modules first
// (workspace-local deps), then the root node_modules (hoisted deps).
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
];

module.exports = config;
