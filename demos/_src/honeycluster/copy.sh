#!/usr/bin/env bash
# Copy the committed game into /honeycluster/. See README.md.
set -euo pipefail
GAME="${1:?usage: copy.sh <path to a checkout of isoshards-mini>}"
OUT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)/honeycluster"
mkdir -p "$OUT"
rm -rf "$OUT/page"
git -C "$GAME" archive HEAD index.html page sim_wasm.js LICENSE | tar -x -C "$OUT"
git -C "$GAME" rev-parse HEAD > "$OUT/SOURCE"
python3 - "$OUT/index.html" <<'PY'
import sys
path = sys.argv[1]
page = open(path, encoding="utf-8").read()
title = "  <title>Isoshards Mini</title>\n"
assert page.count(title) == 1, "index.html no longer has the title line this script looks for"
text = "Keep a small crew alive, open up the land around them, and light the beacon."
page = page.replace(title, "  <title>Honeycluster</title>\n" + f'''  <meta name="description" content="{text}">
  <meta name="theme-color" content="#faf5e8">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Anthony Becker">
  <meta property="og:title" content="Honeycluster">
  <meta property="og:description" content="{text}">
  <meta property="og:url" content="https://anthonybecker.me/honeycluster/">
  <meta property="og:image" content="https://anthonybecker.me/honeycluster/card.jpg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="A marker drawing of a small base on one piece of land: ice, meadow, ridge, springs and craters, with clouds over the parts nobody has seen.">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="games" content="/api/honeycluster/games">
''')
open(path, "w", encoding="utf-8").write(page)
PY
echo "Copied $(cat "$OUT/SOURCE") to $OUT"
