/**
 * What every step of the list really did in the sample run: its hits and what they count as, the
 * time it took, what it waited for. The marks printed before each step (config.ts) tell which
 * actions belong to it, the frame in which an attack was made tells which action it came from.
 */
import type { RotStep } from '../types'
import type { ActionSpan, DamageHit, NotReady, ParsedSample } from './sample'

/** what a hit counts as for damage bonuses; not always what the button is called */
export type HitKind =
  | 'normal'
  | 'charged'
  | 'plunge'
  | 'skill'
  | 'burst'
  | 'reaction'
  | 'other'

/** gcsim pkg/core/attacks/attack.go */
const TAG_KIND: Record<number, HitKind> = {
  1: 'normal',
  2: 'charged',
  3: 'plunge',
  4: 'skill',
  5: 'skill',
  6: 'burst',
  // moves that deal the damage of a Lunar or Stellar reaction
  32: 'reaction',
  33: 'reaction',
  34: 'reaction',
  36: 'reaction',
  37: 'reaction',
}
/** damage of the reaction itself (overload, bloom, ...): it belongs to no step */
const isReactionDamage = (tag: number) => (tag >= 17 && tag <= 31) || tag === 35

const kindOf = (h: DamageHit): HitKind => TAG_KIND[h.tag] ?? 'other'
/** what the hits of a button count as, unless the character's kit says otherwise */
const BUTTON_KIND: Record<string, HitKind> = {
  attack: 'normal',
  charge: 'charged',
  aim: 'charged',
  high_plunge: 'plunge',
  low_plunge: 'plunge',
}
export const buttonKind = (action: string): HitKind | undefined =>
  action === 'skill' || action === 'burst' ? action : BUTTON_KIND[action]
/** pressed on the field, unlike the hits of a summon */
const ATTACKS = Object.keys(BUTTON_KIND)
/** gcsim calls the plain attacks "Normal 0", "Charge", "Low Plunge", ... */
const NAME_KIND: [RegExp, HitKind][] = [
  [/plunge/i, 'plunge'],
  [/charge/i, 'charged'],
  [/^normal/i, 'normal'],
]
const kindByName = (abil: string) => {
  // "Gravity Interference (Lunar-Charged)" is no charged attack
  const plain = abil.replace(/\((Lunar|Stellar).*?\)/, '')
  return NAME_KIND.find(([name]) => name.test(plain))?.[1]
}
/**
 * the hit of Mavuika's dash, and Amber's bunny when an aimed shot blows it up (gcsim keeps the frame
 * in which it was thrown): name, button, frames from the button to the damage at least
 */
const NAMED_AFTER: [RegExp, string, number][] = [
  [/sprint/i, 'dash', 0],
  // an aimed shot takes longer than a second to load
  [/manual explosion/i, 'aim', 60],
]
/** the extra hit of a Fontaine character's attack or E: it counts as what it came with */
const ARKHE = /^(spiritbreath thorn|surging blade)/i
/** frames after an attack was left for another button in which it may still hit */
const LATE_HIT = 60
/** no E or Q hits this soon: Ifa's shots leave 3 frames after the press, Tighnari's arrows open */
const AT_ONCE = 4
/** buttons without a hit of their own */
const MOVES = ['jump', 'dash', 'walk']

export interface NoteHit {
  abil: string
  ele: string
  kind: HitKind
  /** of all loops together */
  count: number
  damage: number
}
export type WaitReason = 'energy' | 'cooldown' | 'stamina' | 'dash' | 'swap'
export interface StepNote {
  /** loops in which the run reached the step */
  loops: number
  /** how often the action was asked for and how often it was left out, in all loops */
  asked: number
  skipped: number
  /** strongest first */
  hits: NoteHit[]
  /** averages of one loop: damage, frames from its first action to its end, frames it waited */
  damage: number
  frames: number
  waited: number
  waitFor?: WaitReason
}

function findLast<T>(list: T[] | undefined, want: (x: T) => boolean) {
  for (let i = (list?.length ?? 0) - 1; i >= 0; i--)
    if (want((list as T[])[i])) return (list as T[])[i]
  return undefined
}

/** the action every hit came from (index in sample.actions), undefined for reactions */
export function hitActions(s: ParsedSample): (number | undefined)[] {
  const at = (i: number) => s.actions[i]
  // a wait is no action of its own: what happens in it still belongs to the action before
  const own: number[][] = s.team.map(() => [])
  const end: number[] = []
  let before: number | undefined
  s.actions.forEach((a, i) => {
    end[i] = a.end
    if (a.action === 'wait' && before !== undefined) end[before] = a.end
    else {
      own[a.member]?.push(i)
      before = i
    }
  })
  /** the member's latest action started at or before the frame */
  const latest = (
    member: number,
    frame: number,
    want: (a: ActionSpan) => boolean
  ) => findLast(own[member], (i) => at(i).start <= frame && want(at(i)))
  const during = (h: DamageHit) => {
    const i = latest(h.member, h.source, () => true)
    return i !== undefined && h.source < end[i] ? i : undefined
  }
  const key = (h: DamageHit) => `${h.member}|${h.abil}`
  // hits that also come while the character is away belong to a summon, not to a button
  const summons = new Set<string>()
  for (const h of s.hits) if (during(h) === undefined) summons.add(key(h))
  const isAttack = (h: DamageHit) =>
    ['normal', 'charged', 'plunge'].includes(kindOf(h))
  /** the attack before, if it was cancelled into this button and hit only then */
  const cancelled = (h: DamageHit, now: number) => {
    const { action, start } = at(now)
    const mine = own[h.member]
    const i = findLast(
      mine.slice(0, mine.indexOf(now)),
      (j) => !MOVES.includes(at(j).action)
    )
    if (i === undefined || h.source - end[i] > LATE_HIT) return undefined
    const before = at(i).action
    if (!ATTACKS.includes(before)) return undefined
    const kind = kindOf(h)
    if (MOVES.includes(action) && !summons.has(key(h)))
      return isAttack(h) || kind === 'reaction' ? i : undefined
    // an attack button can be that quick with its own shot, but not with a charged one
    if (
      isAttack(h) &&
      h.source > start &&
      h.source - start <= AT_ONCE &&
      (!ATTACKS.includes(action) ||
        (action === 'attack' &&
          kind === 'charged' &&
          BUTTON_KIND[before] === 'charged'))
    )
      return i
    const named = ARKHE.test(h.abil) ? kind : kindByName(h.abil)
    return named === BUTTON_KIND[before] &&
      named !== BUTTON_KIND[action] &&
      action !== kind
      ? i
      : undefined
  }
  const attacked = new Set<number>()
  for (const h of s.hits) {
    const now = isAttack(h) ? during(h) : undefined
    if (now !== undefined) attacked.add(cancelled(h, now) ?? now)
  }
  // E and Q damage: from the attack buttons of a stance (Raiden, Kinich), or left behind by the
  // E or Q? The latter also comes during attacks with hits of their own and during other buttons
  const stance = new Map<string, number>()
  for (const h of s.hits) {
    const i = during(h)
    if (i === undefined || at(i).action === kindOf(h)) continue
    const alone = ATTACKS.includes(at(i).action) && !attacked.has(i)
    stance.set(key(h), (stance.get(key(h)) ?? 0) + (alone ? 1 : -1))
  }
  return s.hits.map((h) => {
    if (isReactionDamage(h.tag) || !own[h.member]) return undefined
    const kind = kindOf(h)
    const from = NAMED_AFTER.find(([name]) => name.test(h.abil))
    if (from)
      return latest(h.member, h.frame - from[2], (a) => a.action === from[1])
    const now = during(h)
    const before = now === undefined ? undefined : cancelled(h, now)
    if (before !== undefined) return before
    if (isAttack(h))
      return (
        now ?? latest(h.member, h.source, (a) => ATTACKS.includes(a.action))
      )
    if (kind === 'skill' || kind === 'burst') {
      if (now !== undefined && at(now).action === kind) return now
      if (
        now !== undefined &&
        ATTACKS.includes(at(now).action) &&
        !summons.has(key(h)) &&
        (stance.get(key(h)) ?? 0) > 0
      )
        return now
      return latest(h.member, h.source, (a) => a.action === kind) ?? now
    }
    if (now !== undefined && !summons.has(key(h))) return now
    return latest(h.member, h.source, (a) =>
      ['skill', 'burst'].includes(a.action)
    )
  })
}

/** why gcsim could not perform an action in that frame */
function waitReason(s: ParsedSample, w: NotReady): WaitReason {
  if (w.msg.includes('execute swap')) return 'swap'
  if (/execute (charge|dash)/.test(w.msg)) return w.dashCd ? 'dash' : 'stamina'
  if (!w.msg.includes('execute burst')) return 'cooldown'
  const last = findLast(s.energy[w.member], (e) => e.frame <= w.frame)
  return last && last.energy < s.maxEnergy[w.member] - 1e-6
    ? 'energy'
    : 'cooldown'
}

/** the notes of doc.steps, by index */
export function stepNotes(
  s: ParsedSample,
  steps: RotStep[]
): (StepNote | undefined)[] {
  const notes: (StepNote | undefined)[] = steps.map(() => undefined)
  const markOf: number[] = []
  // frames of all loops together
  const waitedFor = steps.map(() => ({}) as Record<WaitReason, number>)
  s.steps.forEach((m, k) => {
    const next = s.steps[k + 1]
    const step = steps[m.index]
    if (!step) return
    notes[m.index] ??= {
      loops: 0,
      asked: 0,
      skipped: 0,
      hits: [],
      damage: 0,
      frames: 0,
      waited: 0,
    }
    const note = notes[m.index] as StepNote
    const until = next?.actions ?? s.actions.length
    const actions = s.actions.slice(m.actions, until)
    for (let i = m.actions; i < until; i++) markOf[i] = m.index
    const waits = s.notReady.slice(m.notReady, next?.notReady)
    note.loops++
    note.waited += waits.length
    for (const w of waits) {
      const why = waitReason(s, w)
      waitedFor[m.index][why] = (waitedFor[m.index][why] ?? 0) + 1
    }
    if (step.action === 'wait') return
    const done = actions.filter((a) => a.action === step.action).length
    const asked = step.cyclic === undefined ? Math.max(1, step.repeat) : 1
    // gcsim performs some charged attacks as `attack` (Iansan)
    const other = step.action === 'charge' && actions.length > 0
    note.asked += asked
    note.skipped += asked - Math.min(asked, done || (other ? asked : 0))
    if (!actions.length) return
    // an action ends when the next one begins, but the waiting for that is not this step's time;
    // steps that were left out have no action
    let after = k + 1
    while (s.steps[after + 1]?.actions === until) after++
    note.frames +=
      actions[actions.length - 1].end -
      actions[0].start -
      (next
        ? (s.steps[after + 1]?.notReady ?? s.notReady.length) - next.notReady
        : 0)
  })
  hitActions(s).forEach((a, i) => {
    const note = a === undefined ? undefined : notes[markOf[a]]
    const h = s.hits[i]
    // some only apply an element or a mark
    if (!note || !h.damage) return
    note.damage += h.damage
    const kind = kindOf(h)
    const same = note.hits.find((x) => x.abil === h.abil && x.kind === kind)
    if (same) {
      same.count++
      same.damage += h.damage
    } else
      note.hits.push({
        abil: h.abil,
        ele: h.ele,
        kind,
        count: 1,
        damage: h.damage,
      })
  })
  notes.forEach((n, i) => {
    if (!n) return
    // the longest: a swap is often followed by a burst without energy
    n.waitFor = (Object.entries(waitedFor[i]) as [WaitReason, number][]).sort(
      (a, b) => b[1] - a[1]
    )[0]?.[0]
    n.damage /= n.loops
    n.frames = Math.max(0, n.frames) / n.loops
    n.waited /= n.loops
    n.hits.sort((a, b) => b.damage - a.damage)
  })
  return notes
}
