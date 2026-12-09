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
import { type CondEntry, condId, type MemberGear } from './conditionals'
import { AUTO_RULES, type AutoRule, rulePaths } from './rules'
import type { AttackType, BuffWindow, RotationDoc, RotHit } from './types'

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

/** every damage node GO shows for a character (talents, constellations, weapon, sets, custom multi-targets) */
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
export type CondValues = Record<string, string | undefined>

/** Builds & caches GO's team calculation per (active character, reaction, conditional state). */
export class TeamEvaluator {
  private cache = new Map<string, TeamUI>()
  /** burst cost per teamCharId, used by the '@cost' conditional value */
  private costs: Record<string, number> = {}
  setCosts(costs: Record<string, number>) {
    const k = JSON.stringify(costs)
    if (k !== JSON.stringify(this.costs)) {
      this.costs = costs
      this.cache.clear()
    }
  }
  constructor(
    private database: ArtCharDatabase,
    private teamId: string,
    private gender: GenderKey
  ) {}

  get(
    activeKey: CharacterKey,
    hitterTcId = '',
    reaction: string | undefined = undefined,
    governed: string[] = [],
    cond: CondValues = {}
  ): TeamUI {
    const condKey = governed.map((g) => cond[g] ?? '').join(',')
    const k = `${activeKey}|${reaction ? hitterTcId : ''}|${reaction ?? ''}|${condKey}`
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
      (tcId, info) => {
        let conditional = info.conditional
        if (governed.length) {
          conditional = structuredClone(
            info.conditional ?? {}
          ) as typeof conditional
          const c = conditional as unknown as Record<
            string,
            Record<string, string>
          >
          for (const id of governed) {
            const [sheet, cnd] = id.split(':')
            const raw = cond[id]
            const v =
              raw === '@cost'
                ? String(this.costs[tcId] ?? '') || undefined
                : raw
            if (v !== undefined) {
              c[sheet] = { ...(c[sheet] ?? {}), [cnd]: v }
            } else if (c[sheet]) {
              const { [cnd]: _, ...rest } = c[sheet]
              c[sheet] = rest
            }
          }
        }
        return {
          ...info,
          conditional,
          hitMode: 'avgHit',
          reaction:
            reaction && tcId === hitterTcId ? (reaction as never) : undefined,
        }
      }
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

// ===================== Mechanics =====================

export interface MechanicInfo {
  id: string
  member: number
  /** i18n key in page_team_rotation:mech.* */
  key: string
}

/** automatic mechanics available for this team (all can be toggled off) */
export function listMechanics(
  members: Member[],
  gears: MemberGear[]
): MechanicInfo[] {
  const out: MechanicInfo[] = []
  members.forEach((m, i) => {
    if (m.key === 'RaidenShogun') {
      out.push({ id: 'raiden-eye', member: i, key: 'raiden-eye' })
      out.push({
        id: 'raiden-musou-energy',
        member: i,
        key: 'raiden-musou-energy',
      })
      out.push({
        id: 'raiden-energy-lock',
        member: i,
        key: 'raiden-energy-lock',
      })
      out.push({ id: 'raiden-resolve', member: i, key: 'raiden-resolve' })
    }
    if (m.key === 'Xingqiu')
      out.push({ id: 'xingqiu-rain', member: i, key: 'xingqiu-rain' })
    if (m.key === 'Yelan')
      out.push({ id: 'yelan-throw', member: i, key: 'yelan-throw' })
    if (m.key === 'Nahida')
      out.push({ id: 'nahida-karma', member: i, key: 'nahida-karma' })
    if (gears[i]?.weaponKey?.startsWith('Favonius'))
      out.push({ id: `favonius-${i}`, member: i, key: 'favonius' })
  })
  return out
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
  auto?: boolean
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
  locked: number
  er: number
  erNeeded: number
  bursts: { t: number; energy: number; ok: boolean }[]
  series: { t: number; e: number }[]
  sources: Record<string, number>
}

export interface Warning {
  t: number
  member?: number
  /** i18n key in page_team_rotation:warn.* */
  key: 'swapCd' | 'energy' | 'missing'
  values?: Record<string, string | number>
}

export interface WindowLog extends BuffWindow {
  auto: boolean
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
  windows: WindowLog[]
  states: number
}

interface SimHit extends RotHit {
  auto?: boolean
}

type QItem =
  | { kind: 'hit'; t: number; seq: number; hit: SimHit }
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
  /** Raiden resolve gained over one whole rotation (steady state) */
  resolve: number
}

const RESOLVE_GAIN = [
  0.15, 0.16, 0.16, 0.17, 0.17, 0.18, 0.18, 0.19, 0.19, 0.2, 0.2, 0.2, 0.2, 0.2,
  0.2,
]
const RESOLVE_ID = 'RaidenShogun:burstResolve'

export interface SimContext {
  doc: RotationDoc
  members: Member[]
  gears: MemberGear[]
  conds: CondEntry[]
  ev: TeamEvaluator
}

interface ActiveRule {
  rule: AutoRule
  owner: number
  /** state keys of the conditional (per path id) */
  states: Record<string, string[]>
}

const isMusouHit = (h: RotHit) =>
  h.path[0] === 'burst' && /^(hit\d+|charged\d)$/.test(h.path[1] ?? '')

/** auto rules that apply to this team (a rule applies when one member owns its conditional) */
export function activeRulesFor(
  doc: RotationDoc,
  conds: CondEntry[],
  includeDisabled = false
): ActiveRule[] {
  const condById = new Map<string, CondEntry[]>()
  for (const c of conds) condById.set(c.id, [...(condById.get(c.id) ?? []), c])
  const out: ActiveRule[] = []
  for (const rule of AUTO_RULES) {
    if (!includeDisabled && doc.disabledRules.includes(rule.id)) continue
    const owners = new Map<number, Record<string, string[]>>()
    for (const p of rulePaths(rule)) {
      for (const c of condById.get(condId(p)) ?? []) {
        const st = owners.get(c.owner) ?? {}
        st[c.id] = c.states.map((s) => s.key)
        owners.set(c.owner, st)
      }
    }
    for (const [owner, states] of owners) out.push({ rule, owner, states })
  }
  return out
}

function pass(
  ctx: SimContext,
  carry?: Carry
): { result: RotationResult; carry: Carry } {
  const { doc, members, gears, conds, ev } = ctx
  const disabledMech = new Set(doc.disabledMechanics)
  const available = listMechanics(members, gears)
  const mechOn = (id: string, member: number) =>
    available.some((m) => m.id === id && m.member === member) &&
    !disabledMech.has(id)

  // ---- rules & governed conditionals ----
  const activeRules = activeRulesFor(doc, conds)
  const governedSet = new Set<string>()
  for (const w of doc.windows) governedSet.add(condId(w.path))
  for (const ar of activeRules)
    for (const id of Object.keys(ar.states)) governedSet.add(id)
  const raidenI = members.findIndex((x) => x.key === 'RaidenShogun')
  const resolveOn =
    raidenI >= 0 &&
    mechOn('raiden-resolve', raidenI) &&
    conds.some((c) => c.id === RESOLVE_ID)
  if (resolveOn) governedSet.add(RESOLVE_ID)
  const resolveStates =
    conds.find((c) => c.id === RESOLVE_ID)?.states.map((x) => x.key) ?? []
  let resolveGained = 0
  const governed = [...governedSet].sort()

  const windows: WindowLog[] = doc.windows.map((w) => ({ ...w, auto: false }))
  const condAt = (t: number): CondValues => {
    const out: CondValues = {}
    for (const id of governed) {
      let best: WindowLog | undefined
      for (const w of windows)
        if (
          condId(w.path) === id &&
          w.start <= t + 1e-9 &&
          t < w.end - 1e-9 &&
          (!best || w.start >= best.start)
        )
          best = w
      out[id] = best?.value
    }
    return out
  }

  // ---- queue ----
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
        source: 'enemies',
      })
  }
  const spawn = (t: number, h: Omit<SimHit, 'id' | 't'>) =>
    queue.push({
      kind: 'hit',
      t,
      seq: seq++,
      hit: { ...h, id: `auto${seq}`, t, auto: true },
    })

  const firstOnField = hitsSorted.find((h) => h.onField)
  let active = firstOnField ? idxOf.get(firstOnField.teamCharId)! : 0
  let lastSwap = Number.NEGATIVE_INFINITY
  let aura: Aura | null = null
  const icd = new Map<string, { start: number; count: number }>()
  const cds = new Map<string, number>()
  const cdReady = (k: string, t: number) =>
    (cds.get(k) ?? Number.NEGATIVE_INFINITY) <= t + 1e-9
  const logs: HitLog[] = []
  const warnings: Warning[] = []
  const swaps: { t: number; to: number }[] = []
  const n = members.length
  const offMult = OFF_FIELD_MULT[n] ?? 0.6
  const idxByKey = (k: string) => members.findIndex((x) => x.key === k)
  const raidenIdx = idxByKey('RaidenShogun')
  const xqIdx = idxByKey('Xingqiu')
  const yeIdx = idxByKey('Yelan')
  const naIdx = idxByKey('Nahida')

  // mechanic state
  const st = {
    eyeUntil: -1,
    raidenBurstUntil: -1,
    musouCount: 0,
    rainUntil: -1,
    rainWave: 0,
    yelanUntil: -1,
    karmaUntil: -1,
    favQ: members.map(() => 1),
  }

  const energy = members.map((m, i) => {
    const start = carry?.bursted[i]
      ? Math.min(m.cost, carry.gainAfterBurst[i])
      : 0
    return {
      e: start,
      start,
      particleRaw: 0,
      particleGain: 0,
      flat: 0,
      wasted: 0,
      locked: 0,
      gainAfter: 0,
      didBurst: false,
      bursts: [] as { t: number; energy: number; ok: boolean }[],
      series: [{ t: 0, e: start }],
      sources: {} as Record<string, number>,
    }
  })

  const uiFor = (i: number, t: number, tcId = '', reaction?: string) =>
    ev.get(members[active].key, tcId, reaction, governed, condAt(t))[
      members[i].key
    ]?.target

  const locked = (i: number, t: number) =>
    i === raidenIdx &&
    mechOn('raiden-energy-lock', i) &&
    t < st.raidenBurstUntil

  const give = (i: number, amount: number, source: string, t: number) => {
    const s = energy[i]
    if (locked(i, t)) {
      s.locked += amount
      return false
    }
    const before = s.e
    s.e = Math.max(0, Math.min(members[i].cost, s.e + amount))
    if (amount > 0 && s.e - before < amount) s.wasted += amount - (s.e - before)
    s.sources[source] = (s.sources[source] ?? 0) + amount
    if (s.didBurst) s.gainAfter += amount
    s.series.push({ t, e: s.e })
    return true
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

  // ---- rules ----
  const fire = (
    owner: number,
    t: number,
    match: (r: AutoRule) => boolean,
    ele?: string
  ) => {
    for (const ar of activeRules) {
      if (ar.owner !== owner || !match(ar.rule)) continue
      const rule = ar.rule
      const start = t + (rule.delay ?? 0)
      const end = start + rule.duration
      const ids = Object.keys(ar.states)
      if (rule.value === 'ele') {
        if (!ele) continue
        const id = ids.find((x) => x.endsWith(`${rule.cond}${ele}`))
        if (!id) continue
        const [s, c] = id.split(':')
        windows.push({
          id: `w${seq++}`,
          path: [s, c],
          value: ar.states[id][0] ?? ele,
          start,
          end,
          auto: true,
        })
        continue
      }
      for (const id of ids) {
        const keys = ar.states[id]
        if (!keys.length) continue
        const [s, c] = id.split(':')
        let value = keys[0]
        if (rule.value === 'stack') {
          const cur = windows
            .filter(
              (w) =>
                w.auto &&
                condId(w.path) === id &&
                w.start <= start &&
                start < w.end
            )
            .pop()
          const idx = cur ? keys.indexOf(cur.value) : -1
          value = keys[Math.min(keys.length - 1, idx + 1)]
          if (cur) cur.end = start
        } else if (rule.value === '@targetCost') value = '@cost'
        else if (
          rule.value &&
          rule.value !== 'first' &&
          keys.includes(rule.value)
        )
          value = rule.value
        windows.push({
          id: `w${seq++}`,
          path: [s, c],
          value,
          start,
          end,
          auto: true,
        })
      }
    }
  }

  const spawnFor = (
    idx: number,
    t: number,
    path: [string, string],
    label: string,
    icdTag: string,
    particles = 0
  ) =>
    spawn(t, {
      teamCharId: members[idx].teamCharId,
      path,
      label,
      reaction: 'auto',
      onField: false,
      gauge: 1,
      icd: icdTag,
      particles,
      attackType: path[0] as AttackType,
    })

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
      if (resolveOn && cdReady('resolveA1', t)) {
        cds.set('resolveA1', t + 3)
        resolveGained += 2
      }
      for (let i = 0; i < n; i++) {
        const base =
          particleValue(it.ele, members[i].ele) *
          it.count *
          (i === active ? 1 : offMult)
        const er = uiFor(i, t)?.get(input.total.enerRech_).value ?? 1
        if (
          give(
            i,
            base * er,
            it.ele === 'clear' ? `clear (${it.source})` : `${it.ele} particles`,
            t
          )
        ) {
          energy[i].particleRaw += base
          energy[i].particleGain += base * er
        }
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
          key: 'swapCd',
          values: { dt: (t - lastSwap).toFixed(2) },
        })
      active = mi
      lastSwap = t
      swaps.push({ t, to: mi })
    }

    // ---- casts ----
    if (h.burstCast) {
      const s = energy[mi]
      const ok = s.e >= m.cost - 0.05
      s.bursts.push({ t, energy: s.e, ok })
      if (!ok)
        warnings.push({
          t,
          member: mi,
          key: 'energy',
          values: { e: s.e.toFixed(1), cost: m.cost },
        })
      s.e = 0
      s.didBurst = true
      s.gainAfter = 0
      s.series.push({ t, e: 0 })
      fire(mi, t, (r) => r.trigger.on === 'burst')
      if (resolveOn && mi !== raidenIdx) {
        const bi = uiFor(raidenIdx, t)?.get(input.total.burstIndex).value ?? 8
        resolveGained +=
          m.cost *
          RESOLVE_GAIN[Math.max(0, Math.min(RESOLVE_GAIN.length - 1, bi))]
      }
      if (mi === raidenIdx) {
        st.raidenBurstUntil = t + 9
        st.musouCount = 0
        if (resolveOn) {
          // steady state: stacks gathered over a whole loop (previous pass), else so far
          const stacks = Math.min(60, carry ? carry.resolve : resolveGained)
          const best = resolveStates
            .filter((k) => +k <= stacks + 1e-9)
            .sort((a, b) => +a - +b)
            .pop()
          if (best)
            windows.push({
              id: `w${seq++}`,
              path: ['RaidenShogun', 'burstResolve'],
              value: best,
              start: t,
              end: t + 9,
              auto: true,
            })
        }
      }
      if (mi === xqIdx) {
        st.rainUntil = t + 16
        st.rainWave = 0
      }
      if (mi === yeIdx) st.yelanUntil = t + 16
    }
    if (h.skillCast) {
      fire(mi, t, (r) => r.trigger.on === 'skill')
      if (mi === raidenIdx) st.eyeUntil = t + 25
      if (mi === naIdx) st.karmaUntil = t + 25
    }

    // ---- damage ----
    let dealt = 0
    if (h.path.length === 2) {
      const [section, key] = h.path
      const baseUi = uiFor(mi, t)
      const baseNode = baseUi?.getDisplay()[section]?.[key] as
        | CalcResult
        | undefined
      if (!baseNode) {
        warnings.push({
          t,
          member: mi,
          key: 'missing',
          values: { label: h.label },
        })
      } else {
        const ele = ((baseNode.info?.variant as Ele) ?? m.ele) as Ele
        const applied = ele !== 'physical' && icdApplies(mi, h.icd, t)
        let amp: string | undefined
        let trans: { key: string; name: string } | undefined
        let reactionName: string | undefined
        let absorbed: string | undefined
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
          else if (rx === 'swirl' && r.absorbed) {
            trans = { key: `${r.absorbed}Swirl`, name: `${r.absorbed} swirl` }
            absorbed = r.absorbed
          }
          reactionName = amp ?? trans?.name ?? rx
        }
        const ui = amp ? uiFor(mi, t, h.teamCharId, amp) : baseUi
        const node = (amp ? ui?.getDisplay()[section]?.[key] : baseNode) as
          | CalcResult
          | undefined
        dealt = node?.value ?? 0
        logs.push({
          id: h.id,
          t,
          member: mi,
          label: h.label,
          ele,
          applied,
          reaction: reactionName,
          dmg: dealt,
          auto: h.auto,
          active,
        })
        if (trans) {
          const tn = baseUi?.getDisplay().reaction?.[trans.key] as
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
        // reaction / hit triggered rules
        if (reactionName)
          fire(
            mi,
            t,
            (r) =>
              r.trigger.on === 'reaction' && r.trigger.reaction === reactionName
          )
        if (absorbed) fire(mi, t, (r) => r.trigger.on === 'swirl', absorbed)
        const atk: AttackType = h.attackType ?? (section as AttackType)
        fire(
          mi,
          t,
          (r) =>
            r.trigger.on === 'hit' &&
            (!r.trigger.attack || r.trigger.attack === atk) &&
            (!r.trigger.ele || r.trigger.ele === ele)
        )

        // ---- mechanics triggered by hits ----
        const isActiveAttack = h.onField && mi === active && !h.auto
        const isNormal = atk === 'normal'
        if (
          raidenIdx >= 0 &&
          mechOn('raiden-eye', raidenIdx) &&
          t < st.eyeUntil &&
          isActiveAttack &&
          cdReady('eye', t)
        ) {
          cds.set('eye', t + 0.9)
          spawnFor(
            raidenIdx,
            t + 0.05,
            ['skill', 'coorDmg'],
            'Eye · Coordinated ATK',
            'eye',
            0.5
          )
        }
        if (
          mi === raidenIdx &&
          isMusouHit(h) &&
          mechOn('raiden-musou-energy', mi) &&
          t < st.raidenBurstUntil &&
          st.musouCount < 5 &&
          cdReady('musou', t)
        ) {
          cds.set('musou', t + 1)
          st.musouCount++
          const val =
            (
              uiFor(mi, t)?.getDisplay().burst?.energyGen as
                | CalcResult
                | undefined
            )?.value ?? 0
          if (val > 0)
            for (let i = 0; i < n; i++)
              if (give(i, val, 'Musou Isshin', t)) energy[i].flat += val
        }
        if (
          xqIdx >= 0 &&
          mechOn('xingqiu-rain', xqIdx) &&
          t < st.rainUntil &&
          isActiveAttack &&
          isNormal &&
          cdReady('rain', t)
        ) {
          cds.set('rain', t + 1)
          const swords = st.rainWave++ % 2 === 0 ? 2 : 3
          for (let k = 0; k < swords; k++)
            spawnFor(
              xqIdx,
              t + 0.2 + k * 0.1,
              ['burst', 'dmg'],
              'Rain Sword',
              'rainsword'
            )
        }
        if (
          yeIdx >= 0 &&
          mechOn('yelan-throw', yeIdx) &&
          t < st.yelanUntil &&
          isActiveAttack &&
          isNormal &&
          cdReady('yelan', t)
        ) {
          cds.set('yelan', t + 1)
          for (let k = 0; k < 3; k++)
            spawnFor(
              yeIdx,
              t + 0.2 + k * 0.1,
              ['burst', 'throwDmg'],
              'Exquisite Throw',
              'yelanq'
            )
        }
        if (
          naIdx >= 0 &&
          mechOn('nahida-karma', naIdx) &&
          t < st.karmaUntil &&
          h.label !== 'Tri-Karma Purification' &&
          dealt > 0 &&
          cdReady('karma', t)
        ) {
          cds.set('karma', t + 2.5)
          spawnFor(
            naIdx,
            t + 0.1,
            ['skill', 'karmaDmg'],
            'Tri-Karma Purification',
            'karma'
          )
        }
        // Favonius: crit → 3 clear particles (median-time approximation)
        if (
          dealt > 0 &&
          mechOn(`favonius-${mi}`, mi) &&
          cdReady(`fav${mi}`, t)
        ) {
          const g = gears[mi]
          const chance = Math.min(1, 0.6 + 0.1 * (g.refinement - 1))
          const q = st.favQ[mi] * (1 - g.critRate * chance)
          if (q <= 0.5) {
            st.favQ[mi] = 1
            cds.set(`fav${mi}`, t + 12 - 1.5 * (g.refinement - 1))
            queue.push({
              kind: 'particle',
              t: t + doc.particleDelay,
              seq: seq++,
              count: 3,
              ele: 'clear',
              source: 'Favonius',
            })
          } else st.favQ[mi] = q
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
      for (let i = 0; i < n; i++)
        if (give(i, h.flatEnergy, h.label, t)) energy[i].flat += h.flatEnergy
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
    const er = uiFor(i, length)?.get(input.total.enerRech_).value ?? 1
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
      locked: s.locked,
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
      hits: logs.sort((a, b) => a.t - b.t),
      perMember,
      energy: energyRep,
      warnings,
      swaps,
      windows,
      states: ev.size,
    },
    carry: {
      gainAfterBurst: energy.map((e) => e.gainAfter),
      bursted: energy.map((e) => e.didBurst),
      resolve: resolveGained,
    },
  }
}

/** Two passes: the first measures energy carried over between loops (steady state). */
export function simulateRotation(ctx: SimContext): RotationResult {
  ctx.ev.setCosts(
    Object.fromEntries(ctx.members.map((m) => [m.teamCharId, m.cost]))
  )
  const p1 = pass(ctx)
  return pass(ctx, p1.carry).result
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
