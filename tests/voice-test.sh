#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Carol and Josh (jhdrummer3).
# Checks the real Piper newscaster voice on a hidden screen, in private folders.
# All sound goes to a silent GStreamer sink and the app voice is off, so nothing is heard.
# The spoken parts are kept as WAV files in the folder given (default /tmp/tn-voice).
#   TN_PIPER=/path/to/piper bash tests/voice-test.sh [folder]   (inside the nix-shell of run-private-display-test.sh)
set -euo pipefail
cd "$(dirname "$0")/.."
OUTDIR=${1:-/tmp/tn-voice}; rm -rf "$OUTDIR"; mkdir -p "$OUTDIR"
T=$(mktemp -d /tmp/tn-vt.XXXXXX)
trap 'kill ${XPID:-} 2>/dev/null || true; rm -rf "$T"' EXIT
mkdir -p "$T/home" "$T/run" "$T/config" "$T/data" "$T/cache"; chmod 700 "$T/run"
exec 3>"$T/displayno"
Xvfb -displayfd 3 -screen 0 1280x1024x24 -nolisten tcp >/dev/null 2>&1 &
XPID=$!
for _ in $(seq 50); do [ -s "$T/displayno" ] && break; sleep 0.1; done
D=":$(cat "$T/displayno")"; [ "$D" != ":0" ] || { echo "Refusing to use the real display"; exit 1; }
[ -n "${TN_VOICE_CACHE:-}" ] && mkdir -p "$T/data/talking-news" && cp -r "$TN_VOICE_CACHE" "$T/data/talking-news/voices"
env -i PATH="$PATH" GI_TYPELIB_PATH="${GI_TYPELIB_PATH:-}" XDG_DATA_DIRS="${XDG_DATA_DIRS:-}" GST_PLUGIN_SYSTEM_PATH_1_0="${GST_PLUGIN_SYSTEM_PATH_1_0:-}" GIO_EXTRA_MODULES="${GIO_EXTRA_MODULES:-}" GDK_PIXBUF_MODULE_FILE="${GDK_PIXBUF_MODULE_FILE:-}" \
  HOME="$T/home" XDG_RUNTIME_DIR="$T/run" XDG_CONFIG_HOME="$T/config" XDG_DATA_HOME="$T/data" XDG_CACHE_HOME="$T/cache" \
  DISPLAY="$D" NO_AT_BRIDGE=1 TN_TEST_AUDIO=1 TN_SELFTEST=1 TN_SELFTEST_PARTS="${TN_SELFTEST_PARTS:-3}" TN_KEEP_WAV="$OUTDIR" TN_PIPER="${TN_PIPER:?set TN_PIPER}" TN_FAKE_NET="$PWD/tests/fixtures" \
  dbus-run-session -- timeout 600 gjs linux/main.js 2>&1 | grep -E 'SELFTEST|fell back' | sort | uniq -c | head || true
ls "$T/data/talking-news/voices" 2>/dev/null | sed 's/^/voice file: /'
ls "$OUTDIR" | wc -l | sed 's/$/ spoken parts kept/'
