import type { RotStep } from '../types'
import type { DamageHit, ParsedSample } from './sample'
import { stepNotes } from './stepNotes'

const NORMAL = 1
const CHARGED = 2
const PLUNGE = 3
const SKILL = 4
const BURST = 6
const OVERLOAD = 17
const LUNAR_CHARGED = 32
const LUNAR_BLOOM = 33
const NONE = 0

const emptySample: ParsedSample = {
  team: ['klee'],
  endFrame: 600,
  actions: [],
  hits: [],
  swaps: [],
  statuses: [],
  energy: [[]],
  energySources: [{}],
  maxEnergy: [60],
  bursts: [],
  notReady: [],
  applications: [],
  loops: [0],
  steps: [],
}

/** one character, one loop: [action, first frame]; hits: [name, attack tag, frame it was made] */
function run(
  list: [RotStep['action'], number][],
  hits: [string, number, number][],
  endFrame = 600
) {
  const steps: RotStep[] = list.map(([action], i) => ({
    id: `${i}`,
    teamCharId: 'a',
    action,
    params: {},
    repeat: 1,
  }))
  const sample: ParsedSample = {
    ...emptySample,
    endFrame,
    actions: list.map(([action, start], i) => ({
      member: 0,
      action,
      label: action,
      start,
      end: list[i + 1]?.[1] ?? endFrame,
    })),
    hits: hits.map(
      ([abil, tag, source]): DamageHit => ({
        member: 0,
        frame: source,
        abil,
        ele: 'pyro',
        damage: 100,
        crit: false,
        amp: '',
        cata: '',
        target: '1',
        tag,
        source,
      })
    ),
    steps: list.map((_, index) => ({
      loop: 0,
      index,
      actions: index,
      notReady: 0,
    })),
  }
  return stepNotes(sample, steps).map((n) =>
    n?.hits.map((h) => `${h.kind}:${h.abil}`)
  )
}

describe('the step a hit belongs to', () => {
  it('is the one in which the attack was made, whatever the hit counts as', () => {
    expect(
      run(
        [
          ['skill', 0],
          ['attack', 30],
        ],
        [
          ['Rush', SKILL, 10],
          ['Follow-Up Strike', CHARGED, 40],
        ]
      )
    ).toEqual([['skill:Rush'], ['charged:Follow-Up Strike']])
  })
  it('stays the attack that was cancelled into the next buttons', () => {
    expect(
      run(
        [
          ['charge', 0],
          ['jump', 20],
          ['low_plunge', 25],
        ],
        [
          ['Charge', CHARGED, 40],
          ['Low Plunge', PLUNGE, 60],
        ]
      )
    ).toEqual([['charged:Charge'], [], ['plunge:Low Plunge']])
  })
  it('stays the attack for hits made in the dash after it', () => {
    expect(
      run(
        [
          ['charge', 0],
          ['dash', 30],
        ],
        [
          ['Phantasm Performance (Shade 1)', LUNAR_BLOOM, 40],
          ['Gales of Reverie', NONE, 45],
        ]
      )
    ).toEqual([
      ['reaction:Phantasm Performance (Shade 1)'],
      ['other:Gales of Reverie'],
    ])
  })
  it('is the aimed shot for the arrows it opens into', () => {
    expect(
      run(
        [
          ['aim', 0],
          ['attack', 41],
        ],
        [
          ['Clusterbloom Arrow', CHARGED, 43],
          ['Normal 0', NORMAL, 41],
        ]
      )
    ).toEqual([['charged:Clusterbloom Arrow'], ['normal:Normal 0']])
  })
  it('is the attack button in a stance that turns it into burst damage', () => {
    expect(
      run(
        [
          ['burst', 0],
          ['attack', 100],
        ],
        [['Musou Isshin 0', BURST, 100]]
      )
    ).toEqual([[], ['burst:Musou Isshin 0']])
  })
  it('is the E for what an E left behind', () => {
    expect(
      run(
        [
          ['skill', 0],
          ['attack', 30],
        ],
        [
          ['Mine', SKILL, 45],
          ['Normal 0', NORMAL, 40],
        ]
      )
    ).toEqual([['skill:Mine'], ['normal:Normal 0']])
  })
  it('is the button itself when its shot leaves at once', () => {
    const shot = 'normal:Tonic Shot'
    expect(
      run(
        [
          ['attack', 0],
          ['attack', 50],
          ['charge', 100],
          ['burst', 100],
        ],
        [
          ['Tonic Shot', NORMAL, 3],
          ['Tonic Shot', NORMAL, 53],
          ['Tonic Shot', NORMAL, 101],
        ]
      )
    ).toEqual([[shot], [shot], [shot], []])
  })
  it('is the Q for a turret that fires right after the next button', () => {
    expect(
      run(
        [
          ['burst', 0],
          ['attack', 100],
          ['skill', 130],
        ],
        [
          ['Normal 0', NORMAL, 101],
          ['Cannon Fire Support', BURST, 132],
        ]
      )
    ).toEqual([['burst:Cannon Fire Support'], ['normal:Normal 0'], []])
  })
  it('is not decided by the reaction in the name of a hit', () => {
    const lunar = 'Gravity Interference (Lunar-Charged)'
    expect(
      run(
        [
          ['charge', 0],
          ['skill', 30],
        ],
        [
          [lunar, LUNAR_CHARGED, 40],
          ['Charge 1 (Stellar Swirl)', LUNAR_CHARGED, 41],
        ]
      )
    ).toEqual([['reaction:Charge 1 (Stellar Swirl)'], [`reaction:${lunar}`]])
  })
  it('does not exist for the damage of a reaction', () => {
    expect(run([['attack', 0]], [['overload', OVERLOAD, 5]])).toEqual([[]])
  })
})

it('leaves the waiting of a later step out of the time, also past a skipped step', () => {
  // attack at 0, a burst that is left out, 90 frames of waiting for the E at 120
  const steps: RotStep[] = (['attack', 'burst', 'skill'] as const).map(
    (action, i) => ({
      id: `${i}`,
      teamCharId: 'a',
      action,
      params: {},
      repeat: 1,
      skipIfNotReady: action === 'burst',
    })
  )
  const span = (action: string, start: number, end: number) => ({
    member: 0,
    action,
    label: action,
    start,
    end,
  })
  const notes = stepNotes(
    {
      ...emptySample,
      actions: [span('attack', 0, 120), span('skill', 120, 150)],
      notReady: Array.from({ length: 90 }, (_, i) => ({
        member: 0,
        frame: 30 + i,
        msg: 'could not execute skill; action not ready',
      })),
      steps: [
        { loop: 0, index: 0, actions: 0, notReady: 0 },
        { loop: 0, index: 1, actions: 1, notReady: 0 },
        { loop: 0, index: 2, actions: 1, notReady: 0 },
      ],
    },
    steps
  )
  expect(notes.map((n) => n?.frames)).toEqual([30, 0, 30])
  expect(notes.map((n) => n?.waited)).toEqual([0, 0, 90])
  expect(notes.map((n) => n?.skipped)).toEqual([0, 1, 0])
})

it('tells the cooldown of a dash from missing stamina', () => {
  const steps: RotStep[] = [
    { id: 'd', teamCharId: 'a', action: 'dash', params: {}, repeat: 1 },
  ]
  const wait = (dashCd?: boolean) =>
    stepNotes(
      {
        ...emptySample,
        actions: [
          { member: 0, action: 'dash', label: 'dash', start: 48, end: 70 },
        ],
        notReady: Array.from({ length: 48 }, (_, i) => ({
          member: 0,
          frame: i,
          msg: 'could not execute dash; action not ready',
          dashCd,
        })),
        steps: [{ loop: 0, index: 0, actions: 0, notReady: 0 }],
      },
      steps
    )[0]?.waitFor
  expect(wait(true)).toBe('dash')
  expect(wait()).toBe('stamina')
})
