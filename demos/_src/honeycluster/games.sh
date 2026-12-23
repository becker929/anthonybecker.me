#!/usr/bin/env bash
# Fetch the games people played and replay them. See README.md.
set -euo pipefail
GAME="$(cd "${1:?usage: games.sh <path to a checkout of isoshards-mini> [--orders] [--now]}" && pwd)"
shift
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
OUT="$GAME/local/games/site"
mkdir -p "$OUT"
npx wrangler d1 execute honeycluster-games --remote --json --command "SELECT id, rules, tape, first_at, last_at FROM games ORDER BY n" |
  python3 -c '
import json, pathlib, sys
rows = json.load(sys.stdin)[0]["results"]
for r in rows:
    (pathlib.Path(sys.argv[1]) / (r["id"] + ".json")).write_text(json.dumps(r))
print(len(rows), "games on the site")' "$OUT"
if compgen -G "$OUT/*.json" > /dev/null; then
  python3 "$GAME/scripts/replay.py" "$OUT" "$@" | tee "$GAME/local/games/report.txt"
fi
