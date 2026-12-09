import type { CharacterKey } from '@genshin-optimizer/gi/consts'

/**
 * Default particle generation per skill cast (community-measured averages).
 * Applied to the first `skill` hit added for that character; editable per hit.
 * Characters not listed default to 0 — enter the value manually.
 */
export const SKILL_PARTICLES: Partial<Record<CharacterKey, number>> = {
  Bennett: 2.5,
  Xingqiu: 4.5,
  Xiangling: 1, // per Guoba hit
  RaidenShogun: 0.5, // per coordinated attack (expected)
  Fischl: 0.67, // per Oz hit
  Sucrose: 4,
  KaedeharaKazuha: 3.5,
  Nahida: 3,
  Yelan: 4,
  Furina: 0.33,
  Zhongli: 0.5,
  Xiao: 3,
  SangonomiyaKokomi: 0.68,
  Shenhe: 3.5,
  Chevreuse: 3.5,
  Faruzan: 2,
  Beidou: 3,
}

export const particlesFor = (key: CharacterKey) => SKILL_PARTICLES[key] ?? 0
