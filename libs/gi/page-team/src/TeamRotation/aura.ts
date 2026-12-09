/** Simplified enemy aura model: one aura at a time, linear decay (gauge theory). */
export type Ele =
  | 'pyro'
  | 'hydro'
  | 'electro'
  | 'cryo'
  | 'anemo'
  | 'geo'
  | 'dendro'
  | 'physical'

export interface Aura {
  el: Ele
  gauge: number
  decay: number
  t: number
}

export type AuraReaction =
  | 'vaporize'
  | 'melt'
  | 'overloaded'
  | 'electrocharged'
  | 'superconduct'
  | 'swirl'
  | 'frozen'
  | 'crystallize'
  | 'quicken'
  | 'spread'
  | 'aggravate'
  | 'bloom'
  | 'burning'

export interface AuraResult {
  aura: Aura | null
  reaction?: AuraReaction
  /** element of the swirled/crystallized aura */
  absorbed?: Ele
}

export const auraGauge = (a: Aura | null, t: number) =>
  a ? Math.max(0, a.gauge - a.decay * (t - a.t)) : 0

export function applyElement(
  aura: Aura | null,
  el: Ele,
  u: number,
  t: number
): AuraResult {
  const g = auraGauge(aura, t)
  const cur = g > 0 && aura ? { ...aura, gauge: g, t } : null
  const fresh = (e: Ele = el, units = u): Aura => ({
    el: e,
    gauge: 0.8 * units,
    decay: (0.8 * units) / (2.5 * units + 7),
    t,
  })
  if (el === 'physical') return { aura: cur }
  if (!cur) {
    if (el === 'anemo' || el === 'geo') return { aura: null }
    return { aura: fresh() }
  }
  const a = cur.el
  if (a === el) return { aura: { ...cur, gauge: Math.max(cur.gauge, 0.8 * u) } }
  const consume = (amount: number): Aura | null => {
    const left = cur.gauge - amount
    return left > 1e-4 ? { ...cur, gauge: left } : null
  }
  const pair = (x: Ele, y: Ele) =>
    (el === x && a === y) || (el === y && a === x)
  if (el === 'pyro' && a === 'hydro')
    return { aura: consume(0.5 * u), reaction: 'vaporize' }
  if (el === 'hydro' && a === 'pyro')
    return { aura: consume(2 * u), reaction: 'vaporize' }
  if (el === 'pyro' && a === 'cryo')
    return { aura: consume(2 * u), reaction: 'melt' }
  if (el === 'cryo' && a === 'pyro')
    return { aura: consume(0.5 * u), reaction: 'melt' }
  if (pair('electro', 'pyro'))
    return { aura: consume(u), reaction: 'overloaded' }
  if (pair('electro', 'hydro'))
    return { aura: consume(0.4 * u), reaction: 'electrocharged' }
  if (pair('electro', 'cryo'))
    return { aura: consume(u), reaction: 'superconduct' }
  if (pair('hydro', 'cryo')) return { aura: consume(u), reaction: 'frozen' }
  if (pair('dendro', 'hydro')) return { aura: consume(u), reaction: 'bloom' }
  if (pair('dendro', 'pyro')) return { aura: consume(u), reaction: 'burning' }
  if (el === 'electro' && a === 'dendro')
    return { aura: fresh('dendro', 1), reaction: 'quicken' }
  if (el === 'dendro' && a === 'electro')
    return { aura: fresh('dendro', 1), reaction: 'quicken' }
  if (el === 'anemo' && ['pyro', 'hydro', 'electro', 'cryo'].includes(a))
    return { aura: consume(0.5 * u), reaction: 'swirl', absorbed: a }
  if (el === 'geo' && ['pyro', 'hydro', 'electro', 'cryo'].includes(a))
    return { aura: consume(0.5 * u), reaction: 'crystallize', absorbed: a }
  if (el === 'anemo' || el === 'geo') return { aura: cur }
  return { aura: fresh() }
}

export const particleValue = (src: Ele | 'clear', receiver: Ele) =>
  src === 'clear' ? 2 : src === receiver ? 3 : 1

export const OFF_FIELD_MULT: Record<number, number> = {
  1: 1,
  2: 0.8,
  3: 0.7,
  4: 0.6,
}
