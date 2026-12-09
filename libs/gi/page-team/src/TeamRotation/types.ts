/**
 * Rotation document stored on GO's Team (`team.rotation`).
 *
 * The simulation itself is done by gcsim (https://github.com/genshinsim/gcsim):
 * frames, cooldowns, energy/particles, ICD, automatic hits and every buff
 * (characters, weapons, artifact sets — with their stacking/refresh/duration
 * rules) come from gcsim's TC-validated implementation, not from this file.
 */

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
}

export interface RotationDoc {
  version: 3
  steps: RotStep[]
  /** repeat the action list until the duration ends (`while 1 { ... }`) */
  loop: boolean
  /** simulated seconds (gcsim `options duration`) */
  duration: number
  /** gcsim iterations for the averaged statistics */
  iterations: number
  /** gcsim `options frame_defaults=human` (gcsim's human-delay preset) */
  humanDelays: boolean
  /** gcsim `energy every interval=480,720 amount=1;` (enemy particle drops) */
  enemyEnergy: boolean
  /** seed of the sample run shown in the timeline */
  seed: string
}

export const defaultRotation = (): RotationDoc => ({
  version: 3,
  steps: [],
  loop: true,
  duration: 90,
  iterations: 100,
  humanDelays: false,
  enemyEnergy: false,
  seed: '1',
})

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
