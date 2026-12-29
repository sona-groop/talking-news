#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Carol and Josh (jhdrummer3).
# Runs the Windows program (windows/app with www) under Electron on Linux, on a hidden
# screen, in private folders, with all sound muted and the speech API turned off.
# The newscaster is the Linux Piper (TN_PIPER). Answers come from tests/fixtures.
#   nix-shell -p electron xvfb dbus --run 'TN_PIPER=/path/to/piper bash tests/windows-app-test.sh [voice.onnx]'
set -euo pipefail
echo 900 > /proc/self/oom_score_adj 2>/dev/null || true   # if memory runs out, this test stops first, not the screen reader
cd "$(dirname "$0")/.."
T=$(mktemp -d /tmp/tn-wt.XXXXXX)
trap 'kill ${XPID:-} 2>/dev/null || true; rm -rf "$T"' EXIT
mkdir -p "$T/home" "$T/run" "$T/app"; chmod 700 "$T/run"
cp -r windows/app/. "$T/app/"; cp -rL www "$T/app/www"
if [ -n "${1:-}" ]; then mkdir -p "$T/home/.config/talking-news/voices"; cp "$1" "$T/home/.config/talking-news/voices/en_US-lessac-medium.onnx"; cp "$1.json" "$T/home/.config/talking-news/voices/en_US-lessac-medium.onnx.json"; fi
exec 3>"$T/displayno"; Xvfb -displayfd 3 -screen 0 1280x1024x24 -nolisten tcp >/dev/null 2>&1 & XPID=$!
for _ in $(seq 50); do [ -s "$T/displayno" ] && break; sleep 0.1; done
D=":$(cat "$T/displayno")"; [ "$D" != ":0" ] || { echo "Refusing to use the real display"; exit 1; }
env -i PATH="$PATH" HOME="$T/home" XDG_RUNTIME_DIR="$T/run" XDG_CONFIG_HOME="$T/home/.config" DISPLAY="$D" NO_AT_BRIDGE=1 \
  TN_TEST=1 TN_SELFTEST=1 TN_SHOTS="${TN_SHOTS:-}" TN_FAKE_NET="$PWD/tests/fixtures" TN_PIPER="${TN_PIPER:?set TN_PIPER}" \
  dbus-run-session -- timeout 300 electron --no-sandbox "$T/app" 2>&1 | grep -E 'SELFTEST' || echo "no self-test result"
