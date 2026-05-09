# Linux self-hosted runner (Docker, ARM64)

Spins up a Linux GitHub Actions runner inside Docker on your Mac. Runs
the four Linux jobs in `.github/workflows/validate.yml` (`check-changes`,
`check-typescript`, `build-android`, `build-docs`).

For the full setup story including the macOS-native runner for
`build-ios`, see `docs/self-hosted-runners.md`.

## What's in the container

- Ubuntu 22.04 (linux/arm64 — runs natively on Apple Silicon)
- Node 24 + Yarn 3.6.1 (matches `package.json`'s `packageManager`)
- JDK 17 (Android Gradle requirement)
- Android SDK with `platform-tools`, `platforms;android-34`, `build-tools;34.0.0`
- `actions/runner` v2.328.0 (Node 24 support — required by recent
  `ruby/setup-ruby@v1` etc.), registered via `entrypoint.sh` on first boot

## Quickstart

```bash
cd docker/linux-runner

# 1. Get a registration token from the repo:
#    Settings → Actions → Runners → New self-hosted runner → Linux
#    Copy the value next to `--token`. It's single-use, ~1h TTL.
cp .env.example .env
$EDITOR .env   # paste RUNNER_TOKEN

# 2. Build + start (the build is one-time, ~5 minutes for cmdline-tools)
docker compose build
docker compose up -d

# 3. Watch the registration succeed
docker compose logs -f runner
# You should see:
#   √ Connected to GitHub
#   Current runner version: '2.328.x'
#   √ Runner registered successfully
#   √ Runner connection is good
```

The runner appears in `Settings → Actions → Runners` as **Idle**, with
the labels `self-hosted, Linux, ARM64`.

## Managing the runner

```bash
docker compose ps              # status
docker compose logs -f runner  # tail logs
docker compose restart         # restart (e.g., after laptop wake)
docker compose down            # stop + remove (keeps caches in volumes)
docker compose down -v         # stop + remove + drop caches
```

Caches survive `docker compose down`; only `down -v` wipes them. Use that
if Gradle/Yarn caches get poisoned.

## Updating the runner agent

The runner self-updates by default when GitHub releases new versions, so
you usually don't need to do anything. If you want to pin or bump the
agent baked into the image:

```bash
# Edit Dockerfile's RUNNER_VERSION arg, then:
docker compose build --no-cache
docker compose up -d
```

## Updating the Android SDK

Bump `ANDROID_PLATFORM` / `ANDROID_BUILD_TOOLS` args in `Dockerfile`,
then `docker compose build --no-cache && docker compose up -d`.

## Removing the runner

```bash
docker compose down -v
# Then in GitHub: Settings → Actions → Runners → ⋮ → Remove
```

## When the token expires before you finish setup

If the registration token times out (the `--token` value is single-use
and lives ~1 hour), `docker compose up` will fail at the configure step
with a 401. Just generate a new token, update `.env`, and run
`docker compose up -d` again.

## Mac sleep / Docker Desktop quirks

- **Docker Desktop must stay running.** It launches automatically at
  login if you enabled that, but it does NOT survive a Mac shutdown.
- **Mac sleep stops the container.** When the Mac sleeps, Docker
  Desktop pauses the linux VM and your runner goes offline. Either
  configure your Mac to never sleep on AC power, or run `caffeinate`
  while you want CI live.
- **Resource limits.** Docker Desktop → Settings → Resources. The
  Android build wants 4+ CPUs and 8+ GB of RAM allocated; defaults
  are usually 2 CPU / 8 GB, which leads to slow Gradle builds.
- **Rosetta MUST be enabled for Android builds.** Google ships
  Android build-tools (`aapt2`, `aidl`, etc.) as x86_64-only on Linux,
  with no ARM64 variant. Docker Desktop runs them via Rosetta on
  Apple Silicon — but only if Rosetta x86 emulation is on. Confirm
  in Docker Desktop → Settings → General: "Use Rosetta for
  x86/amd64 emulation on Apple Silicon" must be checked. Without
  this, `:app:processDebugResources` fails with
  `rosetta error: failed to open elf at /lib64/ld-linux-x86-64.so.2`.
