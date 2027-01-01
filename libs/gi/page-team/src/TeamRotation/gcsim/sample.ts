/**
 * Reads a gcsim sample (one fully-logged iteration) into the pieces the
 * rotation tab displays. Field names follow gcsim's logger
 * (pkg/core/glog, pkg/enemy/attack.go, pkg/core/player/character/energy.go,
 * pkg/modifier/modifier.go, pkg/core/status/status.go).
 */

/** printed by the script at the start of every loop, used to measure rotation length */
export const LOOP_MARK = '@rotation_start'
/** printed before every step of the sample run: `@step <loop>.<index in doc.steps>` */
export const STEP_MARK = '@step '

export interface LogLine {
  event: string
  frame: number
  char_index: number
  msg: string
  logs?: Record<string, unknown>
  ended?: number
}

export interface SampleJSON {
  initial_character?: string
  character_details?: { name: string; element: string }[]
  logs?: LogLine[] | string
  seed?: string
}

export interface ActionSpan {
  member: number
  action: string
  label: string
  start: number
  /** next action (or end of sim) */
  end: number
}
export interface DamageHit {
  member: number
  frame: number
  abil: string
  ele: string
  damage: number
  crit: boolean
  amp: string
  cata: string
  target: string
  /** gcsim's attack tag: what the hit counts as (stepNotes.ts) */
  tag: number
  /** frame in which the attack was made; projectiles and summons hit later */
  source: number
}
/** printed by the script right before a step of the list (config.ts) */
export interface StepMark {
  loop: number
  /** index in doc.steps */
  index: number
  /** number of actions, and of frames spent waiting, before it */
  actions: number
  notReady: number
}
export interface StatusSpan {
  /** -1 for team/global statuses */
  member: number
  key: string
  start: number
  end: number
  refreshed: number
}
export interface EnergyPoint {
  frame: number
  energy: number
}
export interface BurstCast {
  member: number
  frame: number
  energy: number
  max: number
}
/** an element application on the enemy (gcsim enemy/attack.go "application" log) */
export interface Application {
  member: number
  frame: number
  abil: string
  ele: string
  /** gcsim durability units: 25 = 1U */
  dur: number
  target: string
  /** aura modifiers (element -> durability) before and after the hit */
  before: Record<string, number>
  after: Record<string, number>
}
export interface NotReady {
  member: number
  frame: number
  msg: string
  /** a dash that waits for its cooldown (two dashes in a row), not for stamina */
  dashCd?: boolean
}

export interface ParsedSample {
  team: string[]
  endFrame: number
  actions: ActionSpan[]
  swaps: { frame: number; to: number }[]
  hits: DamageHit[]
  statuses: StatusSpan[]
  energy: EnergyPoint[][]
  energySources: Record<string, number>[]
  maxEnergy: number[]
  bursts: BurstCast[]
  notReady: NotReady[]
  applications: Application[]
  loops: number[]
  steps: StepMark[]
}

/** parses gcsim ActiveAuraString() entries like "pyro: 20.000" */
function auras(v: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (!Array.isArray(v)) return out
  for (const e of v) {
    const m = /^\s*([^:]+):\s*([-\d.]+)/.exec(String(e))
    if (m) out[m[1].trim()] = Number(m[2])
  }
  return out
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v) || 0)
const str = (v: unknown) => (v === undefined || v === null ? '' : String(v))

export function parseSample(raw: string): ParsedSample {
  const s = JSON.parse(raw) as SampleJSON
  const logs: LogLine[] =
    typeof s.logs === 'string' ? JSON.parse(s.logs) : (s.logs ?? [])
  const team = (s.character_details ?? []).map((c) => c.name)
  const n = team.length
  const endFrame = logs.reduce((m, l) => Math.max(m, l.frame), 0)

  const actions: ActionSpan[] = []
  const swaps: { frame: number; to: number }[] = []
  const hits: DamageHit[] = []
  const statusOpen = new Map<string, StatusSpan>()
  const statuses: StatusSpan[] = []
  const energy: EnergyPoint[][] = team.map(() => [])
  const energySources: Record<string, number>[] = team.map(() => ({}))
  const maxEnergy: number[] = team.map(() => 0)
  const bursts: BurstCast[] = []
  const notReady: NotReady[] = []
  const loops: number[] = []
  const applications: Application[] = []
  const steps: StepMark[] = []
  let pendingLoop = false
  /** last frame in which the dash was on cooldown */
  let dashCdAt = -1

  for (const l of logs) {
    const d = l.logs ?? {}
    const ci = l.char_index
    switch (l.event) {
      case 'action': {
        if (!l.msg.startsWith('executed')) break
        const action = str(d['action']) || l.msg.replace('executed ', '')
        if (action === 'swap') {
          swaps.push({ frame: l.frame, to: ci })
          break
        }
        if (ci < 0 || ci >= n) break
        if (action === 'wait') {
          // waits in a row are one
          const last = actions[actions.length - 1]
          if (last?.action === 'wait' && last.member === ci) break
        }
        if (actions.length) actions[actions.length - 1].end = l.frame
        actions.push({
          member: ci,
          action,
          label: l.msg.replace('executed ', ''),
          start: l.frame,
          end: endFrame,
        })
        if (pendingLoop) {
          loops.push(l.frame)
          pendingLoop = false
        }
        break
      }
      case 'element':
        if (l.msg === 'application')
          applications.push({
            member: ci,
            frame: l.frame,
            abil: str(d['abil']),
            ele: str(d['applied_ele']),
            dur: num(d['dur']),
            target: str(d['target']),
            before: auras(d['existing']),
            after: auras(d['after']),
          })
        break
      case 'user': {
        if (l.msg.includes(LOOP_MARK)) pendingLoop = true
        const at = l.msg.indexOf(STEP_MARK)
        if (at < 0) break
        const [loop, index] = l.msg
          .slice(at + STEP_MARK.length)
          .split('.')
          .map((x) => Number.parseInt(x, 10))
        steps.push({
          loop,
          index,
          actions: actions.length,
          notReady: notReady.length,
        })
        break
      }
      case 'sim':
        if (l.msg.includes('not ready'))
          notReady.push({
            member: ci,
            frame: l.frame,
            msg: l.msg,
            ...(dashCdAt === l.frame && { dashCd: true }),
          })
        break
      case 'warning':
        // comes right before the line of the action that is not ready
        if (l.msg === 'dash on cooldown') dashCdAt = l.frame
        break
      case 'damage': {
        // index of the attacker is in char_index
        hits.push({
          member: ci,
          frame: l.frame,
          abil: str(d['abil']) || l.msg,
          ele: str(d['ele']),
          damage: num(d['damage']),
          crit: d['crit'] === true || d['crit'] === 'true',
          amp: str(d['amp']),
          cata: str(d['cata']),
          target: str(d['target']),
          tag: num(d['attack-tag']),
          source: num(d['source_frame']),
        })
        break
      }
      case 'status': {
        const key = str(d['key'])
        if (!key) break
        const id = `${ci}|${key}`
        const end =
          l.ended && l.ended > l.frame
            ? l.ended
            : num(d['expiry']) > l.frame
              ? num(d['expiry'])
              : Number.POSITIVE_INFINITY
        const open = statusOpen.get(id)
        if (open && open.end > l.frame) {
          // refresh / overwrite / extend of a running buff
          open.end = end
          open.refreshed++
        } else {
          const span = { member: ci, key, start: l.frame, end, refreshed: 0 }
          statusOpen.set(id, span)
          statuses.push(span)
        }
        break
      }
      case 'energy': {
        if (ci < 0 || ci >= n) break
        if (num(d['max_energy']) > 0) maxEnergy[ci] = num(d['max_energy'])
        if (l.msg.startsWith('draining energy')) {
          bursts.push({
            member: ci,
            frame: l.frame,
            energy: num(d['pre_drain']),
            max: num(d['max_energy']),
          })
          energy[ci].push({ frame: l.frame, energy: num(d['post_drain']) })
        } else if (l.msg.startsWith('adding energy') || l.msg === 'particle') {
          energy[ci].push({ frame: l.frame, energy: num(d['post_recovery']) })
          const src = str(d['source']) || 'unknown'
          energySources[ci][src] =
            (energySources[ci][src] ?? 0) +
            // particles and orbs: with Energy Recharge
            num(l.msg === 'particle' ? d['amt'] : d["rec'd"])
        }
        break
      }
    }
  }
  for (const sp of statuses) if (!Number.isFinite(sp.end)) sp.end = endFrame
  return {
    team,
    endFrame,
    actions,
    swaps,
    hits,
    statuses,
    energy,
    energySources,
    maxEnergy,
    bursts,
    notReady,
    applications,
    loops,
    steps,
  }
}
