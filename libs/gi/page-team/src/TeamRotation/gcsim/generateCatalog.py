#!/usr/bin/env python3
"""
Generate gcsimCatalog.json from a gcsim checkout (https://github.com/genshinsim/gcsim, MIT).

Everything comes from gcsim's own sources - nothing is typed by hand:
  - internal/characters/*/config.yml : key, shortcuts, ability params/notes, frame-count sources (TC credits)
  - internal/characters/*/zz_*.dm.go : params each action accepts (gcsim's validation table)
  - internal/characters/*/*.go       : which actions the character implements
  - internal/weapons/**/config.yml, internal/artifacts/*/config.yml : supported weapon / set keys

usage: python3 generateCatalog.py /path/to/gcsim > gcsimCatalog.json
"""
import json, os, re, sys, glob, subprocess

try:
    import yaml  # type: ignore
except ImportError:  # minimal fallback: we only need a few fields
    yaml = None

root = sys.argv[1]

METHODS = {
    'Attack': 'attack', 'ChargeAttack': 'charge', 'Aimed': 'aim', 'Skill': 'skill',
    'Burst': 'burst', 'HighPlungeAttack': 'high_plunge', 'LowPlungeAttack': 'low_plunge',
    'Dash': 'dash', 'Jump': 'jump', 'Walk': 'walk',
}
ACTION_CONST = {
    'ActionAttack': 'attack', 'ActionCharge': 'charge', 'ActionAim': 'aim', 'ActionSkill': 'skill',
    'ActionBurst': 'burst', 'ActionHighPlunge': 'high_plunge', 'ActionLowPlunge': 'low_plunge',
    'ActionDash': 'dash', 'ActionJump': 'jump', 'ActionWalk': 'walk', 'ActionSwap': 'swap',
}

def load_yaml(path):
    with open(path) as f:
        txt = f.read()
    if yaml:
        return yaml.safe_load(txt)
    # fallback: only top-level name
    m = re.search(r'^name:\s*(\S+)', txt, re.M)
    return {'name': m.group(1) if m else None}

def keys_of(pattern):
    out = []
    for p in sorted(glob.glob(os.path.join(root, pattern))):
        y = load_yaml(p) or {}
        if y.get('name'):
            out.append(y['name'])
    return sorted(set(out))

chars = {}
for cfg in sorted(glob.glob(os.path.join(root, 'internal/characters/**/config.yml'), recursive=True)):
    d = os.path.dirname(cfg)
    y = load_yaml(cfg) or {}
    name = y.get('name')
    if not name:
        continue
    src = ''
    srcfiles = glob.glob(os.path.join(d, '*.go'))
    # travelers: <element>/<aether|lumine>/ embed the shared implementation in traveler/common/<element>
    parts = d.split(os.sep)
    if 'traveler' in parts:
        ele = parts[parts.index('traveler') + 1]
        srcfiles += glob.glob(os.path.join(root, 'internal/characters/traveler/common', ele, '*.go'))
    for g in srcfiles:
        if g.endswith('_test.go'):
            continue
        with open(g) as f:
            src += f.read() + '\n'
    implemented = sorted({METHODS[m] for m in re.findall(r'func \(c \*(?:char|Traveler)\) (\w+)\(p map\[string\]int\)', src) if m in METHODS})
    params = {}
    m = re.search(r'paramsFor := map\[action\.Action\]\[\]string\{(.*?)\n\t\}', src, re.S)
    if m:
        for act, lst in re.findall(r'action\.(\w+):\s*\{([^}]*)\}', m.group(1)):
            params[ACTION_CONST.get(act, act)] = re.findall(r'"([^"]+)"', lst)
    abilities = {}
    for a in (y.get('abilities') or []):
        if not isinstance(a, dict) or not a.get('name'):
            continue
        abilities[a['name']] = {
            'note': a.get('note'),
            'params': {k: str(v) for k, v in (a.get('params') or {}).items()},
        }
    frames = []
    for fr in ((y.get('docs') or {}).get('frames') or []):
        if isinstance(fr, dict):
            frames.append({k: fr.get(k) for k in ('count', 'count_credit', 'video', 'video_credit') if fr.get(k)})
    chars[name] = {
        'shortcuts': y.get('shortcuts') or [],
        'actions': implemented,
        'params': params,
        'abilities': abilities,
        'frameSources': frames,
    }

try:
    commit = subprocess.check_output(['git', '-C', root, 'rev-parse', 'HEAD'], text=True).strip()
except Exception:
    commit = 'unknown'

json.dump({
    'source': 'https://github.com/genshinsim/gcsim',
    'commit': commit,
    'characters': chars,
    'weapons': keys_of('internal/weapons/*/*/config.yml'),
    'sets': keys_of('internal/artifacts/*/config.yml'),
}, sys.stdout, indent=1, ensure_ascii=False, sort_keys=True)
