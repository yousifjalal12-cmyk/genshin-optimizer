import type {
  CharacterKey,
  CharacterSheetKey,
  GenderKey,
} from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase } from '@genshin-optimizer/gi/db'
import { getCharEle, getCharParam } from '@genshin-optimizer/gi/stats'
import { getTeamData, resolveInfo } from '@genshin-optimizer/gi/ui'
import type { CalcResult, UIData } from '@genshin-optimizer/gi/uidata'
import { uiDataForTeam } from '@genshin-optimizer/gi/uidata'
import { input } from '@genshin-optimizer/gi/wr'
import type { ReactNode } from 'react'
import {
  type Aura,
  type AuraReaction,
  applyElement,
  type Ele,
  OFF_FIELD_MULT,
  particleValue,
} from './aura'
import type { RotationDoc, RotHit } from './types'

export interface Member {
  teamCharId: string
  key: CharacterKey
  ele: Ele
  cost: number
}

/** Sections of GO's display data that hold damage numbers usable as rotation hits */
const SKIP_SECTIONS = new Set([
  'basic',
  'character',
  'bonusStats',
  'teamBuff',
  'reaction',
  'moonsign',
])
const ELEMENTS: Ele[] = [
  'pyro',
  'hydro',
  'electro',
  'cryo',
  'anemo',
  'geo',
  'dendro',
  'physical',
]

export interface HitOption {
  path: [string, string]
  section: string
  /** ReactNode (GO translation element) */
  name: ReactNode
  ele: Ele
  value: number
}

const nodeName = (n: CalcResult, fallback: string): ReactNode =>
  (resolveInfo(n.info).name as ReactNode) ?? fallback

/** list every damage node GO shows for a character (all talents, constellations, weapon, sets, custom multi-targets) */
export function listHitOptions(ui: UIData): HitOption[] {
  const out: HitOption[] = []
  const display = ui.getDisplay()
  for (const [section, nodes] of Object.entries(display)) {
    if (SKIP_SECTIONS.has(section)) continue
    for (const [key, node] of Object.entries(nodes ?? {})) {
      const n = node as CalcResult
      if (!n || n.isEmpty || typeof n.value !== 'number') continue
      const variant = n.info?.variant as string | undefined
      if (!variant || !ELEMENTS.includes(variant as Ele)) continue
      if (n.info?.unit === '%') continue
      out.push({
        path: [section, key],
        section,
        name: nodeName(n, key),
        ele: variant as Ele,
        value: n.value,
      })
    }
  }
  return out
}

export function burstCost(key: CharacterKey, gender: GenderKey): number {
  try {
    const sheetKey = (
      key.startsWith('Traveler') ? `${key}${gender}` : key
    ) as CharacterSheetKey
    const arr = getCharParam(sheetKey)?.burst as unknown as (
      | number
      | number[]
    )[]
    const last = arr?.[arr.length - 1]
    const v = Array.isArray(last) ? last[0] : last
    if (typeof v === 'number' && v >= 20 && v <= 120 && v % 5 === 0) return v
  } catch {
    /* fall through */
  }
  return 80
}

type TeamUI = Partial<Record<CharacterKey, { target: UIData }>>

/** Builds & caches GO's team calculation for each (active character, reaction) state. */
export class TeamEvaluator {
  private cache = new Map<string, TeamUI>()
  constructor(
    private database: ArtCharDatabase,
    private teamId: string,
    private gender: GenderKey
  ) {}

  get(
    activeKey: CharacterKey,
    hitterTcId = '',
    reaction: string | undefined = undefined
  ): TeamUI {
    const k = `${activeKey}|${reaction ? hitterTcId : ''}|${reaction ?? ''}`
    const hit = this.cache.get(k)
    if (hit) return hit
    const bundle = getTeamData(
      this.database,
      this.teamId,
      '',
      0,
      undefined,
      undefined,
      undefined,
      (tcId, info) => ({
        ...info,
        hitMode: 'avgHit',
        reaction:
          reaction && tcId === hitterTcId ? (reaction as never) : undefined,
      })
    )
    const ui: TeamUI = bundle
      ? uiDataForTeam(bundle.teamData, this.gender, activeKey)
      : {}
    this.cache.set(k, ui)
    return ui
  }

  get size() {
    return this.cache.size
  }
}

// ===================== Simulation =====================

export interface HitLog {
  id: string
  t: number
  member: number
  label: string
  ele: Ele
  applied: boolean
  reaction?: string
  dmg: number
  isReaction?: boolean
  active: number
}

export interface EnergyReport {
  member: number
  cost: number
  start: number
  end: number
  particleRaw: number
  particleGain: number
  flat: number
  total: number
  wasted: number
  er: number
  erNeeded: number
  bursts: { t: number; energy: number; ok: boolean }[]
  series: { t: number; e: number }[]
  sources: Record<string, number>
}

export interface Warning {
  t: number
  member?: number
  msg: string
}

export interface RotationResult {
  length: number
  total: number
  dps: number
  hits: HitLog[]
  perMember: { member: number; dmg: number; dps: number; share: number }[]
  energy: EnergyReport[]
  warnings: Warning[]
  swaps: { t: number; to: number }[]
  states: number
}

type QItem =
  | { kind: 'hit'; t: number; seq: number; hit: RotHit }
  | {
      kind: 'particle'
      t: number
      seq: number
      count: number
      ele: Ele | 'clear'
      source: string
    }

interface Carry {
  gainAfterBurst: number[]
  bursted: boolean[]
}

function pass(
  doc: RotationDoc,
  members: Member[],
  ev: TeamEvaluator,
  carry?: Carry
): { result: RotationResult; carry: Carry } {
  const idxOf = new Map(members.map((m, i) => [m.teamCharId, i]))
  const hitsSorted = doc.hits
    .filter((h) => idxOf.has(h.teamCharId))
    .sort((a, b) => a.t - b.t)
  const queue: QItem[] = []
  let seq = 0
  for (const h of hitsSorted)
    queue.push({ kind: 'hit', t: h.t, seq: seq++, hit: h })

  const lastT = hitsSorted.length ? hitsSorted[hitsSorted.length - 1].t : 0
  const length = doc.length > 0 ? doc.length : Math.max(1, lastT + 0.5)
  if (doc.enemyParticles > 0) {
    const k = Math.max(1, Math.round(doc.enemyParticles))
    for (let i = 0; i < k; i++)
      queue.push({
        kind: 'particle',
        t: (length * (i + 0.5)) / k,
        seq: seq++,
        count: doc.enemyParticles / k,
        ele: 'clear',
        source: 'أعداء',
      })
  }

  const firstOnField = hitsSorted.find((h) => h.onField)
  let active = firstOnField ? idxOf.get(firstOnField.teamCharId)! : 0
  let lastSwap = Number.NEGATIVE_INFINITY
  let aura: Aura | null = null
  const icd = new Map<string, { start: number; count: number }>()
  const logs: HitLog[] = []
  const warnings: Warning[] = []
  const swaps: { t: number; to: number }[] = []

  const energy = members.map((m, i) => {
    const start =
      carry && carry.bursted[i] ? Math.min(m.cost, carry.gainAfterBurst[i]) : 0
    return {
      e: start,
      start,
      particleRaw: 0,
      particleGain: 0,
      flat: 0,
      wasted: 0,
      gainAfter: 0,
      didBurst: false,
      bursts: [] as { t: number; energy: number; ok: boolean }[],
      series: [{ t: 0, e: start }],
      sources: {} as Record<string, number>,
    }
  })
  const n = members.length
  const offMult = OFF_FIELD_MULT[n] ?? 0.6

  const uiFor = (i: number, tcId = '', reaction?: string) =>
    ev.get(members[active].key, tcId, reaction)[members[i].key]?.target

  const give = (i: number, amount: number, source: string, t: number) => {
    const s = energy[i]
    const before = s.e
    s.e = Math.min(members[i].cost, s.e + amount)
    if (s.e - before < amount) s.wasted += amount - (s.e - before)
    s.sources[source] = (s.sources[source] ?? 0) + amount
    if (s.didBurst) s.gainAfter += amount
    s.series.push({ t, e: s.e })
  }

  const icdApplies = (member: number, tag: string, t: number) => {
    if (!tag) return true
    const key = `${member}:${tag}`
    const s = icd.get(key)
    if (!s || t - s.start >= 2.5) {
      icd.set(key, { start: t, count: 0 })
      return true
    }
    s.count++
    return s.count % 3 === 0
  }

  let guard = 0
  while (queue.length && guard++ < 50000) {
    let bi = 0
    for (let i = 1; i < queue.length; i++) {
      const a = queue[i]
      const b = queue[bi]
      if (a.t < b.t - 1e-9 || (Math.abs(a.t - b.t) < 1e-9 && a.seq < b.seq))
        bi = i
    }
    const it = queue.splice(bi, 1)[0]
    const t = it.t

    if (it.kind === 'particle') {
      for (let i = 0; i < n; i++) {
        const base =
          particleValue(it.ele, members[i].ele) *
          it.count *
          (i === active ? 1 : offMult)
        const er = uiFor(i)?.get(input.total.enerRech_).value ?? 1
        energy[i].particleRaw += base
        energy[i].particleGain += base * er
        give(
          i,
          base * er,
          it.ele === 'clear' ? 'جزيئات محايدة' : `جزيئات ${it.ele}`,
          t
        )
      }
      continue
    }

    const h = it.hit
    const mi = idxOf.get(h.teamCharId)!
    const m = members[mi]
    if (h.onField && mi !== active) {
      if (t - lastSwap < doc.swapCd - 1e-6)
        warnings.push({
          t,
          member: mi,
          msg: `تبديل قبل انتهاء كولداون التبديل (${(t - lastSwap).toFixed(2)}s)`,
        })
      active = mi
      lastSwap = t
      swaps.push({ t, to: mi })
    }
    if (h.burstCast) {
      const s = energy[mi]
      const ok = s.e >= m.cost - 0.05
      s.bursts.push({ t, energy: s.e, ok })
      if (!ok)
        warnings.push({
          t,
          member: mi,
          msg: `طاقة غير كافية للبيرست (${s.e.toFixed(1)}/${m.cost})`,
        })
      s.e = 0
      s.didBurst = true
      s.gainAfter = 0
      s.series.push({ t, e: 0 })
    }

    if (h.path.length === 2) {
      const [section, key] = h.path
      const baseUi = uiFor(mi)
      const baseNode = baseUi?.getDisplay()[section]?.[key] as
        | CalcResult
        | undefined
      if (!baseNode) {
        warnings.push({
          t,
          member: mi,
          msg: `لم يتم العثور على الضربة: ${h.label}`,
        })
      } else {
        const ele = ((baseNode.info?.variant as Ele) ?? m.ele) as Ele
        const applied = ele !== 'physical' && icdApplies(mi, h.icd, t)
        let amp: string | undefined
        let trans: { key: string; name: string } | undefined
        let reactionName: string | undefined
        if (
          h.reaction === 'vaporize' ||
          h.reaction === 'melt' ||
          h.reaction === 'spread' ||
          h.reaction === 'aggravate'
        ) {
          amp = h.reaction
          reactionName = h.reaction
        } else if (applied && doc.autoReactions && h.reaction === 'auto') {
          const r = applyElement(aura, ele, h.gauge || 1, t)
          aura = r.aura
          const rx: AuraReaction | undefined = r.reaction
          if (rx === 'vaporize' || rx === 'melt') amp = rx
          else if (rx === 'quicken') {
            if (ele === 'electro') amp = 'aggravate'
            if (ele === 'dendro') amp = 'spread'
          } else if (
            rx === 'overloaded' ||
            rx === 'electrocharged' ||
            rx === 'superconduct' ||
            rx === 'bloom' ||
            rx === 'burning'
          )
            trans = { key: rx, name: rx }
          else if (rx === 'swirl' && r.absorbed)
            trans = { key: `${r.absorbed}Swirl`, name: `${r.absorbed} swirl` }
          reactionName = amp ?? trans?.name ?? rx
        }
        const ui = amp ? uiFor(mi, h.teamCharId, amp) : baseUi
        const node = (amp ? ui?.getDisplay()[section]?.[key] : baseNode) as
          | CalcResult
          | undefined
        logs.push({
          id: h.id,
          t,
          member: mi,
          label: h.label,
          ele,
          applied,
          reaction: reactionName,
          dmg: node?.value ?? 0,
          active,
        })
        if (trans) {
          const tn = baseUi?.getDisplay()['reaction']?.[trans.key] as
            | CalcResult
            | undefined
          if (tn && tn.value > 0)
            logs.push({
              id: `${h.id}-r`,
              t,
              member: mi,
              label: trans.name,
              ele,
              applied: false,
              reaction: trans.name,
              dmg: tn.value,
              isReaction: true,
              active,
            })
        }
      }
    }

    if (h.particles > 0)
      queue.push({
        kind: 'particle',
        t: t + doc.particleDelay,
        seq: seq++,
        count: h.particles,
        ele: m.ele,
        source: h.label,
      })
    if (h.flatEnergy)
      for (let i = 0; i < n; i++) {
        energy[i].flat += h.flatEnergy
        give(i, h.flatEnergy, h.label, t)
      }
  }

  const total = logs.reduce((s, l) => s + l.dmg, 0)
  const perMember = members.map((_, i) => {
    const dmg = logs
      .filter((l) => l.member === i)
      .reduce((s, l) => s + l.dmg, 0)
    return { member: i, dmg, dps: dmg / length, share: total ? dmg / total : 0 }
  })
  const energyRep: EnergyReport[] = members.map((m, i) => {
    const s = energy[i]
    const er = uiFor(i)?.get(input.total.enerRech_).value ?? 1
    s.series.push({
      t: Math.max(length, s.series[s.series.length - 1].t),
      e: s.e,
    })
    return {
      member: i,
      cost: m.cost,
      start: s.start,
      end: s.e,
      particleRaw: s.particleRaw,
      particleGain: s.particleGain,
      flat: s.flat,
      total: s.particleGain + s.flat,
      wasted: s.wasted,
      er,
      erNeeded:
        s.particleRaw > 0
          ? Math.max(1, (m.cost - s.flat) / s.particleRaw)
          : Number.POSITIVE_INFINITY,
      bursts: s.bursts,
      series: s.series,
      sources: s.sources,
    }
  })
  return {
    result: {
      length,
      total,
      dps: total / length,
      hits: logs,
      perMember,
      energy: energyRep,
      warnings,
      swaps,
      states: ev.size,
    },
    carry: {
      gainAfterBurst: energy.map((e) => e.gainAfter),
      bursted: energy.map((e) => e.didBurst),
    },
  }
}

/** Two passes: the first measures energy carried over between loops (steady state). */
export function simulateRotation(
  doc: RotationDoc,
  members: Member[],
  ev: TeamEvaluator
): RotationResult {
  const p1 = pass(doc, members, ev)
  return pass(doc, members, ev, p1.carry).result
}

export function membersOf(
  database: ArtCharDatabase,
  teamId: string,
  gender: GenderKey,
  doc: RotationDoc
): Member[] {
  const team = database.teams.get(teamId)
  if (!team) return []
  return team.loadoutData
    .map((ld) => {
      if (!ld) return undefined
      const tc = database.teamChars.get(ld.teamCharId)
      if (!tc) return undefined
      return {
        teamCharId: ld.teamCharId,
        key: tc.key,
        ele: getCharEle(tc.key) as Ele,
        cost: doc.energyCost[ld.teamCharId] ?? burstCost(tc.key, gender),
      }
    })
    .filter((m): m is Member => !!m)
}
