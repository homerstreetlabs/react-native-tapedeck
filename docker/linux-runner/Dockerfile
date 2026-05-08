# Linux self-hosted GitHub Actions runner image, ARM64 native (M1/M2/M3
# Macs running Docker Desktop). Bakes in everything the Linux jobs in
# .github/workflows/validate.yml need: Node 24, Yarn 3.6.x, JDK 17, and
# the Android SDK + cmdline-tools.
#
# Build:  docker compose build
# Run:    docker compose up -d   (after filling in .env)
# See:    docker/linux-runner/README.md  and  docs/self-hosted-runners.md
FROM --platform=linux/arm64 ubuntu:22.04

ARG RUNNER_VERSION=2.328.0
ARG ANDROID_CMDLINE_TOOLS_VERSION=11076708
ARG ANDROID_PLATFORM=android-34
ARG ANDROID_BUILD_TOOLS=34.0.0

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    ANDROID_HOME=/opt/android-sdk \
    JAVA_HOME=/usr/lib/jvm/java-17-openjdk-arm64 \
    PATH=/opt/android-sdk/cmdline-tools/latest/bin:/opt/android-sdk/platform-tools:/usr/lib/jvm/java-17-openjdk-arm64/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

# Enable amd64 architecture for the x86_64 binaries Google ships in
# Android build-tools (aapt2, aidl, dx, sdkmanager itself when run
# from cmdline-tools). There is no ARM64 Linux build of these from
# Google as of writing; on Apple Silicon, Docker Desktop runs them
# via Rosetta but needs the amd64 dynamic linker + libc available
# inside the container.
#
# On an ARM Ubuntu image, /etc/apt/sources.list points exclusively
# at ports.ubuntu.com/ubuntu-ports — which does not carry amd64
# packages. We restrict those entries to arm64 and add a separate
# amd64 source pointing at archive.ubuntu.com.
RUN dpkg --add-architecture amd64 \
    && sed -i 's|^deb http|deb [arch=arm64] http|g' /etc/apt/sources.list \
    && printf '%s\n' \
        'deb [arch=amd64] http://archive.ubuntu.com/ubuntu/ jammy main restricted universe multiverse' \
        'deb [arch=amd64] http://archive.ubuntu.com/ubuntu/ jammy-updates main restricted universe multiverse' \
        'deb [arch=amd64] http://archive.ubuntu.com/ubuntu/ jammy-security main restricted universe multiverse' \
        > /etc/apt/sources.list.d/amd64.list \
    && apt-get update && apt-get install -y --no-install-recommends \
        libc6:amd64 libstdc++6:amd64 zlib1g:amd64 \
    && rm -rf /var/lib/apt/lists/*

# Base packages + Node 24 + Yarn 3.6.x + JDK 17 + gosu (for entrypoint
# privilege drop after fixing volume-mount ownership at runtime).
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates curl git jq sudo unzip zip \
        build-essential pkg-config gosu \
        openjdk-17-jdk \
        libicu70 libssl3 libkrb5-3 libsecret-1-0 zlib1g \
    && curl -fsSL https://deb.nodesource.com/setup_24.x | bash - \
    && apt-get install -y --no-install-recommends nodejs \
    && corepack enable \
    && corepack prepare yarn@3.6.1 --activate \
    && rm -rf /var/lib/apt/lists/*

# Android SDK
RUN mkdir -p "$ANDROID_HOME/cmdline-tools" \
    && cd "$ANDROID_HOME/cmdline-tools" \
    && curl -fsSL -o tools.zip \
        "https://dl.google.com/android/repository/commandlinetools-linux-${ANDROID_CMDLINE_TOOLS_VERSION}_latest.zip" \
    && unzip -q tools.zip \
    && mv cmdline-tools latest \
    && rm tools.zip \
    && yes | sdkmanager --licenses >/dev/null \
    && sdkmanager "platform-tools" "platforms;${ANDROID_PLATFORM}" "build-tools;${ANDROID_BUILD_TOOLS}" >/dev/null

# GitHub Actions runner
RUN useradd -m -d /home/runner -s /bin/bash runner \
    && mkdir -p /actions-runner \
    && chown runner:runner /actions-runner \
    && chown -R runner:runner "$ANDROID_HOME"

USER runner
WORKDIR /actions-runner

RUN curl -fsSL -o runner.tar.gz \
        "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/actions-runner-linux-arm64-${RUNNER_VERSION}.tar.gz" \
    && tar xzf runner.tar.gz \
    && rm runner.tar.gz

# `actions-runner` ships its own ./bin/installdependencies.sh; libicu70
# etc. are already installed above so this is a fast no-op but it
# defends against version drift in future Ubuntu base images.
#
# Pre-create the dirs that docker-compose mounts as named volumes
# (`_diag`, `_work`, `~/.yarn`, `~/.gradle`) so Docker copies their
# runner-owned permissions into the volumes on first mount instead
# of creating fresh root-owned directories at the mount points.
USER root
RUN /actions-runner/bin/installdependencies.sh \
    && mkdir -p /actions-runner/_diag /actions-runner/_work \
                /home/runner/.yarn /home/runner/.gradle \
    && chown -R runner:runner /actions-runner /home/runner

# Entrypoint runs as root, fixes ownership of any drifted mount
# points, then drops to the `runner` user via gosu.
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

ENTRYPOINT ["/entrypoint.sh"]
