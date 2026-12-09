/**
 * Automatic buff windows: when an event happens in the rotation, a GO
 * conditional (sheet:cond) is switched on for a duration.
 *
 * Only rules whose conditional exists for a team member are used; every rule
 * can be switched off in the UI, and any conditional can also be driven by
 * manual windows. Conditionals not driven by a rule/window keep the value set
 * in GO's team page.
 */
export type RuleTrigger =
  | { on: 'burst' }
  | { on: 'skill' }
  /** a hit by the owner of the given attack type (default: any damage) */
  | {
      on: 'hit'
      attack?: 'normal' | 'charged' | 'skill' | 'burst'
      ele?: string
    }
  /** a reaction triggered by the owner */
  | { on: 'reaction'; reaction: string }
  /** owner triggers swirl: the conditional is per element (`${cond}${ele}`) */
  | { on: 'swirl' }

export interface AutoRule {
  id: string
  sheet: string
  /** conditional key; for swirl rules the element is appended */
  cond: string
  trigger: RuleTrigger
  duration: number
  delay?: number
  /**
   * state to set: 'first' (default), 'ele' (absorbed element), 'stack' (increments),
   * '@targetCost' (each receiving member gets its own burst energy cost) or an explicit key
   */
  value?: 'first' | 'ele' | 'stack' | '@targetCost' | string
  note: string
}

const r = (
  sheet: string,
  cond: string,
  trigger: RuleTrigger,
  duration: number,
  note: string,
  extra: Partial<AutoRule> = {}
): AutoRule => ({
  id: `${sheet}:${cond}`,
  sheet,
  cond,
  trigger,
  duration,
  note,
  ...extra,
})

export const AUTO_RULES: AutoRule[] = [
  // ---------------- characters ----------------
  r(
    'Bennett',
    'activeInArea',
    { on: 'burst' },
    12,
    'Bennett Q: ATK for the character inside the circle'
  ),
  r(
    'RaidenShogun',
    'skillEye',
    { on: 'skill' },
    25,
    'Raiden E: Eye (Burst DMG)'
  ),
  r(
    'RaidenShogun',
    'skillEyeTeam',
    { on: 'skill' },
    25,
    'Raiden E: Eye for the team',
    { value: '@targetCost' }
  ),
  r(
    'RaidenShogun',
    'InBurst',
    { on: 'burst' },
    9,
    'Raiden Q: Musou Isshin state'
  ),
  r('Xingqiu', 'burst', { on: 'burst' }, 16, 'Xingqiu Q'),
  r('Xingqiu', 'skill', { on: 'skill' }, 15, 'Xingqiu E'),
  r(
    'Xiangling',
    'afterChili',
    { on: 'skill' },
    10,
    'Xiangling A4: chili after Guoba',
    { delay: 7 }
  ),
  r('Xiangling', 'afterGuobaHit', { on: 'skill' }, 8, 'Xiangling C1', {
    delay: 1.6,
  }),
  r('Xiangling', 'afterPyronado', { on: 'burst' }, 10, 'Xiangling C6'),
  r('Nahida', 'partyInBurst', { on: 'burst' }, 15, 'Nahida Q'),
  r('Zhongli', 'skill', { on: 'skill' }, 20, 'Zhongli: shield (RES shred)'),
  r('Sucrose', 'skillHit', { on: 'skill' }, 8, 'Sucrose A4 (EM)'),
  r('Shenhe', 'quill', { on: 'skill' }, 10, 'Shenhe E: Icy Quill'),
  r('Shenhe', 'burst', { on: 'burst' }, 12, 'Shenhe Q: RES shred'),
  r('Shenhe', 'asc1', { on: 'burst' }, 12, 'Shenhe A1'),
  r('Shenhe', 'asc4', { on: 'skill' }, 10, 'Shenhe A4'),
  r('Chevreuse', 'a4AfterBall', { on: 'skill' }, 6, 'Chevreuse A4'),
  r('Faruzan', 'burstBenefit', { on: 'burst' }, 12, 'Faruzan Q: Anemo DMG'),
  r('Faruzan', 'burstHit', { on: 'burst' }, 4, 'Faruzan Q: RES shred'),
  r('Mona', 'Omen', { on: 'burst' }, 5, 'Mona Q: Omen'),
  r('Nilou', 'a1AfterSkill', { on: 'skill' }, 30, 'Nilou A1'),
  r('Xianyun', 'c2AfterSkill', { on: 'skill' }, 15, 'Xianyun C2'),
  r(
    'KaedeharaKazuha',
    'swirl',
    { on: 'swirl' },
    8,
    'Kazuha A4: elemental DMG after swirl',
    { value: 'ele' }
  ),
  // ---------------- weapons ----------------
  r(
    'EngulfingLightning',
    'TimelessDream',
    { on: 'burst' },
    12,
    'Engulfing Lightning: ER after Q'
  ),
  r(
    'SkywardBlade',
    'SkyPiercingMight',
    { on: 'burst' },
    12,
    'Skyward Blade after Q'
  ),
  r(
    'KagurasVerity',
    'KaguraDance',
    { on: 'skill' },
    16,
    "Kagura's Verity stacks",
    { value: 'stack' }
  ),
  r(
    'WolfFang',
    'skillStacks',
    { on: 'hit', attack: 'skill' },
    10,
    'Wolf-Fang skill stacks',
    { value: 'stack' }
  ),
  r(
    'WolfFang',
    'burstStacks',
    { on: 'hit', attack: 'burst' },
    10,
    'Wolf-Fang burst stacks',
    { value: 'stack' }
  ),
  // ---------------- artifact sets ----------------
  r(
    'NoblesseOblige',
    'set4',
    { on: 'burst' },
    12,
    'Noblesse 4p: +20% ATK for the team'
  ),
  r(
    'CrimsonWitchOfFlames',
    'stack',
    { on: 'skill' },
    10,
    'Crimson Witch stacks',
    { value: 'stack' }
  ),
  r('HeartOfDepth', 'skill', { on: 'skill' }, 15, 'Heart of Depth 4p'),
  r(
    'TenacityOfTheMillelith',
    'skill',
    { on: 'hit', attack: 'skill' },
    3,
    'Millelith 4p'
  ),
  r(
    'DeepwoodMemories',
    'set4',
    { on: 'hit', ele: 'dendro' },
    8,
    'Deepwood 4p: Dendro RES shred'
  ),
  r('ViridescentVenerer', 'swirl', { on: 'swirl' }, 10, 'VV 4p: RES shred', {
    value: 'ele',
  }),
]

/** conditional paths a rule may set (swirl rules expand to one per element) */
export const rulePaths = (rule: AutoRule): [string, string][] =>
  rule.trigger.on === 'swirl'
    ? ['pyro', 'hydro', 'electro', 'cryo'].map((e) => [
        rule.sheet,
        `${rule.cond}${e}`,
      ])
    : [[rule.sheet, rule.cond]]
