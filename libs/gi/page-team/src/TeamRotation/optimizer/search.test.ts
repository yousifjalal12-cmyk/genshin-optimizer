import {
  type Loadout,
  optimizeTeam,
  type Problem,
  type Progress,
  type SimMember,
  type Simulate,
  STATS,
  type Team,
} from './search'

const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296
  return seed / 4294967296
}
const at = (s: string) => STATS.indexOf(s as (typeof STATS)[number])

/** a small inventory: 5 slots, 4 sets, random stats */
function inventory(count: number, seed = 1): Problem['pieces'] {
  const r = rng(seed)
  return Array.from({ length: count }, (_, i) => {
    const stats = STATS.map(() => 0)
    stats[at('atk%')] = r() * 0.3
    stats[at('er')] = r() * 0.25
    stats[at('cr')] = r() * 0.15
    stats[at('cd')] = r() * 0.3
    stats[at('em')] = r() * 80
    return { slot: i % 5, set: Math.floor(r() * 4), stats }
  })
}
const BASE = [10000, 800, 700]
const WEAPONS = [1, 1.05, 1.2, 0.9]
/**
 * Stand-in for the engine: member 0 deals crit damage, member 1 reactions,
 * member 2 is worth having energy; set 1 (4 pieces) suits member 0
 */
const dpsOf = (team: SimMember[]) =>
  team.map((m, c) => {
    const s = (k: string) => m.stats[at(k)]
    const w = WEAPONS[m.weapon]
    if (c === 0) {
      const set = m.sets.some(([k, n]) => k === 1 && n === 4) ? 1.3 : 1
      const cr = Math.min(1, 0.05 + s('cr'))
      const atk = 1 + s('atk%') + s('atk') / BASE[1]
      return w * set * 100 * atk * (1 + cr * (0.5 + s('cd')))
    }
    if (c === 1) return w * 60 * (1 + s('em') / 200)
    return w * 40 * Math.min(1.5, 1 + s('er'))
  })
const simulate: Simulate = async (team, first, seeds) => ({
  dps: Array.from({ length: seeds }, (_, i) =>
    dpsOf(team).map((x) => x * (1 + 0.02 * Math.sin(first + i)))
  ),
  base: team.map((m) => [...BASE, 1 + m.stats[at('er')]]),
})
const problem = (over: Partial<Problem> = {}): Problem => ({
  pieces: inventory(90),
  weapons: [[0], [1], [3]],
  start: [
    [0, 1, 2, 3, 4],
    [5, 6, 7, 8, 9],
    [-1, -1, -1, -1, -1],
  ],
  ...over,
})
const used = (t: Team) => t.flatMap((l) => l.pieces.filter((i) => i >= 0))
const total = (p: Problem, l: Loadout, stat: string) =>
  l.pieces.reduce((s, i) => s + (i < 0 ? 0 : p.pieces[i].stats[at(stat)]), 0)

describe('optimizeTeam', { timeout: 30_000 }, () => {
  it('finds a team that no single swap improves, with every piece used once', async () => {
    const p = problem()
    const r = await optimizeTeam(p, simulate, { effort: 0.1 })
    const team = r.team!
    expect(r.best).toBeGreaterThan(r.start * 1.3)
    expect(new Set(used(team)).size).toBe(used(team).length)
    team.forEach((l) =>
      l.pieces.forEach((i, s) => expect(p.pieces[i].slot).toBe(s))
    )
    const score = (t: Team) => {
      const stats = (l: Loadout) =>
        STATS.map((_, k) =>
          l.pieces.reduce((x, i) => x + p.pieces[i].stats[k], 0)
        )
      const sets = (l: Loadout): SimMember['sets'] =>
        [0, 1, 2, 3].flatMap((k) => {
          const n = l.pieces.filter((i) => p.pieces[i].set === k).length
          return n >= 2 ? [[k, n >= 4 ? 4 : 2] as [number, number]] : []
        })
      return dpsOf(
        t.map((l) => ({ weapon: l.weapon, sets: sets(l), stats: stats(l) }))
      ).reduce((a, b) => a + b)
    }
    const best = score(team)
    const taken = new Set(used(team))
    p.pieces.forEach((a, i) => {
      if (taken.has(i)) return
      team.forEach((_, c) => {
        const t = structuredClone(team)
        t[c].pieces[a.slot] = i
        expect(score(t)).toBeLessThan(best * 1.001)
      })
    })
  })

  it('respects minimum stats, or names the members that cannot reach them', async () => {
    const p = problem()
    const min =
      (er: number): Problem['limits'] =>
      () =>
        p.start.map((_, c) => (l) => {
          const lack = er - total(p, l, 'er')
          return c === 0 && lack > 0 ? lack / er : 0
        })
    const free = await optimizeTeam(p, simulate, { effort: 0.1 })
    expect(total(p, free.team![0], 'er')).toBeLessThan(0.8)

    p.limits = min(0.8)
    const r = await optimizeTeam(p, simulate, { effort: 0.1 })
    expect(total(p, r.team![0], 'er')).toBeGreaterThanOrEqual(0.8)
    expect(r.best).toBeLessThan(free.best)
    expect(r.unmet).toEqual([])

    p.limits = min(3)
    const none = await optimizeTeam(p, simulate, { effort: 0.1 })
    expect(none.team).toBeUndefined()
    expect(none.unmet).toEqual([0])
  })

  it('leaves the best team when it misses a minimum, even if all teams wear the same sets', async () => {
    const pieces = inventory(90).map((a) => ({ ...a, set: 1 }))
    const p = problem({ pieces })
    const free = await optimizeTeam(p, simulate, { effort: 0.1 })
    const er = total(p, free.team![0], 'er') + 0.05
    p.start = free.team!.map((l) => l.pieces)
    p.limits = () =>
      p.start.map(
        (_, c) => (l) => (c === 0 ? Math.max(0, er - total(p, l, 'er')) : 0)
      )
    const r = await optimizeTeam(p, simulate, { effort: 0.1 })
    expect(total(p, r.team![0], 'er')).toBeGreaterThanOrEqual(er)
    expect(r.best).toBeGreaterThan(free.best * 0.9)
  })

  it('counts a burst that lacks energy once in many rotations', async () => {
    const p = problem()
    const free = await optimizeTeam(p, simulate, { effort: 0.1 })
    const enough = total(p, free.team![2], 'er') + 0.1
    // the first 32 seeds never show it
    const rare: Simulate = async (team, first, seeds) => {
      const r = await simulate(team, first, seeds)
      const late = team[2].stats[at('er')] < enough
      r.dps = r.dps.map((x, i) =>
        late && (first + i) % 40 === 35 ? x.map((v) => v * 0.3) : x
      )
      return r
    }
    const { team } = await optimizeTeam(p, rare, { effort: 0.1 })
    expect(total(p, team![2], 'er')).toBeGreaterThanOrEqual(enough)
  })

  it('never offers a team that is worse than the current one', async () => {
    const p = problem({
      start: [
        [0, 1, 2, 3, 4],
        [5, 6, 7, 8, 9],
        [10, 11, 12, 13, 14],
      ],
    })
    // every other team fails after the first 32 seeds
    const flattered: Simulate = async (team, first, seeds) => {
      const r = await simulate(team, first, seeds)
      const current = team.every(
        (m, c) =>
          Math.abs(
            m.stats[at('er')] -
              total(p, { weapon: 0, pieces: p.start[c] }, 'er')
          ) < 1e-9
      )
      r.dps = r.dps.map((x, i) =>
        current || first + i <= 32 ? x : x.map((v) => v * 0.2)
      )
      return r
    }
    const r = await optimizeTeam(p, flattered, { effort: 0.1 })
    expect(r.team!.map((l) => l.pieces)).toEqual(p.start)
    expect(r.best).toBe(r.start)
  })

  it('gives every member its own weapon and pieces, whatever the team starts with', async () => {
    const all = [0, 1, 2, 3]
    const p = problem({
      weapons: [all, all, all],
      // the same gear on two members
      start: [
        [0, 1, 2, 3, 4],
        [0, 1, 2, 3, 4],
        [0, -1, 2, -1, 4],
      ],
    })
    const { team } = await optimizeTeam(p, simulate, { effort: 0.1 })
    expect(new Set(used(team!)).size).toBe(15)
    expect(new Set(team!.map((l) => l.weapon)).size).toBe(3)
    expect(team![0].weapon).toBe(2) // the strongest one, where it matters most
  })

  it('ends with the same team, whatever the members wear now', async () => {
    const all = [0, 1, 2, 3]
    const teams: Team[] = []
    for (const first of [0, 15, 45]) {
      const p = problem({
        weapons: [0, 1, 2].map((c) => [
          all[(c + first) % 4],
          ...all.filter((w) => w !== all[(c + first) % 4]),
        ]),
        start: [0, 5, 10].map((k) => [0, 1, 2, 3, 4].map((s) => first + k + s)),
      })
      teams.push((await optimizeTeam(p, simulate, { effort: 0.1 })).team!)
    }
    expect(teams[1]).toEqual(teams[0])
    expect(teams[2]).toEqual(teams[0])
  })

  it('does not depend on the order in which the simulations end', async () => {
    let n = 1
    const late: typeof simulate = async (...args) => {
      n = (n * 48271) % 2147483647
      for (let k = n % 7; k > 0; k--) await Promise.resolve()
      return simulate(...args)
    }
    const a = await optimizeTeam(problem(), simulate, { effort: 0.1 })
    for (let k = 0; k < 3; k++) {
      const b = await optimizeTeam(problem(), late, { effort: 0.1 })
      expect(b.team).toEqual(a.team)
      expect(b.runs).toBe(a.runs)
    }
  })

  it('keeps to the chosen sets', async () => {
    const sets: Problem['sets'] = [
      { four: [2, 3], two: [] },
      { four: [], two: [0, 1, 3] },
      undefined,
    ]
    const p = problem({ sets })
    const { team } = await optimizeTeam(p, simulate, { effort: 0.1 })
    const count = (c: number, s: number) =>
      team![c].pieces.filter((i) => p.pieces[i].set === s).length
    expect(Math.max(count(0, 2), count(0, 3))).toBeGreaterThanOrEqual(4)
    expect([0, 1, 3].filter((s) => count(1, s) >= 2).length).toBe(2)

    // a set without pieces
    const none = await optimizeTeam(
      problem({ sets: [{ four: [-1], two: [] }, undefined, undefined] }),
      simulate,
      { effort: 0.1 }
    )
    expect(none.team).toBeUndefined()
    expect(none.unmet).toEqual([0])
  })

  it('returns the best team so far when stopped', async () => {
    let stopped = false
    const seen: Progress[] = []
    const r = await optimizeTeam(
      problem(),
      async (...a) => {
        if (stopped) throw new Error('stopped')
        return simulate(...a)
      },
      {
        effort: 0.1,
        stopped: () => stopped,
        onProgress: (x) => {
          seen.push(x)
          if ((x.best ?? 0) > x.start * 1.1) stopped = true
        },
      }
    )
    expect(r.best).toBeGreaterThan(r.start * 1.1)
    expect(r.team).toEqual(seen[seen.length - 1].team)
  })

  it('reports a rotation that cannot be simulated, but survives gear that breaks it', async () => {
    const fail = async () => {
      throw new Error('bad rotation')
    }
    await expect(optimizeTeam(problem(), fail)).rejects.toThrow('bad rotation')
    const picky: Simulate = async (team, ...rest) => {
      if (team[0].sets.some(([k, n]) => k === 1 && n === 4))
        throw new Error('breaks')
      return simulate(team, ...rest)
    }
    const p = problem({
      start: [
        [-1, -1, -1, -1, -1],
        [0, 1, 2, 3, 4],
        [5, 6, 7, 8, 9],
      ],
    })
    const r = await optimizeTeam(p, picky, { effort: 0.1 })
    expect(r.best).toBeGreaterThan(r.start)
    const sets = r.team![0].pieces.filter((i) => p.pieces[i].set === 1).length
    expect(sets).toBeLessThan(4)
  })
})
