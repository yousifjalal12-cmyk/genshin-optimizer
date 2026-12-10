#!/usr/bin/env bash
# Builds the gcsim simulation engine (https://github.com/genshinsim/gcsim, MIT) to WebAssembly
# for the "Team DPS / Rotation" tab, and regenerates the action catalog from the same commit.
#
#   usage: libs/gi/page-team/scripts-build-gcsim.sh [gcsim-commit]
#   needs: git, go (version from gcsim's go.mod), python3 + pyyaml
#
# Output (git-ignored, served as /assets/gcsim/*):
#   libs/gi/page-team/assets/gcsim/main.wasm
#   libs/gi/page-team/assets/gcsim/wasm_exec.js
# Output (committed):
#   libs/gi/page-team/src/TeamRotation/gcsim/gcsimCatalog.json
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
COMMIT="${1:-$(cat "$HERE/GCSIM_COMMIT")}"
WORK="${GCSIM_DIR:-$HERE/.gcsim-src}"
if [ ! -d "$WORK/.git" ]; then
  git clone https://github.com/genshinsim/gcsim.git "$WORK"
fi
git -C "$WORK" fetch --depth 1 origin "$COMMIT"
git -C "$WORK" checkout --quiet --force "$COMMIT"
# safety cap: in damage mode gcsim ignores the duration, so an action that never
# becomes ready (e.g. a burst without energy) would run until out of memory
git -C "$WORK" apply "$HERE/gcsim-damage-mode-cap.patch"
(cd "$WORK/cmd/wasm" && GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$HERE/assets/gcsim/main.wasm" .)
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" "$HERE/assets/gcsim/wasm_exec.js"
python3 "$HERE/src/TeamRotation/gcsim/generateCatalog.py" "$WORK" > "$HERE/src/TeamRotation/gcsim/gcsimCatalog.json"
echo "$COMMIT" > "$HERE/GCSIM_COMMIT"
echo "gcsim $COMMIT built"
