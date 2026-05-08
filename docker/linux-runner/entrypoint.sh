#!/usr/bin/env bash
#
# Entrypoint for the Linux self-hosted GitHub Actions runner. Runs as
# root briefly to fix any mount-point ownership drift introduced by
# Docker's named volumes, then drops to the unprivileged `runner` user
# via gosu to register and run the agent.
#
# Required env (set in .env):
#   REPO_URL       — https://github.com/<owner>/<repo>
#   RUNNER_TOKEN   — single-use registration token from GitHub
# Optional:
#   RUNNER_NAME    — defaults to docker-linux-arm64
#   RUNNER_LABELS  — defaults to self-hosted,Linux,ARM64
set -euo pipefail

: "${REPO_URL:?REPO_URL must be set}"
: "${RUNNER_TOKEN:?RUNNER_TOKEN must be set}"
RUNNER_NAME="${RUNNER_NAME:-docker-linux-arm64}"
RUNNER_LABELS="${RUNNER_LABELS:-self-hosted,Linux,ARM64}"

# Phase 1 — privileged: ensure the runner user owns every directory
# that might have been re-created by Docker as root when it mounted a
# fresh named volume. Docker preserves the *image's* ownership for
# pre-existing dirs, but this is a defense in depth.
if [ "$(id -u)" -eq 0 ]; then
  mkdir -p /actions-runner/_diag /actions-runner/_work \
           /home/runner/.yarn /home/runner/.gradle
  chown -R runner:runner /actions-runner /home/runner

  # Re-exec as the runner user, preserving env.
  exec gosu runner /entrypoint.sh
fi

# Phase 2 — unprivileged: actual runner lifecycle.
cd /actions-runner

# Configure on first boot. Re-running with --replace is safe if the
# container is rebuilt with the same volume mounts.
if [ ! -f .runner ]; then
  ./config.sh \
    --url "$REPO_URL" \
    --token "$RUNNER_TOKEN" \
    --name "$RUNNER_NAME" \
    --labels "$RUNNER_LABELS" \
    --work _work \
    --unattended \
    --replace
fi

cleanup() {
  # Best-effort de-register on SIGINT/SIGTERM. The token here is a
  # *removal* token; if the env still has the registration token it
  # will be rejected — that's fine, the runner just goes offline-stale
  # until the next manual cleanup.
  cd /actions-runner
  ./config.sh remove --token "${RUNNER_TOKEN:-}" --unattended || true
  exit 0
}
trap cleanup SIGINT SIGTERM

# `./run.sh` is the actual runner loop. Background it so signal traps fire.
./run.sh &
wait $!
