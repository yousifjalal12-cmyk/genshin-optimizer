/**
 * Rotation document stored on GO's Team (`team.rotation`).
 *
 * The simulation itself is done by gcsim (https://github.com/genshinsim/gcsim):
 * frames, cooldowns, energy/particles, ICD, automatic hits and every buff
 * (characters, weapons, artifact sets — with their stacking/refresh/duration
 * rules) come from gcsim's TC-validated implementation, not from this file.
 */
import type { ArtifactSetKey } from '@genshin-optimizer/gi/consts'

/** gcsim action keywords */
export type GcAction =
  | 'attack'
  | 'charge'
  | 'aim'
  | 'skill'
  | 'burst'
  | 'high_plunge'
  | 'low_plunge'
  | 'dash'
  | 'jump'
  | 'walk'
  | 'wait'

export interface RotStep {
  id: string
  teamCharId: string
  action: GcAction
  /** gcsim action params, e.g. { hold: 1 } -> skill[hold=1]; for `wait`: { f: frames } */
  params: Record<string, number>
  /** gcsim repeat count, e.g. attack:4 */
  repeat: number
  /**
   * spin charged attacks (Mavuika's Flamestrider, Noelle): number of cyclic
   * hits; the finisher is added after them (`charge:N; charge[final=1];`)
   */
  cyclic?: number
  /**
   * how the action ends, for actions gcsim lets end in several ways:
   * final = finisher, dash/jump = cancel with that action (added after it),
   * none = the next action in the list ends it
   */
  ending?: Ending
  /**
   * E/Q only: leave this action out when it is on cooldown or lacks energy at
   * its turn, instead of waiting for it (gcsim `if .char.burst.ready { … }`)
   */
  skipIfNotReady?: boolean
}

export type Ending = 'final' | 'dash' | 'jump' | 'none'

export interface RotationDoc {
  version: 3
  steps: RotStep[]
  /**
   * how many times the action list is performed. The simulation ends when the
   * last action is done, so its length comes from gcsim's frame data.
   */
  rotations: number
  /** gcsim iterations for the averaged statistics */
  iterations: number
  /** gcsim `options frame_defaults=human` (gcsim's human-delay preset) */
  humanDelays: boolean
  /** gcsim `options swap_delay=N`: frames lost on every swap; empty = gcsim's default */
  swapDelay?: number
  /** gcsim `energy every interval=480,720 amount=1;` (enemy particle drops) */
  enemyEnergy: boolean
  /**
   * metres per second the fighting character moves, for characters that are fed by movement
   * (Iansan's burst); empty = the app's default (gcsim/kit.ts), 0 = stands still
   */
  movement?: number
  /** seed of the sample run shown in the timeline */
  seed: string
  /** enemy preset: one enemy, one enemy that cannot be frozen, or two enemies */
  enemy: EnemyPreset
  /** gcsim `hurt every`: flat damage to the active character */
  hurt?: HurtSettings
  /** gcsim `+params` per team member: character line, weapon, artifact sets */
  extra: Record<string, MemberParams>
  /** settings of the team artifact optimizer */
  optimizer?: OptimizerSettings
}

export interface OptimizerSettings {
  /** choose weapons too, not only artifacts */
  weapons?: boolean
  /** ids of the teams whose artifacts and weapons stay untouched */
  keepTeams?: string[]
  /** by team member id: the artifact sets the character has to wear, empty = any */
  sets?: Record<string, SetWish>
}
export interface SetWish {
  /** four pieces of one of these */
  four?: ArtifactSetKey[]
  /** two pieces each of two of these */
  two?: ArtifactSetKey[]
}

export type EnemyPreset = 'normal' | 'boss' | 'two'

export interface HurtSettings {
  /** seconds between hits (gcsim picks a random time between min and max) */
  everyMin: number
  everyMax: number
  /** flat damage per hit (random between min and max) */
  amountMin: number
  amountMax: number
  element: string
}

export interface MemberParams {
  char?: Record<string, number>
  weapon?: Record<string, number>
  /** by gcsim set key */
  sets?: Record<string, Record<string, number>>
}

export const defaultRotation = (): RotationDoc => ({
  version: 3,
  steps: [],
  rotations: 3,
  iterations: 100,
  humanDelays: false,
  enemyEnergy: false,
  seed: '1',
  enemy: 'normal',
  extra: {},
})

export const MAX_ROTATIONS = 30

const ACTIONS: GcAction[] = [
  'attack',
  'charge',
  'aim',
  'skill',
  'burst',
  'high_plunge',
  'low_plunge',
  'dash',
  'jump',
  'walk',
  'wait',
]

/** accepts any stored document; documents of the older engines (v1/v2) are reset */
export function migrateRotation(raw: unknown): RotationDoc {
  const d = defaultRotation()
  if (!raw || typeof raw !== 'object') return d
  const r = raw as Partial<RotationDoc>
  if (r.version !== 3) return d
  return {
    ...d,
    ...r,
    version: 3,
    enemy: ['normal', 'boss', 'two'].includes(r.enemy as string)
      ? (r.enemy as EnemyPreset)
      : 'normal',
    extra: r.extra && typeof r.extra === 'object' ? r.extra : {},
    swapDelay:
      typeof r.swapDelay === 'number' && r.swapDelay >= 0
        ? Math.round(r.swapDelay)
        : undefined,
    movement:
      typeof r.movement === 'number' && r.movement >= 0
        ? r.movement
        : undefined,
    rotations: Math.min(
      MAX_ROTATIONS,
      Math.max(1, Math.round(Number(r.rotations) || d.rotations))
    ),
    steps: Array.isArray(r.steps)
      ? r.steps.filter(
          (s) =>
            s &&
            typeof s.teamCharId === 'string' &&
            ACTIONS.includes(s.action as GcAction)
        )
      : [],
  }
}
