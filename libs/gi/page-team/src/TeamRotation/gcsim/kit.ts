/**
 * What some characters need around their actions, so that a rotation written with the buttons does
 * what the character does in the game. gcsim simulates the moves themselves; it only refuses an
 * action whose condition is missing (a plunge on the ground), waits forever (a swap in mid-air) or
 * uses a neutral default (Klee's bounces). Each entry was read in the character's gcsim code and
 * measured in the engine; the button values are what scripts of the KQM gcsim database pass.
 */
import type { GcAction, RotStep } from '../types'

export type PlungeAction = 'high_plunge' | 'low_plunge'
export const isPlunge = (a: string): a is PlungeAction =>
  a === 'high_plunge' || a === 'low_plunge'

export interface OwnPlunge {
  /** plunges the character does without Xianyun */
  actions: PlungeAction[]
  /** the ones worth a button when both do the same */
  buttons?: PlungeAction[]
  /** params of the button */
  params?: Record<string, number>
  /**
   * what has to happen right before it:
   * skill = any E, holdSkill = a held E, charge = a charged attack (Varesa's E follow-up is one),
   * jump = a jump while the burst is on, landing = leaving the flying E state, bike = ride and jump
   */
  setup: 'skill' | 'holdSkill' | 'charge' | 'jump' | 'landing' | 'bike'
  /** gcsim has no other plunge for the character, not even in Xianyun's burst */
  only?: boolean
}

export const OWN_PLUNGE: Record<string, OwnPlunge> = {
  varesa: {
    actions: ['high_plunge'],
    params: { collision: 1 },
    setup: 'charge',
  },
  xiao: {
    actions: ['high_plunge', 'low_plunge'],
    buttons: ['high_plunge'],
    params: { collision: 1 },
    setup: 'jump',
  },
  kaedeharakazuha: { actions: ['high_plunge'], setup: 'skill' },
  gaming: {
    actions: ['high_plunge', 'low_plunge'],
    buttons: ['high_plunge'],
    setup: 'skill',
  },
  xianyun: { actions: ['low_plunge', 'high_plunge'], setup: 'skill' },
  venti: { actions: ['high_plunge'], setup: 'holdSkill', only: true },
  // short: from right above the ground
  alhaitham: {
    actions: ['low_plunge'],
    params: { short: 1 },
    setup: 'holdSkill',
  },
  chiori: { actions: ['low_plunge'], setup: 'holdSkill', only: true },
  wanderer: { actions: ['low_plunge'], setup: 'landing', only: true },
  chasca: { actions: ['low_plunge'], setup: 'landing', only: true },
  ifa: { actions: ['low_plunge'], setup: 'landing', only: true },
  mavuika: { actions: ['low_plunge'], setup: 'bike' },
}
export const ownPlungeButtons = (gc: string): PlungeAction[] =>
  OWN_PLUNGE[gc]?.buttons ?? OWN_PLUNGE[gc]?.actions ?? []

/** true at run time when the character's own action was the last one (it can have been skipped) */
const lastWas = (gc: string, action: GcAction) =>
  `.previous-char == .keys.char.${gc} && .previous-action == .action.${action}`

/**
 * Flying E states. The character cannot be swapped out in the air; pressing E again lands.
 * landed: the moment in which gcsim allows the plunge. afterBurst: the same right after a burst,
 * from which the character falls. points: Nightsoul points, 8 fewer every second; the flight ends
 * by itself at 0.
 */
const FLYING: Record<
  string,
  { on: string; landed: string; afterBurst?: string; points?: string }
> = {
  wanderer: {
    // his burst in the air lands by itself
    on: '.wanderer.status.windfavored-state && .previous-action != .action.burst',
    landed: '.wanderer.status.wanderer-plunge-available',
    afterBurst: `.wanderer.status.windfavored-state && ${lastWas('wanderer', 'burst')}`,
  },
  chasca: {
    on: '.chasca.nightsoul.state',
    landed: '.chasca.status.chasca-plunge-available',
    // 5 = gcsim's BurstState, over once she stands again
    afterBurst: `.state == 5 && ${lastWas('chasca', 'burst')}`,
    points: '.chasca.nightsoul.points',
  },
  ifa: {
    on: '.ifa.nightsoul.state',
    landed: '.ifa.status.ifa-plunge-available',
    points: '.ifa.nightsoul.points',
  },
}
/**
 * True when E can still be pressed before the flight ends by itself. The script is asked while the
 * last action still plays, and an E pressed after the end would start the next flight; Chasca's
 * aimed shot is the only action longer than a second (108 frames to load 6 bullets).
 */
function canLand(gc: string, last?: Pick<RotStep, 'action' | 'params'>) {
  const { on, points } = FLYING[gc]
  if (!points) return on
  const loading =
    gc === 'chasca' && last?.action === 'aim'
      ? 2.5 * (last.params['bullets'] ?? 6)
      : 0
  return `${points} > ${8 + loading}`
}

/** button values that differ from gcsim's neutral defaults */
export const BUTTON_PARAMS: Record<string, Record<string, number>> = {
  // 3 bounces and all 8 mines instead of 1 and 2
  'klee:skill': { bounce: 3, mine: 8 },
  // all three thunder shadows instead of one
  'lumineelectro:skill': { hits: 3 },
  'aetherelectro:skill': { hits: 3 },
  // swing towards the blind spot (+4 Nightsoul points)
  'kinich:attack': { direction: 1 },
  // three beams; unlike `beams` it also works once Fagio is overheated
  'sandrone:charge': { frames: 181 },
}

/**
 * Characters whose E (or charged attack) does more the longer it is held. Everyone else gets the
 * shortest hold: holding longer only delays the same hits.
 */
export const HOLD_LENGTH_MATTERS = new Set(['kirara', 'sayu', 'jean', 'nefer'])

/** gcsim's text names another default than its code uses (sethos/aimed.go: hold=2) */
export const REAL_DEFAULT: Record<string, number> = { 'sethos:aim:hold': 2 }

/** listed as an action of the character but not written in gcsim */
export const NOT_IN_ENGINE = new Set(['linnea:aim'])

/** Mualani: riding the shark into the enemy for 1.5s builds the 3 Wave Momentum of a full bite */
export const SURF: Record<string, number> = { mualani: 90 }

/** Iansan's burst is fed by the distance the fighting character moves (metres per second) */
export const needsMovement = (gcs: string[]) => gcs.includes('iansan')
export const DEFAULT_MOVEMENT = 3
/** gcsim script: reports the distance covered since the last call */
export const movementScript = (perSecond: number) =>
  `let moved_at = 0;\nfn move_on() {\n  let now = f();\n  movement((now - moved_at) / 60 * ${perSecond});\n  moved_at = now;\n}`
export const MOVEMENT_CALL = 'move_on();'

/** the last actions of the list before a step, latest first; waits don't count */
export type Before = (Pick<
  RotStep,
  'action' | 'params' | 'repeat' | 'skipIfNotReady'
> & { gc: string })[]

/**
 * Iansan: within 5s of her E the charged attack is Swift Stormflight. gcsim performs it as `attack`
 * (the same hit, 105 frames sooner than its `charge`) and refuses N1 + charge then.
 */
export const chargeToGcsim = (gc: string, usual: string) =>
  gc === 'iansan'
    ? `if .iansan.status.fast-skill { iansan attack; } else { ${usual} }`
    : usual

/**
 * Itto: a normal attack cancelled by the burst still gives its Superlative Superstrength. gcsim
 * wants to be told, and ignores it when no first normal attack came before.
 */
export const impliedParams = (
  gc: string,
  action: GcAction
): Record<string, number> =>
  gc === 'aratakiitto' && action === 'burst' ? { prestack: 1 } : {}

/**
 * The gcsim text of one plunge. A plunge whose condition can be missing at run time (Xianyun's
 * burst ran out, the E before it was skipped) is left out then, as a player would, instead of
 * ending the whole simulation.
 */
export function plungeToGcsim(
  gc: string,
  action: PlungeAction,
  plunge: string,
  before: Before
): string {
  const own = OWN_PLUNGE[gc]
  const setup = own?.actions.includes(action) ? own.setup : undefined
  const last = before[0]?.gc === gc ? before[0] : undefined
  // Xianyun's burst (or a Stellar Vortex) lets anyone jump high enough
  const lift = `.${gc}.status.xianyun-airborne-buff || .status.ssw-airborne-buff`

  if (setup === 'landing') {
    const fly = FLYING[gc]
    const fall = fly.points ? ` while ${fly.on} { wait(1); }` : ''
    const burst =
      fly.afterBurst && last?.action === 'burst'
        ? ` || (${fly.afterBurst})`
        : ''
    return `if ${canLand(gc, last)} { ${landing(gc, last?.action)} }${fall} if ${fly.landed}${burst} { ${plunge} }`
  }
  if (setup === 'bike')
    return `if .airborne { ${plunge} } else if ${lift} { ${gc} jump; ${plunge} } else if .${gc}.riding { ${gc} walk[f=1]; ${gc} jump; ${plunge} }`
  if (last?.action === 'jump')
    return `if .airborne${setup === 'jump' ? ` || .${gc}.status.xiaoburst` : ''} { ${plunge} }`
  if (setup === 'jump')
    return `if .${gc}.status.xiaoburst || ${lift} { ${gc} jump; ${plunge} }`
  if (setup === 'charge') {
    if (last?.action === 'charge') return plunge
    const [, second] = before
    const followUp =
      last?.action === 'attack' &&
      last.repeat <= 1 &&
      second?.gc === gc &&
      second.action === 'skill'
    if (!followUp) return `${gc} charge; ${plunge}`
    // 2 = gcsim's ChargeAttackState: false when the E was skipped and the attack was a normal one
    return second.skipIfNotReady ? `if .state == 2 { ${plunge} }` : plunge
  }
  if (
    last?.action === 'skill' &&
    (setup === 'skill' || (setup === 'holdSkill' && !!last.params['hold']))
  )
    return last.skipIfNotReady
      ? `if ${lastWas(gc, 'skill')} { ${plunge} }`
      : plunge
  return own?.only ? '' : `if ${lift} { ${gc} jump; ${plunge} }`
}

/** Ifa's shot leaves 3 frames after the press; landing earlier would swallow it */
const landing = (gc: string, last?: GcAction) =>
  gc === 'ifa' && (last === 'attack' || last === 'charge')
    ? 'wait(4); ifa skill;'
    : `${gc} skill;`

/** lands a flying character before the next character of the list comes in */
export const landBeforeSwap = (
  gc: string,
  last: Pick<RotStep, 'action' | 'params'>
) =>
  FLYING[gc] ? ` if ${canLand(gc, last)} { ${landing(gc, last.action)} }` : ''
