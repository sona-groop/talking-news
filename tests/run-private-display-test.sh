#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Carol and Josh (jhdrummer3).
# Runs the Linux app's self-test on a hidden screen (Xvfb), with its own home,
# config and runtime folders and its own D-Bus session, and no sound or speech.
# It never touches the real desktop, screen reader or accessibility bus.
#   nix-shell -p gjs gtk3 libsoup_3 gst_all_1.gstreamer gst_all_1.gst-plugins-base xorg.xvfb dbus gobject-introspection --run 'bash tests/run-private-display-test.sh'
set -euo pipefail
echo 900 > /proc/self/oom_score_adj 2>/dev/null || true   # if memory runs out, this test stops first, not the screen reader
cd "$(dirname "$0")/.."
T=$(mktemp -d /tmp/tn-test.XXXXXX)
trap 'kill ${XPID:-} 2>/dev/null || true; rm -rf "$T"' EXIT
mkdir -p "$T/home" "$T/run" "$T/config" "$T/data" "$T/cache"; chmod 700 "$T/run"
exec 3>"$T/displayno"
Xvfb -displayfd 3 -screen 0 1280x1024x24 -nolisten tcp >/dev/null 2>&1 &
XPID=$!
for _ in $(seq 50); do [ -s "$T/displayno" ] && break; sleep 0.1; done
D=":$(cat "$T/displayno")"
[ "$D" != ":0" ] || { echo "Refusing to use the real display"; exit 1; }
env -i PATH="$PATH" GI_TYPELIB_PATH="${GI_TYPELIB_PATH:-}" XDG_DATA_DIRS="${XDG_DATA_DIRS:-}" GST_PLUGIN_SYSTEM_PATH_1_0="${GST_PLUGIN_SYSTEM_PATH_1_0:-}" GIO_EXTRA_MODULES="${GIO_EXTRA_MODULES:-}" GDK_PIXBUF_MODULE_FILE="${GDK_PIXBUF_MODULE_FILE:-}" \
  HOME="$T/home" XDG_RUNTIME_DIR="$T/run" XDG_CONFIG_HOME="$T/config" XDG_DATA_HOME="$T/data" XDG_CACHE_HOME="$T/cache" \
  DISPLAY="$D" NO_AT_BRIDGE=1 GTK_A11Y=none TN_SILENT=1 TN_SELFTEST=1 TN_FAKE_NET="$PWD/tests/fixtures" TN_SHOTS="${TN_SHOTS:-}" \
  dbus-run-session -- timeout 120 gjs linux/main.js 2>&1 | grep -v -E 'Gtk-WARNING|dbind-WARNING|^$' | tail -20
echo "Settings file made: $(ls "$T/config/talking-news" 2>/dev/null | tr '\n' ' ')"
