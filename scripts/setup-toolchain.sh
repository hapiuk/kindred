#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export TMPDIR="$ROOT/.cache/tmp"
mkdir -p "$ROOT/.cache/tmp" "$ROOT/.cache/android-user" "$ROOT/.cache/capacitor" "$ROOT/.tools/jdk" "$ROOT/.tools/android-sdk/cmdline-tools"

# Capacitor Android 9 uses Android Gradle Plugin 9.4 and Java 21.
if [[ ! -x "$ROOT/.tools/jdk/bin/java" ]]; then
  JDK_ARCHIVE="$ROOT/.cache/tmp/temurin21.tar.gz"
  curl -fL 'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%2B2/OpenJDK21U-jdk_x64_linux_hotspot_21.0.13.1_2.tar.gz' -o "$JDK_ARCHIVE"
  tar -xzf "$JDK_ARCHIVE" -C "$ROOT/.tools/jdk" --strip-components=1
fi

SDKMANAGER="$ROOT/.tools/android-sdk/cmdline-tools/latest/bin/sdkmanager"
if [[ ! -x "$SDKMANAGER" ]]; then
  ARCHIVE="$ROOT/.cache/tmp/android-commandline-tools.zip"
  curl -fL 'https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip' -o "$ARCHIVE"
  STAGE="$ROOT/.cache/tmp/android-cli"
  rm -rf "$STAGE"
  mkdir -p "$STAGE" "$ROOT/.tools/android-sdk/cmdline-tools/latest"
  unzip -q "$ARCHIVE" -d "$STAGE"
  cp -a "$STAGE/cmdline-tools/." "$ROOT/.tools/android-sdk/cmdline-tools/latest/"
fi

export JAVA_HOME="$ROOT/.tools/jdk"
export ANDROID_HOME="$ROOT/.tools/android-sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export GRADLE_USER_HOME="$ROOT/.cache/gradle"
export ANDROID_USER_HOME="$ROOT/.cache/android-user"
unset ANDROID_SDK_HOME
export CAPACITOR_HOME="$ROOT/.cache/capacitor"
export XDG_CONFIG_HOME="$ROOT/.cache/config"
export XDG_STATE_HOME="$ROOT/.cache/state"
export JAVA_TOOL_OPTIONS="-Duser.home=$ROOT/.cache/home${JAVA_TOOL_OPTIONS:+ $JAVA_TOOL_OPTIONS}"
export PATH="$JAVA_HOME/bin:$ANDROID_HOME/cmdline-tools/latest/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/build-tools/37.0.0:$PATH"
mkdir -p "$GRADLE_USER_HOME" "$CAPACITOR_HOME" "$XDG_CONFIG_HOME/capacitor" "$XDG_STATE_HOME/capacitor"
mkdir -p "$ROOT/.cache/home"
printf 'y\n' | "$SDKMANAGER" --sdk_root="$ANDROID_HOME" --licenses >/dev/null
"$SDKMANAGER" --sdk_root="$ANDROID_HOME" 'platform-tools' 'platforms;android-37.0' 'build-tools;37.0.0'
printf 'Toolchain ready. JAVA_HOME=%s ANDROID_HOME=%s\n' "$JAVA_HOME" "$ANDROID_HOME"
java -version
