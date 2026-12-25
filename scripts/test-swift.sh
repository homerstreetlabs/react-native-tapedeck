#!/usr/bin/env bash
# Compiles and runs the Swift queue tests. Needs a Mac with Xcode.
set -euo pipefail

cd "$(dirname "$0")/.."

out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

xcrun --sdk macosx swiftc -o "$out/queue-tests" \
  ios/Vendor/SwiftAudioEx/AudioPlayerError.swift \
  ios/Vendor/SwiftAudioEx/QueueManager.swift \
  scripts/swift-tests/main.swift
"$out/queue-tests"
