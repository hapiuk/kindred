#!/usr/bin/env bash
# Source this file from project scripts to keep all Android tooling project-local.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export TMPDIR="$ROOT/.cache/tmp"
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
mkdir -p "$TMPDIR" "$GRADLE_USER_HOME" "$ANDROID_USER_HOME" "$CAPACITOR_HOME" "$XDG_CONFIG_HOME/capacitor" "$XDG_STATE_HOME/capacitor" "$ROOT/.cache/home"
