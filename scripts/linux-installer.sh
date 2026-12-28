#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 Carol and Josh (jhdrummer3).
# Talking News Linux installer. Download it from the GitHub release page, then run:
#   bash TalkingNews-Linux-Installer.sh
# It downloads the newest TalkingNews-Linux.tar.gz and installs Talking News for you,
# with a menu entry. It works on Arch, Debian, Ubuntu, Fedora and NixOS (Sona).
# It asks for your password with sudo only if something the app needs is missing.
set -euo pipefail
ASSET=TalkingNews-Linux.tar.gz
say() { printf '%s\n' "$*"; }
[ "$(uname -s)" = Linux ] || { say "This installer is for Linux. Windows has TalkingNews-Setup.exe on the release page."; exit 1; }
command -v curl >/dev/null || { say "curl is missing. Install curl, then run this again."; exit 1; }
WORK=$(mktemp -d "${TMPDIR:-/tmp}/talking-news-install.XXXXXX")
trap 'rm -rf "$WORK"' EXIT
say "Downloading the newest Talking News for Linux."
# Every copy of the app on GitHub is asked for its newest release, and the newest of them all is used,
# so a copy that is behind (one not yet updated) never wins. If no copy answers, the first that has the file is used.
REPOS="sona-groop/talking-news carol-weeks/talking-news jhdrummer3/talking-news jhdrummer3/talking-news-carol"
GITHUB=${INSTALLER_GITHUB:-https://github.com}
best=""; best_tag=""
for repo in $REPOS; do
  tag=$(curl -fsSIL --retry 2 -o /dev/null -w '%{url_effective}' "$GITHUB/$repo/releases/latest" 2>/dev/null | sed -n 's|.*/releases/tag/||p') || true
  [ -n "$tag" ] || continue
  if [ -z "$best" ] || [ "$(printf '%s\n%s\n' "${best_tag#v}" "${tag#v}" | sort -V | tail -1)" != "${best_tag#v}" ]; then best=$repo; best_tag=$tag; fi
done
got=""
for repo in $best $REPOS; do
  if curl -fsSL --retry 3 -o "$WORK/$ASSET" "$GITHUB/$repo/releases/latest/download/$ASSET"; then got=$repo; break; fi
done
[ -n "$got" ] || { say "Could not download $ASSET from GitHub. Check the internet connection and try again."; exit 1; }
tar xzf "$WORK/$ASSET" -C "$WORK"
say "Installing."
bash "$WORK/TalkingNews/scripts/build-linux.sh"
