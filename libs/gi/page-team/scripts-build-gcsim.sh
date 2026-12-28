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
git -C "$WORK" clean -fdq # files added by patches in an earlier run
# GO Rotation patch, safety cap: in damage mode gcsim ignores the duration, so an action that never
# becomes ready (e.g. a burst without energy) would run until out of memory
git -C "$WORK" apply "$HERE/gcsim-go-rotation.patch"
# Nefer is not merged into gcsim yet: genshinsim/gcsim pull request 3285 (head 4ee0d7d, by Matoba004),
# Go sources only. Remove this patch once GCSIM_COMMIT contains her.
git -C "$WORK" apply "$HERE/gcsim-nefer.patch"
# GO Rotation patch, team artifact optimizer: average-crit runs and a call that evaluates many builds
git -C "$WORK" apply "$HERE/gcsim-optimizer.patch"
# GO Rotation patch: the active character picks up Crystallize shards (4pc Archaic Petra, 4pc Nighttime
# Whispers, Verdict, Navia); gcsim itself only does that when the action list says so
git -C "$WORK" apply "$HERE/gcsim-shards.patch"
# GO Rotation patch, corrections of the engine (what each one is: src/TeamRotation/README.md). After
# Nefer's patch, which touches two of the same files
git -C "$WORK" apply "$HERE/gcsim-fixes.patch"
(cd "$WORK/cmd/wasm" && GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$HERE/assets/gcsim/main.wasm" .)
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" "$HERE/assets/gcsim/wasm_exec.js"
python3 "$HERE/src/TeamRotation/gcsim/generateCatalog.py" "$WORK" > "$HERE/src/TeamRotation/gcsim/gcsimCatalog.json"
python3 - "$WORK" "$HERE/src/TeamRotation/gcsim/gcsimItemParams.json" <<'PY'
import json, sys
src = sys.argv[1] + '/ui/packages/docs/src/components/Params/'
out = {'_source': 'gcsim ui/packages/docs/src/components/Params (weapon.dm.json, artifact.dm.json)'}
for k, f in [('weapons', 'weapon.dm.json'), ('sets', 'artifact.dm.json')]:
    d = json.load(open(src + f))
    out[k] = {name: {p['param']: p['desc'] for p in ps} for name, ps in d.items()}
json.dump(out, open(sys.argv[2], 'w'), indent=1, sort_keys=True)
PY
echo "$COMMIT" > "$HERE/GCSIM_COMMIT"
echo "gcsim $COMMIT built"
