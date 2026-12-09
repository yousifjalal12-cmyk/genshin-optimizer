import type {
  ArtifactSetKey,
  CharacterKey,
  GenderKey,
  WeaponKey,
} from '@genshin-optimizer/gi/consts'
import { allArtifactSetKeys } from '@genshin-optimizer/gi/consts'
import type { DocumentSection } from '@genshin-optimizer/gi/sheets'
import {
  getArtSheet,
  getCharSheet,
  getWeaponSheet,
} from '@genshin-optimizer/gi/sheets'
import type { UIData } from '@genshin-optimizer/gi/uidata'
import { input } from '@genshin-optimizer/gi/wr'
import type { ReactNode } from 'react'

/** What each team member brings: character, weapon (+refinement) and artifact set counts */
export interface MemberGear {
  charKey: CharacterKey
  weaponKey?: WeaponKey
  refinement: number
  critRate: number
  sets: Partial<Record<ArtifactSetKey, number>>
}

export function gearOf(
  ui: UIData | undefined,
  charKey: CharacterKey
): MemberGear {
  const gear: MemberGear = { charKey, refinement: 1, critRate: 0.05, sets: {} }
  if (!ui) return gear
  gear.weaponKey = ui.get(input.weapon.key).value as WeaponKey | undefined
  gear.refinement = ui.get(input.weapon.refinement).value || 1
  gear.critRate = Math.max(0, Math.min(1, ui.get(input.total.critRate_).value))
  for (const s of allArtifactSetKeys) {
    const n = ui.get(input.artSet[s]).value
    if (n >= 2) gear.sets[s] = n
  }
  return gear
}

export interface CondState {
  key: string
  name: ReactNode
}
export interface CondEntry {
  /** `${sheet}:${cond}` */
  id: string
  path: [string, string]
  owner: number
  sheet: string
  kind: 'char' | 'weapon' | 'set'
  name: ReactNode
  teamBuff: boolean
  states: CondState[]
}

export const condId = (p: readonly string[]) => `${p[0]}:${p[1]}`

type AnySection = DocumentSection & {
  path?: readonly string[]
  name?: ReactNode
  states?: unknown
  teamBuff?: boolean
  header?: { title?: ReactNode }
}

function collect(
  sections: DocumentSection[] | undefined,
  owner: number,
  kind: CondEntry['kind'],
  sheet: string,
  ui: UIData | undefined,
  out: CondEntry[]
) {
  for (const raw of sections ?? []) {
    const s = raw as AnySection
    if (!s.states) continue
    let states: Record<string, { name?: ReactNode; path?: readonly string[] }>
    try {
      states = (
        typeof s.states === 'function' ? (ui ? s.states(ui) : {}) : s.states
      ) as typeof states
    } catch {
      continue
    }
    if (s.path && s.path.length >= 2) {
      // exclusive: one path, many states
      out.push({
        id: condId(s.path),
        path: [s.path[0], s.path[1]],
        owner,
        sheet,
        kind,
        name: s.name ?? s.header?.title ?? s.path[1],
        teamBuff: !!s.teamBuff,
        states: Object.entries(states).map(([key, st]) => ({
          key,
          name: st?.name ?? key,
        })),
      })
    } else {
      // multiple: every state has its own path
      for (const [key, st] of Object.entries(states)) {
        if (!st?.path || st.path.length < 2) continue
        out.push({
          id: condId(st.path),
          path: [st.path[0], st.path[1]],
          owner,
          sheet,
          kind,
          name: st.name ?? key,
          teamBuff: !!s.teamBuff,
          states: [{ key, name: st.name ?? key }],
        })
      }
    }
  }
}

/** Every conditional (buff toggle) of every team member's character, weapon and artifact sets */
export function listConditionals(
  gears: MemberGear[],
  uis: (UIData | undefined)[],
  gender: GenderKey
): CondEntry[] {
  const out: CondEntry[] = []
  gears.forEach((g, owner) => {
    const ui = uis[owner]
    const cs = getCharSheet(g.charKey, gender)
    if (cs)
      for (const el of Object.values(cs.talent))
        collect(el?.sections, owner, 'char', g.charKey, ui, out)
    if (g.weaponKey) {
      const ws = getWeaponSheet(g.weaponKey)
      collect(ws?.document, owner, 'weapon', g.weaponKey, ui, out)
    }
    for (const [setKey, n] of Object.entries(g.sets)) {
      const as = getArtSheet(setKey as ArtifactSetKey)
      if (!as) continue
      collect(as.setEffectDocument(2), owner, 'set', setKey, ui, out)
      if ((n ?? 0) >= 4)
        collect(as.setEffectDocument(4), owner, 'set', setKey, ui, out)
    }
  })
  // de-duplicate (same path from two members, e.g. two Noblesse users): keep first
  const seen = new Set<string>()
  return out.filter((c) => {
    const k = `${c.id}#${c.owner}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}
