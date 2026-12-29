#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Talking News. Copyright (C) 2026 Carol and Josh (jhdrummer3).
# Checks that many lines asked for at once never start more than two Piper programs, on Linux and
# Windows. A stand-in takes Piper's place; nothing is spoken and no window opens.
#   nix-shell -p gjs nodejs --run 'bash tests/piper-limit-test.sh'
set -euo pipefail
cd "$(dirname "$0")/.."
T=$(mktemp -d /tmp/plt.XXXXXX); trap 'rm -rf "$T"' EXIT
cat > "$T/piper" <<'P'
#!/usr/bin/env bash
cat > /dev/null; echo start >> "$1"; sleep 0.1; echo end >> "$1"; [ "$2" != bad ]
P
chmod +x "$T/piper"
part() { sed -n '/^const PIPER_MAX/,/^}/p' "$1"; }
RUN='let ok = 0, dropped = 0; const all = [];
for (let i = 0; i < 60; i++) all.push(runPiper(ARGS(i === 59 ? "bad" : "good"), "line " + i).then(() => { ok++; }, () => { dropped++; }));
const last = () => runPiper(ARGS("good"), "after").then(() => "said", () => "failed");'
{ echo 'const { Gio, GLib } = imports.gi; const loop = new GLib.MainLoop(null, false); const ARGS = k => [ARGV[0], ARGV[1], k];'; part linux/main.js; echo "$RUN"
  echo 'Promise.all(all).then(last).then(r => { print(ok + " " + dropped + " " + r); loop.quit(); }); loop.run();'; } > "$T/l.js"
{ echo 'const { spawn } = require("child_process"), path = require("path"); const PIPER = process.argv[2], ARGS = k => [process.argv[3], k];'; part windows/app/main.js; echo "$RUN"
  echo 'Promise.all(all).then(last).then(r => console.log(ok + " " + dropped + " " + r));'; } > "$T/w.js"
check() { # name, result, log
  local most; most=$(awk '/start/{n++; if(n>m)m=n} /end/{n--} END{print m+0}' "$3")
  [ "$most" = 2 ] || { echo "FAILED $1: $most Pipers at once"; exit 1; }
  read -r ok dropped after <<< "$2"
  [ $((ok + dropped)) = 60 ] && [ "$ok" -ge 2 ] && [ "$ok" -le 6 ] && [ "$after" = said ] || { echo "FAILED $1: $2"; exit 1; }
  echo "OK $1: 60 lines asked for at once, at most $most Pipers, $dropped old lines dropped, and the next line is said"
}
check Linux "$(timeout 20 gjs "$T/l.js" "$T/piper" "$T/l.log")" "$T/l.log"
check Windows "$(timeout 20 node "$T/w.js" "$T/piper" "$T/w.log")" "$T/w.log"
