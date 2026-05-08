# Self-hosted runner setup

The CI workflow (`.github/workflows/validate.yml`) targets two self-hosted
runners:

| Job | Runner labels | What it needs |
|---|---|---|
| `check-changes` | `self-hosted, Linux, ARM64` | git, anything else `dorny/paths-filter@v3` provides |
| `check-typescript` | `self-hosted, Linux, ARM64` | Node 24, Yarn 3.6.x |
| `build-android` | `self-hosted, Linux, ARM64` | Node 24, Yarn 3.6.x, Android SDK + Gradle, JDK 17 |
| `build-docs` | `self-hosted, Linux, ARM64` | Node 24, Yarn 3.6.x |
| `build-ios` | `self-hosted, macOS, ARM64` | Xcode, CocoaPods, Ruby 3.1+, Node 24, Yarn 3.6.x |

You can satisfy this with **one Apple Silicon Mac** running:

- A **Docker container** as the Linux runner (covers the four Linux jobs).
  Pre-built setup at `docker/linux-runner/` — see §1.
- A **native macOS runner** for `build-ios` (needs Xcode) — see §2.

If you have a separate Linux box you'd rather use instead of Docker,
follow the bare-metal install at §1-alt.

> **Security note.** Self-hosted runners on this repo are safe **while the
> repo is private**. Once it goes public (planned for the open-source
> release), reconfigure under Settings → Actions → General to require
> approval for workflows on PRs from outside collaborators, or move CI
> back to GitHub-hosted runners. Otherwise a malicious PR can run
> arbitrary code on your runner.

---

## 1. Linux runner — Docker on macOS (recommended)

If you only have a Mac, run the Linux jobs in a Docker container on the
same machine. Pre-built setup at `docker/linux-runner/`:

```bash
cd docker/linux-runner
cp .env.example .env
# Paste a registration token from
# Settings → Actions → Runners → New self-hosted runner → Linux
$EDITOR .env
docker compose build       # ~5 min for first build (Android SDK download)
docker compose up -d
docker compose logs -f runner   # watch the registration succeed
```

Container details (Ubuntu 22.04 ARM64, Node 24, Yarn 3.6.1, JDK 17,
Android SDK 34) and management commands (`docker compose restart` /
`down` / `down -v`) are documented in
[`docker/linux-runner/README.md`](../docker/linux-runner/README.md).

A few Mac-specific things to know:

- **Docker Desktop must be running** for the runner to be Idle. It
  doesn't auto-launch after a Mac shutdown unless you've enabled
  "Open Docker Desktop at login".
- **Mac sleep pauses the linux VM.** While asleep the runner is
  offline. Either keep the Mac on AC + never-sleep, or run
  `caffeinate -dimsu` while you want CI live.
- **Allocate enough resources.** Docker Desktop → Settings →
  Resources. The Android build wants 4+ CPUs / 8+ GB RAM. The
  default 2 CPU is painfully slow.

That's it for Linux. Skip to §2 to add the macOS runner for `build-ios`.

---

## 1-alt. Linux runner — bare-metal install

Skip this section if you used the Docker setup above. This is for
people who have a separate Linux box (VM, dedicated server, VPS, etc.)
and prefer to run the agent natively. Recommended: at least 4 vCPU /
8 GB RAM / 30 GB disk for the Android build.

### 1-alt.1 Prerequisites

```bash
# Node 24 + Yarn (works on Ubuntu/Debian; adjust for your distro)
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs git curl jq build-essential
sudo corepack enable
sudo corepack prepare yarn@3.6.1 --activate

# JDK 17 for Android Gradle
sudo apt-get install -y openjdk-17-jdk

# Android SDK (cmdline-tools — adjust path as you prefer)
mkdir -p ~/android-sdk/cmdline-tools
cd ~/android-sdk/cmdline-tools
curl -fsSL -o tools.zip \
  https://dl.google.com/android/repository/commandlinetools-linux-11076708_latest.zip
unzip -q tools.zip && mv cmdline-tools latest && rm tools.zip

# Persist env (adjust shell as needed)
cat >> ~/.bashrc <<'EOF'
export ANDROID_HOME="$HOME/android-sdk"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$PATH"
EOF
source ~/.bashrc

# Accept licenses + install build deps
yes | sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-34" "build-tools;34.0.0"
```

Sanity check: `node --version` (`v22.x`), `yarn --version` (`3.6.1`),
`java --version` (`17.x`), `sdkmanager --list_installed`.

### 1-alt.2 Install the runner

1. **Get a registration token** from GitHub:
   `Settings → Actions → Runners → New self-hosted runner → Linux`.
   Copy the registration token from the page (it starts with `A...` and
   is single-use, ~hour TTL).

2. **Run the install script** on the Linux box. Adjust the actions/runner
   version in the URL if there's a newer one.

   ```bash
   mkdir ~/actions-runner && cd ~/actions-runner
   curl -O -L https://github.com/actions/runner/releases/download/v2.328.0/actions-runner-linux-x64-2.328.0.tar.gz
   tar xzf actions-runner-linux-x64-2.328.0.tar.gz

   # Configure — paste the token when prompted, accept the default name,
   # and add the labels we use in validate.yml.
   ./config.sh \
     --url https://github.com/anojht/react-native-audio-player \
     --token <REGISTRATION_TOKEN> \
     --labels self-hosted,Linux,ARM64 \
     --runasservice
   ```

3. **Install + start as a service** so it survives reboots:

   ```bash
   sudo ./svc.sh install
   sudo ./svc.sh start
   sudo ./svc.sh status
   ```

4. **Verify** in the GitHub UI: `Settings → Actions → Runners` should
   show your machine as **Idle**.

### 1-alt.3 Verify with a real run

Push any commit to a branch with a workflow trigger. Watch the job log
header — it should show `Runner name: <your-machine>` instead of
`GitHub Actions`.

---

## 2. macOS runner (one-time setup)

This box runs `build-ios`. **Apple Silicon required** (the workflow targets
`ARM64` label). Intel Macs work but you'd need to drop the `ARM64` label
in `validate.yml` and accept the Rosetta penalty for Cocoapods.

### 2.1 Prerequisites

```bash
# Homebrew
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# Node 24 + Yarn
brew install node@24
brew link node@24 --force --overwrite
corepack enable
corepack prepare yarn@3.6.1 --activate

# xcbeautify — the build-ios step pipes xcodebuild output through it
brew install xcbeautify

# Ruby 3.1 (matches what the workflow installs via ruby/setup-ruby)
brew install rbenv ruby-build
rbenv install 3.1.4
rbenv global 3.1.4

# CocoaPods (installed under the rbenv ruby)
gem install bundler cocoapods

# Xcode — install from the App Store, then accept the license:
sudo xcodebuild -license accept
xcode-select --install || true
```

Sanity check:
```
node --version          # v22.x
yarn --version          # 3.6.1
ruby --version          # 3.1.x
pod --version           # 1.15+
xcodebuild -version     # Xcode 15+
```

> **Disk space.** Xcode + simulators + DerivedData can chew through
> 50–100 GB. Leave plenty of headroom and clean DerivedData
> periodically: `rm -rf ~/Library/Developer/Xcode/DerivedData/*`.

### 2.2 Install the runner

Same as Linux but use the macOS runner build:

1. Get a fresh registration token from GitHub
   (`Settings → Actions → Runners → New self-hosted runner → macOS`).

2. ```bash
   mkdir ~/actions-runner && cd ~/actions-runner
   curl -O -L https://github.com/actions/runner/releases/download/v2.328.0/actions-runner-osx-arm64-2.328.0.tar.gz
   tar xzf actions-runner-osx-arm64-2.328.0.tar.gz

   ./config.sh \
     --url https://github.com/anojht/react-native-audio-player \
     --token <REGISTRATION_TOKEN> \
     --labels self-hosted,macOS,ARM64
   ```

3. **Set `RUNNER_TOOL_CACHE`.** `ruby/setup-ruby@v1` (used by
   `build-ios`) hard-codes `/Users/runner/hostedtoolcache/...` on macOS
   self-hosted runners when `RUNNER_TOOL_CACHE` isn't set. Most Macs
   don't have a `/Users/runner` directory and the action errors with
   `EACCES: permission denied, mkdir '/Users/runner'`. Point the cache
   at the runner's own work directory instead:

   ```bash
   cd ~/actions-runner
   echo "RUNNER_TOOL_CACHE=$HOME/actions-runner/_work/_tool" >> .env
   mkdir -p _work/_tool
   ```

4. **Run as a launchd service** (macOS equivalent of systemd):
   ```bash
   ./svc.sh install
   ./svc.sh start
   ./svc.sh status
   ```

5. Verify in `Settings → Actions → Runners` — both Linux and macOS
   should be Idle.

### 2.3 Keep the Mac awake

By default macOS sleeps the Mac after a while of inactivity, which kills
the runner. Either:

- Plug it in and run `caffeinate -dimsu &` at login (quick + dirty), or
- `System Settings → Lock Screen → Start Screen Saver = Never; Turn
  display off on power adapter = Never`, plus `System Settings →
  Battery → Prevent automatic sleeping when display is off`.

---

## 3. Maintenance

- **Updates.** The runner can auto-update by default. To pin a version
  during config, pass `--disableupdate`.
- **Disk cleanup.** Both runners accumulate `_work/` build directories.
  Prune monthly: `rm -rf ~/actions-runner/_work/*`.
- **Cocoapods cache** on the Mac: `rm -rf ~/Library/Caches/CocoaPods`
  if `pod install` ever gets stuck on a stale spec.
- **Gradle cache** on Linux: `rm -rf ~/.gradle/caches/transforms-*` if
  you see weird "could not extract" errors after an Android version
  bump.
- **Restart on hang.** `sudo ./svc.sh stop && sudo ./svc.sh start`
  (Linux) or `./svc.sh stop && ./svc.sh start` (macOS).

## 4. Falling back to GitHub-hosted

If you exhaust your time on the self-hosted runners (e.g., during a
release crunch), flip the labels in `.github/workflows/validate.yml`:

| Self-hosted | GitHub-hosted equivalent |
|---|---|
| `[self-hosted, Linux, ARM64]` | `ubuntu-latest` (note: GitHub-hosted is X64) |
| `[self-hosted, macOS, ARM64]` | `macos-14` |

That's a single PR, easy to revert. Note: GitHub-hosted minutes are
metered against your Actions plan — if you flip back, expect billing.

## 5. Removing a runner

If you decommission a machine:

```bash
# On the runner box
cd ~/actions-runner
sudo ./svc.sh stop      # Linux
./svc.sh stop           # macOS
sudo ./svc.sh uninstall # Linux
./svc.sh uninstall      # macOS
./config.sh remove --token <REGISTRATION_TOKEN>
```

Or, in GitHub: `Settings → Actions → Runners → ⋮ → Remove`.
