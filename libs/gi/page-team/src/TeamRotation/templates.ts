import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { HitOption } from './calc'
import { particleInfo } from './particles'
import type { AttackType, RotHit } from './types'

export interface TplHit {
  path: [string, string] | []
  delay: number
  label?: string
  onField?: boolean
  /** number, or take the character's default from the particle table */
  particles?: number | 'cast' | 'perHit'
  gauge?: number
  icd?: string
  attackType?: AttackType
  burstCast?: boolean
  skillCast?: boolean
}

export interface ActionTpl {
  id: string
  label: string
  kind: 'normal' | 'charged' | 'plunging' | 'skill' | 'burst' | 'combo'
  /** animation time: next action is placed after it */
  duration: number
  hits: TplHit[]
}

const castE = (): TplHit => ({
  path: [],
  delay: 0,
  onField: true,
  skillCast: true,
  label: 'E cast',
  attackType: 'skill',
})
const castQ = (): TplHit => ({
  path: [],
  delay: 0,
  onField: true,
  burstCast: true,
  label: 'Q cast',
  attackType: 'burst',
})
const ticks = (
  path: [string, string],
  n: number,
  start: number,
  every: number,
  extra: Partial<TplHit> = {}
): TplHit[] =>
  Array.from({ length: n }, (_, i) => ({
    path,
    delay: +(start + i * every).toFixed(2),
    onField: false,
    attackType: path[0] as AttackType,
    ...extra,
  }))

const musou = (keys: string[], attackType: AttackType, dur: number) => ({
  dur,
  hits: keys.map(
    (k, j): TplHit => ({
      path: ['burst', k],
      delay: +(0.15 + j * 0.15).toFixed(2),
      onField: true,
      attackType,
      icd: 'musou',
    })
  ),
})

function seq(
  id: string,
  label: string,
  parts: { dur: number; hits: TplHit[] }[]
): ActionTpl {
  let t = 0
  const hits: TplHit[] = []
  for (const p of parts) {
    for (const h of p.hits)
      hits.push({ ...h, delay: +(t + h.delay).toFixed(2) })
    t += p.dur
  }
  return { id, label, kind: 'combo', duration: +t.toFixed(2), hits }
}

const MUSOU = [
  musou(['hit1'], 'normal', 0.4),
  musou(['hit2'], 'normal', 0.45),
  musou(['hit3'], 'normal', 0.5),
  musou(['hit41', 'hit42'], 'normal', 0.55),
  musou(['hit5'], 'normal', 0.65),
  musou(['charged1', 'charged2'], 'charged', 0.9),
]

/** Hand-tuned actions (timings approximate, editable after insertion) */
export const CURATED: Partial<Record<CharacterKey, ActionTpl[]>> = {
  RaidenShogun: [
    {
      id: 'E',
      label: 'E',
      kind: 'skill',
      duration: 0.9,
      hits: [
        castE(),
        { path: ['skill', 'dmg'], delay: 0.5, icd: '', particles: 0 },
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.9,
      hits: [
        castQ(),
        { path: ['burst', 'dmg'], delay: 1.6, icd: '', gauge: 2 },
      ],
    },
    ...['N1', 'N2', 'N3', 'N4', 'N5', 'CA'].map(
      (n, i): ActionTpl => ({
        id: `Q${n}`,
        label: `Musou ${n}`,
        kind: 'combo',
        duration: MUSOU[i].dur,
        hits: MUSOU[i].hits,
      })
    ),
    seq('QCombo', 'Musou N5+CA', MUSOU),
  ],
  Xiangling: [
    {
      id: 'E',
      label: 'E (Guoba)',
      kind: 'skill',
      duration: 0.7,
      hits: [
        castE(),
        ...ticks(['skill', 'press'], 4, 1.6, 1.5, {
          particles: 'perHit',
          icd: '',
        }),
      ],
    },
    {
      id: 'Q',
      label: 'Q (Pyronado)',
      kind: 'burst',
      duration: 1.3,
      hits: [
        castQ(),
        { path: ['burst', 'dmg1'], delay: 0.3, onField: true, icd: 'qswing' },
        { path: ['burst', 'dmg2'], delay: 0.6, onField: true, icd: 'qswing' },
        { path: ['burst', 'dmg3'], delay: 0.95, onField: true, icd: 'qswing' },
        ...ticks(['burst', 'dmgNado'], 8, 1.6, 1.17, { icd: 'pyronado' }),
      ],
    },
  ],
  Xingqiu: [
    {
      id: 'E',
      label: 'E',
      kind: 'skill',
      duration: 1.5,
      hits: [
        castE(),
        {
          path: ['skill', 'press1'],
          delay: 0.45,
          onField: true,
          particles: 'cast',
          icd: '',
        },
        { path: ['skill', 'press2'], delay: 0.75, onField: true, icd: '' },
      ],
    },
    {
      id: 'Q',
      label: 'Q (Rain Swords تلقائية)',
      kind: 'burst',
      duration: 1.0,
      hits: [castQ()],
    },
  ],
  Bennett: [
    {
      id: 'E',
      label: 'E press',
      kind: 'skill',
      duration: 0.7,
      hits: [
        castE(),
        {
          path: ['skill', 'press'],
          delay: 0.3,
          onField: true,
          particles: 'cast',
          gauge: 2,
          icd: '',
        },
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.0,
      hits: [
        castQ(),
        {
          path: ['burst', 'dmg'],
          delay: 0.75,
          onField: true,
          gauge: 2,
          icd: '',
        },
      ],
    },
  ],
  Fischl: [
    {
      id: 'E',
      label: 'E (Oz)',
      kind: 'skill',
      duration: 0.6,
      hits: [
        castE(),
        { path: ['skill', 'summonDmg'], delay: 0.4, onField: true, icd: '' },
        ...ticks(['skill', 'ozDmg'], 10, 1.4, 1.0, {
          particles: 'perHit',
          icd: 'oz',
        }),
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.2,
      hits: [
        castQ(),
        { path: ['burst', 'dmg'], delay: 0.5, onField: true, icd: '' },
      ],
    },
  ],
  Sucrose: [
    {
      id: 'E',
      label: 'E',
      kind: 'skill',
      duration: 0.8,
      hits: [
        castE(),
        {
          path: ['skill', 'press'],
          delay: 0.4,
          onField: true,
          particles: 'cast',
          icd: '',
        },
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.2,
      hits: [castQ(), ...ticks(['burst', 'dot'], 3, 1.0, 2.0, { icd: '' })],
    },
  ],
  KaedeharaKazuha: [
    {
      id: 'E',
      label: 'E press + plunge',
      kind: 'skill',
      duration: 1.6,
      hits: [
        castE(),
        {
          path: ['skill', 'press'],
          delay: 0.3,
          onField: true,
          particles: 'cast',
          icd: '',
        },
        {
          path: ['skill', 'phigh'],
          delay: 1.3,
          onField: true,
          attackType: 'plunging',
          icd: '',
        },
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.4,
      hits: [
        castQ(),
        { path: ['burst', 'dmg'], delay: 0.8, onField: true, icd: '' },
        ...ticks(['burst', 'dot'], 4, 2.0, 2.0, { icd: 'qdot' }),
      ],
    },
  ],
  Nahida: [
    {
      id: 'E',
      label: 'E press (Tri-Karma تلقائي)',
      kind: 'skill',
      duration: 0.6,
      hits: [
        castE(),
        {
          path: ['skill', 'pressDmg'],
          delay: 0.3,
          onField: true,
          particles: 'cast',
          icd: '',
        },
      ],
    },
    { id: 'Q', label: 'Q', kind: 'burst', duration: 1.4, hits: [castQ()] },
  ],
  Yelan: [
    {
      id: 'E',
      label: 'E',
      kind: 'skill',
      duration: 0.9,
      hits: [
        castE(),
        {
          path: ['skill', 'dmg'],
          delay: 0.6,
          onField: true,
          particles: 'cast',
          icd: '',
        },
      ],
    },
    {
      id: 'Q',
      label: 'Q (Exquisite Throw تلقائي)',
      kind: 'burst',
      duration: 1.1,
      hits: [
        castQ(),
        { path: ['burst', 'pressDmg'], delay: 0.8, onField: true, icd: '' },
      ],
    },
  ],
  Furina: [
    {
      id: 'E',
      label: 'E (Salon Members)',
      kind: 'skill',
      duration: 0.7,
      hits: [
        castE(),
        { path: ['skill', 'bubbleDmg'], delay: 0.3, onField: true, icd: '' },
        ...ticks(['skill', 'usherDmg'], 9, 1.6, 3.2, {
          particles: 'perHit',
          icd: 'usher',
        }),
        ...ticks(['skill', 'chevalDmg'], 18, 1.5, 1.6, { icd: 'cheval' }),
        ...ticks(['skill', 'crabDmg'], 6, 2.0, 4.8, { icd: 'crab' }),
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.4,
      hits: [
        castQ(),
        { path: ['burst', 'skillDmg'], delay: 1.0, onField: true, icd: '' },
      ],
    },
  ],
  Zhongli: [
    {
      id: 'E',
      label: 'E hold',
      kind: 'skill',
      duration: 1.0,
      hits: [
        castE(),
        { path: ['skill', 'holdDMG'], delay: 0.6, onField: true, icd: '' },
        ...ticks(['skill', 'resonance'], 10, 2.0, 2.0, {
          particles: 'perHit',
          icd: 'stele',
        }),
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.6,
      hits: [
        castQ(),
        { path: ['burst', 'dmg'], delay: 1.3, onField: true, icd: '' },
      ],
    },
  ],
  Shenhe: [
    {
      id: 'E',
      label: 'E press',
      kind: 'skill',
      duration: 0.7,
      hits: [
        castE(),
        {
          path: ['skill', 'press'],
          delay: 0.3,
          onField: true,
          particles: 'cast',
          icd: '',
        },
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.0,
      hits: [
        castQ(),
        { path: ['burst', 'dmg'], delay: 0.6, onField: true, icd: '' },
        ...ticks(['burst', 'dot'], 6, 1.6, 2.0, { icd: 'qdot' }),
      ],
    },
  ],
  Chevreuse: [
    {
      id: 'E',
      label: 'E press',
      kind: 'skill',
      duration: 0.6,
      hits: [
        castE(),
        {
          path: ['skill', 'pressDmg'],
          delay: 0.3,
          onField: true,
          particles: 'cast',
          icd: '',
        },
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.4,
      hits: [
        castQ(),
        { path: ['burst', 'grenadeDmg'], delay: 0.7, onField: true, icd: '' },
        ...ticks(['burst', 'shellDmg'], 8, 1.0, 0.1, { icd: 'shell' }),
      ],
    },
  ],
  Faruzan: [
    {
      id: 'E',
      label: 'E + charged + vortex',
      kind: 'skill',
      duration: 2.0,
      hits: [
        castE(),
        {
          path: ['skill', 'skillDmg'],
          delay: 0.3,
          onField: true,
          particles: 'cast',
          icd: '',
        },
        { path: ['skill', 'vortexDmg'], delay: 1.8, onField: true, icd: '' },
      ],
    },
    {
      id: 'Q',
      label: 'Q',
      kind: 'burst',
      duration: 1.2,
      hits: [
        castQ(),
        { path: ['burst', 'dmg'], delay: 0.9, onField: true, icd: '' },
      ],
    },
  ],
}

/** Actions generated from GO's display data (works for every character) */
export function genericTemplates(opts: HitOption[]): ActionTpl[] {
  const out: ActionTpl[] = []
  const bySec = (s: string) => opts.filter((o) => o.section === s)
  const normal = bySec('normal')
  const normalTpls = normal.map(
    (o, i): ActionTpl => ({
      id: `N${i + 1}`,
      label: `N${i + 1}`,
      kind: 'normal',
      duration: 0.45,
      hits: [
        {
          path: o.path,
          delay: 0.15,
          onField: true,
          attackType: 'normal',
          icd: 'normal',
        },
      ],
    })
  )
  out.push(...normalTpls)
  if (normal.length > 1)
    out.push(
      seq(
        'Combo',
        `Combo N1→N${normal.length}`,
        normalTpls.map((t) => ({ dur: t.duration, hits: t.hits }))
      )
    )
  const charged = bySec('charged')
  if (charged.length)
    out.push({
      id: 'CA',
      label: 'CA',
      kind: 'charged',
      duration: 0.9,
      hits: charged.map((o, j) => ({
        path: o.path,
        delay: +(0.3 + j * 0.2).toFixed(2),
        onField: true,
        attackType: 'charged',
        icd: 'charged',
      })),
    })
  bySec('plunging').forEach((o, i) =>
    out.push({
      id: `P${i}`,
      label: `Plunge ${i + 1}`,
      kind: 'plunging',
      duration: 0.8,
      hits: [
        {
          path: o.path,
          delay: 0.5,
          onField: true,
          attackType: 'plunging',
          icd: '',
        },
      ],
    })
  )
  bySec('skill').forEach((o, i) =>
    out.push({
      id: `E${i}`,
      label: `E: ${o.path[1]}`,
      kind: 'skill',
      duration: 0.8,
      hits: [
        castE(),
        { path: o.path, delay: 0.3, onField: true, particles: 'cast', icd: '' },
      ],
    })
  )
  const burst = bySec('burst')
  if (burst.length)
    out.push({
      id: 'Qg',
      label: `Q: ${burst[0].path[1]}`,
      kind: 'burst',
      duration: 1.5,
      hits: [
        castQ(),
        { path: burst[0].path, delay: 1.0, onField: true, icd: '' },
      ],
    })
  return out
}

export function templatesFor(
  key: CharacterKey,
  opts: HitOption[]
): ActionTpl[] {
  const generic = genericTemplates(opts)
  const curated = CURATED[key]
  if (!curated) return generic
  // curated skill/burst replace the generic ones; generic normals/charged/plunge are kept
  return [
    ...curated,
    ...generic.filter((g) => g.kind !== 'skill' && g.kind !== 'burst'),
  ]
}

const uid = () => Math.random().toString(36).slice(2, 10)

/** Turn a template into rotation hits starting at t0 (hits whose node doesn't exist for this build are dropped) */
export function instantiate(
  tpl: ActionTpl,
  t0: number,
  teamCharId: string,
  charKey: CharacterKey,
  opts: HitOption[]
): RotHit[] {
  const has = (p: TplHit['path']) =>
    p.length === 0 || opts.some((o) => o.path[0] === p[0] && o.path[1] === p[1])
  const pi = particleInfo(charKey)
  const group = uid()
  let castGiven = false
  return tpl.hits
    .filter((h) => has(h.path))
    .map((h): RotHit => {
      let particles = 0
      if (typeof h.particles === 'number') particles = h.particles
      else if (h.particles === 'perHit') particles = pi.perHit ?? 0
      else if (h.particles === 'cast' && !castGiven) {
        particles = pi.cast ?? pi.perHit ?? 0
        castGiven = true
      }
      return {
        id: uid(),
        t: Math.round((t0 + h.delay) * 100) / 100,
        teamCharId,
        path: h.path,
        label: h.label ?? `${tpl.label} · ${h.path[1] ?? ''}`,
        reaction: 'auto',
        onField: h.onField ?? true,
        gauge: h.gauge ?? 1,
        icd: h.icd ?? (h.path[0] as string) ?? '',
        particles,
        attackType: h.attackType ?? (h.path[0] as AttackType | undefined),
        burstCast: h.burstCast,
        skillCast: h.skillCast,
        group,
      }
    })
}
