/**
 * Beginner-friendly action buttons built from gcsim's own action params.
 *
 * Nothing here is game data: every label, option and default comes from the
 * param descriptions in gcsim's config.yml files (see gcsimCatalog.json).
 * Params are classified as:
 *  - variant : "0 for X (default), 1 for Y …"  -> one button per option
 *  - count   : "Number of …" / hits / ticks      -> a number field on the step
 *  - seconds : "value between 1 and N for Hold"  -> seconds field (sent as frames)
 *  - advanced: projectile travel, delays, collision… -> hidden, gcsim default
 * Special composite: characters whose charged attack is a spin (Mavuika's
 * Flamestrider, Noelle) get "cyclic hits + final hit" (gcsim: every `charge`
 * is one cyclic hit, `charge[final=1]` performs the finisher).
 */
import type { Ending, GcAction, RotStep } from '../types'
import chargeRules from './chargeRules.json'
import type { GcCharInfo } from './config'
import {
  BUTTON_PARAMS,
  HOLD_LENGTH_MATTERS,
  isPlunge,
  NOT_IN_ENGINE,
  OWN_PLUNGE,
  REAL_DEFAULT,
  SURF,
} from './kit'

export type ParamKind = 'variant' | 'count' | 'seconds' | 'advanced'

export interface ParamInfo {
  key: string
  kind: ParamKind
  desc: string
  /** for count/seconds: gcsim's min/max/default when the description states them */
  min?: number
  max?: number
  def?: number
}

export interface ActionButton {
  id: string
  action: GcAction
  /** short option label taken from gcsim's description (e.g. "Hold", "Frostflake Arrow") */
  option?: string
  params: Record<string, number>
  /** composite: N cyclic charged hits + final hit */
  cyclic?: boolean
  /** a normal attack is added before it (gcsim requires it for this character) */
  n1?: boolean
  /** Mualani's ride that builds the momentum of her next bite */
  surf?: boolean
}

const ADVANCED =
  /travel|delay|collision|buffered|glide_cancel|direction|release|nobehind|charge_cancel|early_cancel|hitweakpoint|construct_limit|max_amulets|pickup|marked|^enter$|man_chai|bomb|kindling|wreath|prestack|ushihit|no_limit|noscreen|no_meteorite|skip_ticks|hold_c4|^f$|^final$|^frames$/i

const num = (s: string | undefined) => (s === undefined ? undefined : Number(s))

/** "0 for Tap (default), 1 for Hold Lv. 1" -> [{v:0,label:"Tap",def:true},{v:1,label:"Hold Lv. 1"}] */
export function parseOptions(
  desc: string
): { v: number; label: string; def: boolean }[] {
  const out: { v: number; label: string; def: boolean }[] = []
  const re =
    /(\d+)(?:\/\d+)*\s+(?:for|to use)\s+((?:[^,;.]|\.(?=\s*\d))+?)(\s*\(default\))?(?=[,;]|\.(?:\s+[A-Z]|\s*$)|$)/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(desc))) {
    const label = m[2].replace(/\s+/g, ' ').trim()
    if (!label || /^value/i.test(label)) continue
    out.push({ v: Number(m[1]), label, def: !!m[3] })
  }
  const seen = new Set<number>()
  return out.filter((o) => (seen.has(o.v) ? false : (seen.add(o.v), true)))
}

/** gcsim's default for a variant param: the option marked "(default)", else 0 */
export const defaultOption = (desc: string) =>
  parseOptions(desc).find((o) => o.def)?.v ??
  Number(/default(?: is)?\s*(\d+)/i.exec(desc)?.[1] ?? 0)

export function classify(key: string, desc: string): ParamInfo {
  const d = desc ?? ''
  const range = /between\s+(\d+)\s+and\s+(\d+)/i.exec(d)
  const minMax = /min(?:imum)?\.?\s*(\d+).*?max(?:imum)?\.?\s*(\d+)/i.exec(d)
  const maxOnly = /max(?:imum)?\.?\s*(\d+)/i.exec(d)
  const def = /default(?: is)?\s*(\d+)/i.exec(d)
  // a hold measured in frames ("value between 1 and 809 for Hold. The number determines the E duration")
  // a hold measured in frames ("Frames to hold bunny for")
  if (/^frames to /i.test(d)) return { key, kind: 'seconds', desc: d, min: 0 }
  if (ADVANCED.test(key)) return { key, kind: 'advanced', desc: d }
  // on/off switches described as "Default 0 (false), non-zero value for true" or "non-zero value for X"
  if (/non-zero|\(false\)|^if 1,/i.test(d))
    return { key, kind: 'variant', desc: d }
  if (range && /for hold|hold/i.test(d) && /value between/i.test(d))
    return {
      key,
      kind: 'seconds',
      desc: d,
      min: num(range[1]),
      max: num(range[2]),
    }
  if (ADVANCED.test(key)) return { key, kind: 'advanced', desc: d }
  if (parseOptions(d).length >= 2) return { key, kind: 'variant', desc: d }
  if (
    /^number of|hits|ticks|bullets|beams|jade|screen|bounce|mine|counter|stacks|seconds to extend/i.test(
      d
    ) ||
    /hits|ticks|bullets|beams|jade|screen|bounce|mine|counter|extend|recast/i.test(
      key
    )
  ) {
    if (/^recast$/.test(key)) return { key, kind: 'variant', desc: d }
    return {
      key,
      kind: 'count',
      desc: d,
      min: num(minMax?.[1]) ?? num(range?.[1]),
      max: num(minMax?.[2]) ?? num(range?.[2]) ?? num(maxOnly?.[1]),
      def: num(def?.[1]),
    }
  }
  if (/^recast$|^hold$|^short_hold$|^short$/.test(key))
    return { key, kind: 'variant', desc: d }
  return { key, kind: 'advanced', desc: d }
}

export function paramsOf(
  info: GcCharInfo | undefined,
  action: GcAction
): ParamInfo[] {
  if (!info) return []
  if (action === 'wait') return []
  return (info.params[action] ?? []).map((k) =>
    classify(k, info.abilities[action]?.params[k] ?? '')
  )
}

/**
 * gcsim refuses a charged attack unless a normal attack came right before it
 * for these characters (sword/polearm rule in gcsim's character template plus
 * character-specific checks). Measured in gcsim: the value is the number of
 * normal attacks after which the combo resets and a charge is refused again.
 */
const CHARGE_RULES = (
  chargeRules as { needsAttack: Record<string, number | null> }
).needsAttack
// measured on lumine*; aether* is the same character in gcsim
const ruleKey = (gc: string) => gc.replace(/^aether/, 'lumine')
export const needsAttackBeforeCharge = (gc: string) =>
  ruleKey(gc) in CHARGE_RULES
/** may `charge` follow `attack:n` directly? */
export const chargeAllowedAfter = (gc: string, n: number) => {
  if (!needsAttackBeforeCharge(gc)) return true
  const reset = CHARGE_RULES[ruleKey(gc)]
  return n > 0 && (reset === null || n % reset !== 0)
}

/** label of an on/off switch, from gcsim's wording */
function switchLabel(p: ParamInfo): string {
  const nz = /non-zero value for ([^,.;]+)/i.exec(p.desc)?.[1]
  if (nz && !/^true$/i.test(nz.trim())) return nz.trim()
  const first = p.desc
    .split(/\.\s+(?=[A-Z])/)[0]
    .replace(/^if 1,\s*/i, '')
    .replace(/\s*default.*$/i, '')
    .trim()
  return first.length > 0 && first.length <= 60
    ? first
    : p.key.replace(/_/g, ' ')
}

/**
 * switches hidden as "advanced" that are real play choices; labels follow
 * gcsim's descriptions (Arlecchino early_cancel, Mavuika dash charge_cancel = cdc)
 */
const EXTRA_SWITCHES: Record<string, Record<string, string>> = {
  'arlecchino:charge': { early_cancel: 'Early cancel' },
  'mavuika:dash': { charge_cancel: 'Early cancel (CDC)' },
}

/** characters whose charged attack is a spin of cyclic hits ended by a finisher (from gcsim's charge.go) */
const CYCLIC_CHARGE = new Set(['mavuika', 'noelle'])
/**
 * most cyclic hits before gcsim ends the spin by itself (measured in gcsim):
 * Mavuika: charge capped at 375f (bikeChargeAttackMaximumDuration), one hit
 * every 42f -> 9; Noelle: 5s charge limit, one hit every 29f -> 9.
 * More would make gcsim insert the finisher early and start a new charge.
 */
export const CYCLIC_MAX: Record<string, number> = { mavuika: 9, noelle: 9 }
/**
 * At least 1 cyclic hit: a new Flamestrider charge always spins for
 * bikeChargeAttackMinimumDuration (50f) before the final can happen, and that
 * spin hits the enemy (gcsim BikeChargeAttackFinal). Measured: `charge[final=1]`
 * alone gives the same 1 cyclic + final as `charge; charge[final=1]`, 31f later.
 */
export const CYCLIC_MIN: Record<string, number> = { mavuika: 1, noelle: 1 }

/**
 * Ways an action may end, from gcsim's own code/param descriptions:
 * - Mavuika charge (charge.go: bikeChargeFrames): Dash/Jump/Skill/Burst/Swap
 *   cancel the final hit; any other next action plays it
 * - Noelle charge (charge.go: chargeFrames): Dash/Jump/Swap cancel the finisher;
 *   Skill/Burst do not
 * - Neuvillette charge with fewer ticks than the maximum: "the next action must
 *   be Burst, Skill, Dash, or Jump"
 * - Sigewinne burst with fewer ticks: "the next action must be Dash, or Jump"
 * - Arlecchino charge early_cancel: "The next action must be Dash or Jump"
 */
export function endingsFor(
  gc: string,
  s: Pick<RotStep, 'action' | 'params' | 'cyclic'>
): { options: Ending[]; def: Ending } | undefined {
  if (s.cyclic !== undefined) {
    if (gc === 'mavuika')
      return { options: ['final', 'dash', 'jump', 'none'], def: 'final' }
    if (gc === 'noelle')
      return { options: ['final', 'dash', 'jump', 'none'], def: 'final' }
  }
  if (
    gc === 'neuvillette' &&
    s.action === 'charge' &&
    s.params['ticks'] !== undefined &&
    !s.params['short']
  )
    return { options: ['dash', 'jump', 'none'], def: 'dash' }
  if (
    gc === 'sigewinne' &&
    s.action === 'burst' &&
    s.params['ticks'] !== undefined
  )
    return { options: ['dash', 'jump'], def: 'dash' }
  if (gc === 'arlecchino' && s.action === 'charge' && s.params['early_cancel'])
    return { options: ['dash', 'jump'], def: 'dash' }
  return undefined
}

/**
 * May this step be skipped when it isn't ready? E and Q only: they are the
 * actions with a cooldown or energy. Not for "Recast E" (Fischl, Mavuika):
 * gcsim's `.char.skill.ready` has no params, so it answers for the normal E.
 */
export const canSkipIfNotReady = (s: Pick<RotStep, 'action' | 'params'>) =>
  (s.action === 'skill' || s.action === 'burst') && !s.params['recast']

export function buttonsFor(
  gc: string,
  info: GcCharInfo | undefined,
  actions: GcAction[]
): ActionButton[] {
  const out: ActionButton[] = []
  for (const a of actions) {
    if (NOT_IN_ENGINE.has(`${gc}:${a}`)) continue
    const ps = paramsOf(info, a)
    // what the plain button passes on top of gcsim's defaults
    const params = {
      ...BUTTON_PARAMS[`${gc}:${a}`],
      ...(isPlunge(a) && OWN_PLUNGE[gc]?.actions.includes(a)
        ? OWN_PLUNGE[gc].params
        : {}),
    }
    if (a === 'walk' && SURF[gc])
      out.push({
        id: 'walk:surf',
        action: a,
        params: { f: SURF[gc] },
        surf: true,
      })
    if (a === 'charge' && CYCLIC_CHARGE.has(gc)) {
      out.push({ id: `${a}:cyclic`, action: a, params: {}, cyclic: true })
      continue
    }
    for (const [key, extra] of Object.entries(
      EXTRA_SWITCHES[`${gc}:${a}`] ?? {}
    ))
      out.push({
        id: `${a}:${key}=1`,
        action: a,
        option: extra,
        params: { [key]: 1 },
      })
    const variants = ps.filter((p) => p.kind === 'variant')
    const seconds = ps.find((p) => p.kind === 'seconds')
    // plain button = gcsim's default; its label is the default option when one param has options
    const main = variants.find((v) => parseOptions(v.desc).length >= 2)
    const realDefault = (v: ParamInfo) =>
      REAL_DEFAULT[`${gc}:${a}:${v.key}`] ?? defaultOption(v.desc)
    const mainDefault = main
      ? parseOptions(main.desc).find((o) => o.v === realDefault(main))
      : undefined
    const tapLabel = seconds
      ? parseOptions(seconds.desc).find((o) => o.v === 0)?.label
      : undefined
    out.push({
      id: a,
      action: a,
      option: mainDefault?.label ?? tapLabel,
      params,
    })
    for (const v of variants) {
      const opts = parseOptions(v.desc)
      const dv = realDefault(v)
      for (const o of opts) {
        if (o.v === dv) continue
        const label = /^true$/i.test(o.label) ? switchLabel(v) : o.label
        out.push({
          id: `${a}:${v.key}=${o.v}`,
          action: a,
          option: label,
          params: { [v.key]: o.v },
        })
      }
      // binary switches gcsim describes without "N for X" wording (e.g. short_hold "1 for Short Hold" is parsed; this covers the rest)
      if (opts.length === 0 || (opts.length === 1 && opts[0].v === dv))
        out.push({
          id: `${a}:${v.key}=1`,
          action: a,
          option: switchLabel(v),
          params: { [v.key]: 1 },
        })
    }
    if (seconds)
      out.push({
        id: `${a}:${seconds.key}:hold`,
        action: a,
        option: 'Hold',
        params: {
          [seconds.key]: HOLD_LENGTH_MATTERS.has(gc)
            ? Math.min(seconds.max ?? 60, 60)
            : 1,
        },
      })
  }
  if (needsAttackBeforeCharge(gc))
    for (const b of out) if (b.action === 'charge' && !b.cyclic) b.n1 = true
  return out
}
