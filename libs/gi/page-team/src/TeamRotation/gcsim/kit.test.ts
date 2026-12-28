import type { RotStep } from '../types'
import { type Before, landBeforeSwap, plungeToGcsim } from './kit'

const last = (gc: string, ...actions: Partial<RotStep>[]): Before =>
  actions.map((a) => ({ action: 'attack', params: {}, repeat: 1, ...a, gc }))
const plunge = (gc: string, before: Before) =>
  plungeToGcsim(gc, 'high_plunge', `${gc} high_plunge;`, before)

describe('plunges', () => {
  it('Varesa plunges from the charged attack that follows her E', () => {
    expect(
      plunge(
        'varesa',
        last('varesa', { action: 'attack' }, { action: 'skill' })
      )
    ).toBe('varesa high_plunge;')
    expect(plunge('varesa', last('varesa', { action: 'charge' }))).toBe(
      'varesa high_plunge;'
    )
  })
  it('Varesa starts it with a charged attack anywhere else', () => {
    const text = 'varesa charge; varesa high_plunge;'
    expect(plunge('varesa', [])).toBe(text)
    // the second normal attack after E is a normal one
    const twice = last('varesa', { repeat: 2 }, { action: 'skill' })
    expect(plunge('varesa', twice)).toBe(text)
    // that E was another character's
    const other = [
      ...last('varesa', {}),
      ...last('fischl', { action: 'skill' }),
    ]
    expect(plunge('varesa', other)).toBe(text)
  })
  it('everyone else jumps first, and only when something lifts them', () => {
    expect(plunge('diluc', [])).toMatch(
      /^if .*xianyun-airborne-buff.* \{ diluc jump; diluc high_plunge; \}$/
    )
  })
  it('only the held E lifts Venti', () => {
    const hold = { action: 'skill', params: { hold: 1 } } as const
    expect(plunge('venti', last('venti', hold))).toBe('venti high_plunge;')
    expect(plunge('venti', last('venti', { action: 'skill' }))).toBe('')
  })
})

it('flying characters land before a swap, the others just leave', () => {
  const step = { action: 'attack', params: {} } as const
  expect(landBeforeSwap('chasca', step)).toContain('chasca skill;')
  expect(landBeforeSwap('varesa', step)).toBe('')
})
