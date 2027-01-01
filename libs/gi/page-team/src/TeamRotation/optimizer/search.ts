/**
 * Finds the artifacts (and, if asked, weapons) of a whole team that give the
 * highest simulated DPS for its rotation.
 *
 * The simulator is injected, so this file has no dependencies and runs in Node
 * as well. One round:
 *  1. measure(): around the best team so far, simulate how the damage of every
 *     member reacts to each member's stats, artifact sets and weapons
 *  2. explore(): simulated annealing on those measurements over the inventory;
 *     returns promising teams with different sets, not only the best one
 *  3. rate(), polish(): really simulate them, more seeds for the better ones,
 *     and change the best ones piece by piece
 * until a round finds nothing better. The last stage repeats 3. with many more
 * seeds, so that a burst that is late now and then counts as well. The
 * measurements only pick what to try: a team is accepted only when the
 * simulator says it is better.
 */

/** artifact stats, gcsim names; percentages as fractions */
export const STATS = [
  'hp',
  'hp%',
  'atk',
  'atk%',
  'def',
  'def%',
  'em',
  'er',
  'cr',
  'cd',
  'heal',
  'phys%',
  'pyro%',
  'hydro%',
  'electro%',
  'cryo%',
  'anemo%',
  'geo%',
  'dendro%',
] as const

export interface Piece {
  /** 0-4 */
  slot: number
  set: number
  /** by STATS */
  stats: number[]
  /** worn by a character outside the team: used only when it helps */
  taken?: boolean
}
export interface Problem {
  pieces: Piece[]
  /** weapons every member may use, as indices of one common list; the first is the current one */
  weapons: number[][]
  /** current pieces per member and slot, -1 = empty */
  start: number[][]
  /**
   * What a team has to respect, like minimum stats. For a team: per member, how
   * far a loadout is from what is allowed (0 = fine) while the others wear what
   * they have in `team`
   */
  limits?: (team: Team) => ((l: Loadout) => number)[]
  /** per member: the artifact sets it has to wear, undefined = any */
  sets?: (SetChoice | undefined)[]
}
/** four pieces of one of `four`, or two pieces each of two of `two` (of the only one, if it is one) */
export interface SetChoice {
  four: number[]
  two: number[]
}
/** pieces a loadout is away from the sets it has to wear */
export function setsMissing(
  pieces: Piece[],
  choice: SetChoice | undefined,
  l: Loadout
): number {
  if (!choice) return 0
  const count = (s: number) => {
    let k = 0
    for (const i of l.pieces) if (i >= 0 && pieces[i].set === s) k++
    return k
  }
  let least = 5
  for (const s of choice.four) least = Math.min(least, 4 - count(s))
  if (choice.two.length) {
    const lack = choice.two
      .map((s) => Math.max(0, 2 - count(s)))
      .sort((a, b) => a - b)
    least = Math.min(least, lack[0] + (lack[1] ?? 0))
  }
  return Math.max(0, least)
}
export interface Loadout {
  weapon: number
  pieces: number[]
}
export type Team = Loadout[]
export interface SimMember {
  weapon: number
  sets: [set: number, count: number][]
  stats: number[]
}
export interface SimResult {
  /** DPS per seed and member */
  dps: number[][]
  /** per member: base HP, ATK, DEF, and Energy Recharge at the start */
  base: number[][]
}
export type Simulate = (
  team: SimMember[],
  firstSeed: number,
  seeds: number
) => Promise<SimResult>

export interface Progress {
  /** 0-1, rough */
  done: number
  start: number
  /** the best team so far, once there is one that may be used */
  best?: number
  team?: Team
}
export interface Result {
  /** DPS of the current team, and of the best one found */
  start: number
  best: number
  /** undefined: no team reaches the minimum stats */
  team?: Team
  /** members whose minimums could not be reached */
  unmet: number[]
  runs: number
}
export interface Options {
  onProgress?: (p: Progress) => void
  /** ends the search early; the best team so far is returned */
  stopped?: () => boolean
  maxRounds?: number
  /** size of the annealing step, 1 = desktop */
  effort?: number
  /** of the annealing step */
  seed?: number
}

// stats the damage depends on: flat and % of HP/ATK/DEF are one total
const HP = 0
const ATK = 1
const DEF = 2
const EM = 3
const ER = 4
const CR = 5
const CD = 6
const DIMS = 16
const N = 4 // members at most

/** STATS vector -> totals, HP/ATK/DEF as flat amounts on top of the base value */
export function totals(s: number[], base: number[]): number[] {
  return [
    s[0] + s[1] * base[0],
    s[2] + s[3] * base[1],
    s[4] + s[5] * base[2],
    ...s.slice(6),
  ]
}
/** totals -> STATS vector with the same effect */
const fromTotals = (x: number[]) => [
  x[HP],
  0,
  x[ATK],
  0,
  x[DEF],
  0,
  ...x.slice(3),
]

function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
const mean = (a: number[]) => sum(a) / Math.max(1, a.length)
/**
 * lets the page react while the annealing step runs; browsers slow timers down
 * in a tab that is not visible, messages not
 */
const pause = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      resolve()
    }
    port2.postMessage(0)
  })

export function simMember(p: Problem, l: Loadout): SimMember {
  const stats = STATS.map(() => 0)
  const count = new Map<number, number>()
  for (const i of l.pieces) {
    if (i < 0) continue
    const a = p.pieces[i]
    a.stats.forEach((v, k) => (stats[k] += v))
    count.set(a.set, (count.get(a.set) ?? 0) + 1)
  }
  const sets: SimMember['sets'] = []
  for (const [s, n] of count) if (n >= 2) sets.push([s, n >= 4 ? 4 : 2])
  return { weapon: l.weapon, sets: sets.sort((a, b) => a[0] - b[0]), stats }
}
const copyTeam = (t: Team): Team =>
  t.map((l) => ({ weapon: l.weapon, pieces: l.pieces.slice() }))
const teamKey = (t: Team) =>
  t.map((l) => `${l.weapon}:${l.pieces.join()}`).join('|')
/** which sets and weapons a team uses */
const styleKey = (p: Problem, t: Team) =>
  t
    .map((l) => `${l.weapon}:${simMember(p, l).sets.map((s) => s.join('x'))}`)
    .join('|')

/**
 * Energy Recharge every member gets on top while the reactions to everything
 * else are measured: one burst that is late by chance would hide them
 */
const SPARE = 0.3
/**
 * seeds that decide which team is better: during the search, and at the end,
 * when a burst that lacks energy once in many rotations has to count, too
 */
const FINAL = 32
const LAST = 128
/** seeds to simulate, and how much each of them counts */
type Panel = [seed: number, weight: number][]
const seedsTo = (n: number): Panel =>
  Array.from({ length: n }, (_, i) => [i + 1, 1 / n])
const CELLS = 96
/** ratio curve over a stat, sampled evenly for fast lookup */
interface Curve {
  lo: number
  perCell: number
  v: Float64Array
}
function curve(xs: number[], ys: number[]): Curve {
  const lo = xs[0]
  const hi = Math.max(xs[xs.length - 1], lo + 1e-9)
  const v = new Float64Array(CELLS + 2)
  let k = 0
  for (let i = 0; i <= CELLS; i++) {
    const x = lo + ((hi - lo) * i) / CELLS
    while (k < xs.length - 2 && x > xs[k + 1]) k++
    const w = xs[k + 1] - xs[k]
    v[i] = w > 0 ? ys[k] + ((ys[k + 1] - ys[k]) * (x - xs[k])) / w : ys[k]
  }
  v[CELLS + 1] = v[CELLS]
  return { lo, perCell: CELLS / (hi - lo), v }
}
function at(c: Curve, x: number): number {
  const f = (x - c.lo) * c.perCell
  if (f <= 0) return c.v[0]
  if (f >= CELLS) return c.v[CELLS]
  const i = f | 0
  return c.v[i] + (c.v[i + 1] - c.v[i]) * (f - i)
}

/** reaction of one member's damage (`of`) to one stat of another member (or its own) */
interface Factor {
  of: number
  dim: number
  c: Curve
}
/** crits: damage is linear in CRIT DMG for a given CRIT Rate */
interface CritFactor {
  of: number
  flat: Curve
  perCd: Curve
}
interface MemberModel {
  base: number[]
  factors: Factor[]
  crits: CritFactor[]
  /** damage ratio against no set bonus, by set and member */
  two: Map<number, number[]>
  four: Map<number, number[]>
  /** ratio against the current weapon */
  weapon: Map<number, number[]>
  /** set ratio of the measured team */
  setNorm: number[]
  /** Energy Recharge of sets, weapons against the current one, and the current sets */
  energy: Record<'two' | 'four' | 'weapon', Map<number, number>> & {
    sets: number
  }
}
interface Model {
  dps: number[]
  members: MemberModel[]
}

const ONES = [1, 1, 1, 1]
const NONE = [-1, -1, -1, -1, -1]
const ratio = (a: number[], b: number[]) =>
  a.map((v, i) => (b[i] > 0 ? v / b[i] : 1))

export async function optimizeTeam(
  p: Problem,
  simulate: Simulate,
  o: Options = {}
): Promise<Result> {
  const n = p.start.length
  const members = Array.from({ length: n }, (_, i) => i)
  const bySlot: number[][] = [[], [], [], [], []]
  const bySet = new Map<number, number[][]>()
  p.pieces.forEach((a, i) => {
    bySlot[a.slot].push(i)
    let s = bySet.get(a.set)
    if (!s) {
      s = [[], [], [], [], []]
      bySet.set(a.set, s)
    }
    s[a.slot].push(i)
  })
  // in an order that does not depend on what the team wears now
  const arms = p.weapons.map((w) => [...new Set(w)].sort((a, b) => a - b))
  const canWear = (c: number, s: number, k: 2 | 4) =>
    !p.sets?.[c] || p.sets[c][k === 4 ? 'four' : 'two'].includes(s)
  /** everything a team has to respect: minimum stats and sets */
  const limits: Problem['limits'] = p.sets?.some((x) => x)
    ? (t) => {
        const below = p.limits?.(t)
        return members.map(
          (c) => (l) =>
            (below?.[c](l) ?? 0) + 0.1 * setsMissing(p.pieces, p.sets![c], l)
        )
      }
    : p.limits
  const slotsOf = (s: number) => bySet.get(s)!.filter((l) => l.length).length
  const stopped = () => !!o.stopped?.()
  const rounds = o.maxRounds ?? 8
  const effort = o.effort ?? 1
  let runs = 0

  // ---- simulations -------------------------------------------------------
  /** DPS by seed, kept so that nothing is simulated twice */
  const known = new Map<string, { team: Team; dps: number[] }>()
  let works = false
  const run = async (
    m: SimMember[],
    first: number,
    seeds: number
  ): Promise<SimResult> => {
    runs += seeds
    try {
      return await simulate(m, first, seeds)
    } catch (e) {
      // a rotation that cannot be simulated is the user's to know; once it
      // works, gear that breaks it is worth nothing
      if (!works || stopped()) throw e
      const none = members.map(() => 0)
      return {
        dps: Array.from({ length: seeds }, () => none),
        base: members.map(() => [0, 0, 0, 0]),
      }
    }
  }
  async function simulated(team: Team, seeds: number[]): Promise<number[]> {
    const key = teamKey(team)
    let k = known.get(key)
    if (!k) {
      k = { team, dps: [] }
      known.set(key, k)
    }
    const { dps } = k
    const need = seeds.filter((s) => dps[s] === undefined)
    const sims = team.map((l) => simMember(p, l))
    const calls: Promise<void>[] = []
    for (let i = 0; i < need.length; ) {
      const from = need[i]
      let count = 1
      while (need[i + count] === from + count) count++
      calls.push(
        run(sims, from, count).then((r) =>
          r.dps.forEach((x, q) => (dps[from + q] = sum(x)))
        )
      )
      i += count
    }
    await Promise.all(calls)
    return seeds.map((s) => dps[s])
  }
  const dpsOf = async (t: Team, seeds: Panel): Promise<number> => {
    const d = await simulated(
      t,
      seeds.map(([s]) => s)
    )
    return sum(d.map((v, i) => v * seeds[i][1]))
  }

  // ---- start -------------------------------------------------------------
  const start: Team = members.map((c) => ({
    weapon: p.weapons[c][0],
    pieces: p.start[c].slice(),
  }))
  let startDps = await dpsOf(start, seedsTo(FINAL))
  works = true
  const once = (l: number[]) => new Set(l).size === l.length
  /** no piece or weapon twice (weapons only if they may be changed) */
  const distinct = (t: Team) =>
    once(t.flatMap((l) => l.pieces.filter((i) => i >= 0))) &&
    (once(t.map((l) => l.weapon)) || p.weapons.every((w) => w.length < 2))
  /** members below one of their minimum stats */
  const lacking = (t: Team) =>
    (limits?.(t) ?? []).flatMap((below, c) => (below(t[c]) > 0 ? c : []))
  const allowed = (t: Team) => distinct(t) && !lacking(t).length
  const startAllowed = allowed(start)
  // the current team stays out of the search until the end: two different
  // current teams have to lead to the same result
  let best: Team | undefined
  let bestDps = 0
  let progress = 0
  const report = (x: number) => {
    progress = Math.max(progress, Math.min(0.99, x))
    const now = startAllowed && startDps > bestDps
    const team = now ? start : best
    o.onProgress?.({
      done: progress,
      start: startDps,
      best: team && (now ? startDps : bestDps),
      team: team && copyTeam(team),
    })
  }
  report(0.01)
  /** remembers the best allowed team seen so far */
  const offer = ({ team, dps }: { team: Team; dps: number }) => {
    if ((best && dps <= bestDps * 1.0002) || !allowed(team)) return
    best = team
    bestDps = dps
    report(progress)
  }
  /**
   * a full team to start the measurements from: a piece or weapon used twice
   * stays with the first member, empty slots get any free piece
   */
  function filled(t: Team): Team {
    const out = copyTeam(t)
    const used = new Set<number>([-1])
    const taken = new Set<number>()
    out.forEach((l, c) => {
      if (taken.has(l.weapon))
        l.weapon = arms[c].find((w) => !taken.has(w)) ?? l.weapon
      taken.add(l.weapon)
      l.pieces.forEach((i, s) => {
        if (used.has(i)) l.pieces[s] = -1
        else used.add(i)
      })
    })
    for (const l of out)
      for (let s = 0; s < 5; s++)
        if (l.pieces[s] < 0) {
          const free = bySlot[s].filter((i) => !used.has(i))
          if (!free.length) continue
          l.pieces[s] = free.reduce((a, b) =>
            sum(p.pieces[b].stats.slice(6)) > sum(p.pieces[a].stats.slice(6))
              ? b
              : a
          )
          used.add(l.pieces[s])
        }
    return out
  }

  /** a team to begin with that does not depend on the current one */
  function neutral(): Team {
    const used = new Set<number>()
    const held = new Set<number>()
    const worth = (i: number) => sum(p.pieces[i].stats.slice(6))
    const t = members.map((c): Loadout => {
      const weapon = arms[c].find((w) => !held.has(w)) ?? arms[c][0]
      held.add(weapon)
      const { four = [], two = [] } = p.sets?.[c] ?? {}
      const wanted = four.length
        ? [four[0], four[0], four[0], four[0]]
        : two.slice(0, 2).flatMap((x) => [x, x])
      const pieces = [-1, -1, -1, -1, -1]
      for (const set of wanted) {
        const free = (bySet.get(set) ?? [])
          .flatMap((l, k) => (pieces[k] < 0 ? l : []))
          .filter((i) => !used.has(i))
        if (!free.length) continue
        const i = free.reduce((a, b) => (worth(b) > worth(a) ? b : a))
        pieces[p.pieces[i].slot] = i
        used.add(i)
      }
      return { weapon, pieces }
    })
    return filled(t)
  }

  // ---- 1. measure --------------------------------------------------------
  const maxOf = (base: number[]) => {
    // most of every stat five pieces can give together
    const hi = Array(DIMS).fill(0) as number[]
    for (const list of bySlot) {
      const m = Array(DIMS).fill(0) as number[]
      for (const i of list)
        totals(p.pieces[i].stats, base).forEach(
          (v, d) => (m[d] = Math.max(m[d], v))
        )
      m.forEach((v, d) => (hi[d] += v))
    }
    return hi
  }
  const memory = members.map(() => ({
    two: new Map<number, number[]>(),
    four: new Map<number, number[]>(),
    weapon: new Map<number, number[]>(),
    energy: {
      two: new Map<number, number>(),
      four: new Map<number, number>(),
      weapon: new Map<number, number>(),
    },
  }))
  async function measure(center: Team): Promise<Model> {
    const sims = center.map((l) => {
      const x = simMember(p, l)
      x.stats[STATS.indexOf('er')] += SPARE
      return x
    })
    const S = 2
    const ER_SEEDS = 10
    const at0 = await run(sims, 1, S)
    const avg = (r: SimResult) =>
      members.map((j) => mean(r.dps.map((x) => x[j])))
    const dps = avg(at0)
    const base = at0.base
    const runWith = (c: number, x: Partial<SimMember>, seeds = S) =>
      run(
        sims.map((y, i) => (i === c ? { ...y, ...x } : y)),
        1,
        seeds
      )
    const out = await Promise.all(
      members.map(async (c): Promise<MemberModel> => {
        const x0 = totals(sims[c].stats, base[c])
        const hi = maxOf(base[c])
        const withStats = (ch: [number, number][], seeds = S) => {
          const x = x0.slice()
          for (const [d, v] of ch) x[d] = v
          return runWith(c, { stats: fromTotals(x) }, seeds).then(avg)
        }
        // points to simulate per stat; damage is close to linear between them
        const grid = (d: number): number[] => {
          const f = (...q: number[]) => q.map((v) => v * hi[d])
          if (d === EM) return [...f(0, 0.12, 0.25, 0.4, 0.6, 0.8, 1), x0[d]]
          if (d <= DEF) return [...f(0, 0.25, 0.5, 0.75, 1), x0[d]]
          return f(0, 1)
        }
        const factors: Factor[] = []
        const crits: CritFactor[] = []
        const stat = async (d: number) => {
          if (hi[d] <= 0) return
          // a stat that changes nothing at all needs no curve
          const probe = await withStats([[d, x0[d] > hi[d] / 2 ? 0 : hi[d]]])
          if (probe.every((v, j) => Math.abs(v - dps[j]) <= 1e-9 * dps[j]))
            return
          const xs = [...new Set(grid(d))].sort((a, b) => a - b)
          if (xs.length < 2) return
          const ys = await Promise.all(xs.map((x) => withStats([[d, x]])))
          for (const j of members) {
            if (!(dps[j] > 0)) continue
            const c0 = curve(
              xs,
              ys.map((y) => y[j] / dps[j])
            )
            const own = at(c0, x0[d]) || 1
            const c1 = curve(
              xs,
              ys.map((y) => y[j] / dps[j] / own)
            )
            if (c1.v.some((v) => Math.abs(v - 1) > 2e-4))
              factors.push({ of: j, dim: d, c: c1 })
          }
        }
        /** Energy Recharge of the pieces -> damage, against having enough of it */
        const energy = async () => {
          const own = x0[ER] - SPARE
          const xs = [
            ...new Set(
              [-0.6, -0.4, -0.25, -0.15, -0.08, 0, 0.08, 0.15, 0.25, 0.4].map(
                (v) => Math.max(0, own + v)
              )
            ),
          ]
          // it takes some luck to have a burst ready: more seeds
          const ys = await Promise.all(
            xs.map((x) => withStats([[ER, x]], ER_SEEDS))
          )
          for (const j of members) {
            if (!(dps[j] > 0)) continue
            const v = curve(
              xs,
              ys.map((y) => y[j] / dps[j])
            )
            if (v.v.some((y) => Math.abs(y - 1) > 2e-4))
              factors.push({ of: j, dim: ER, c: v })
          }
        }
        const crit = async () => {
          const top = Math.min(1, hi[CR])
          const xs = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.85, 1].map(
            (v) => v * Math.max(top, 0.3)
          )
          const lo = 0.2
          const up = Math.max(1, hi[CD])
          const probe = await withStats([
            [CR, xs[xs.length - 1]],
            [CD, up],
          ])
          if (probe.every((v, j) => Math.abs(v - dps[j]) <= 1e-9 * dps[j]))
            return
          const [a, b] = await Promise.all(
            [lo, up].map((cd) =>
              Promise.all(
                xs.map((cr) =>
                  withStats([
                    [CR, cr],
                    [CD, cd],
                  ])
                )
              )
            )
          )
          for (const j of members) {
            if (!(dps[j] > 0)) continue
            const slope = xs.map((_, i) => (b[i][j] - a[i][j]) / (up - lo))
            const flat = xs.map((_, i) => a[i][j] - slope[i] * lo)
            const own =
              at(curve(xs, flat), x0[CR]) +
              at(curve(xs, slope), x0[CR]) * x0[CD]
            if (!(own > 0)) continue
            const f: CritFactor = {
              of: j,
              flat: curve(
                xs,
                flat.map((v) => v / own)
              ),
              perCd: curve(
                xs,
                slope.map((v) => v / own)
              ),
            }
            if (
              f.perCd.v.some((v) => Math.abs(v) > 2e-4) ||
              f.flat.v.some((v) => Math.abs(v - 1) > 2e-4)
            )
              crits.push(f)
          }
        }
        const mem = memory[c]
        // set bonuses against no bonus at all, with the same stats
        const none = await runWith(c, { sets: [] })
        const noSet = avg(none)
        const bonus = async (s: number, k: 2 | 4) => {
          const name = k === 4 ? 'four' : 'two'
          const r = await runWith(c, { sets: [[s, k]] })
          mem[name].set(s, ratio(avg(r), noSet))
          mem.energy[name].set(s, r.base[c][3] - none.base[c][3])
        }
        const gain = (r: number[]) => sum(r.map((v, j) => v * dps[j]))
        const useful = (m: Map<number, number[]>, k: number) =>
          new Set(
            [...m]
              .sort((a, b) => gain(b[1]) - gain(a[1]))
              .slice(0, k)
              .map(([s]) => s)
          )
        // every set the first time, later only those that matter
        const first = !mem.four.size && !mem.two.size
        const four = useful(mem.four, 10)
        const two = useful(mem.two, 10)
        for (const [s] of sims[c].sets) {
          four.add(s)
          two.add(s)
        }
        const jobs: Promise<void>[] = [crit(), energy()]
        for (let d = 0; d < DIMS; d++)
          if (d !== CR && d !== CD && d !== ER) jobs.push(stat(d))
        for (const s of bySet.keys()) {
          if (slotsOf(s) >= 2 && ((first && canWear(c, s, 2)) || two.has(s)))
            jobs.push(bonus(s, 2))
          if (slotsOf(s) >= 4 && ((first && canWear(c, s, 4)) || four.has(s)))
            jobs.push(bonus(s, 4))
        }
        for (const w of arms[c])
          jobs.push(
            (w === sims[c].weapon
              ? Promise.resolve(at0)
              : runWith(c, { weapon: w })
            ).then((r) => {
              mem.weapon.set(w, avg(r))
              mem.energy.weapon.set(w, r.base[c][3] - base[c][3])
            })
          )
        await Promise.all(jobs)
        // the simulations end in any order; ties and rounding must not depend on it
        factors.sort((a, b) => a.of - b.of || a.dim - b.dim)
        crits.sort((a, b) => a.of - b.of)
        const sorted = <T>(m: Map<number, T>) =>
          new Map([...m].sort((a, b) => a[0] - b[0]))
        mem.two = sorted(mem.two)
        mem.four = sorted(mem.four)
        mem.weapon = sorted(mem.weapon)
        const setNorm = ONES.slice()
        for (const [s, k] of sims[c].sets) {
          const r = (k === 4 ? mem.four : mem.two).get(s)
          r?.forEach((v, j) => (setNorm[j] *= v))
        }
        return {
          base: base[c],
          factors,
          crits,
          two: mem.two,
          four: mem.four,
          weapon: new Map(
            [...mem.weapon].map(([w, r]) => [w, ratio(r, dps)] as const)
          ),
          setNorm,
          energy: { ...mem.energy, sets: base[c][3] - none.base[c][3] },
        }
      })
    )
    return { dps, members: out }
  }

  // ---- 2. explore --------------------------------------------------------
  /**
   * `steps` = 0: only the neighbours of `center` (one piece or weapon changed),
   * most promising first
   */
  async function explore(m: Model, center: Team, seed: number, steps: number) {
    const rnd = random(seed)
    const P = p.pieces.length
    const setOf = Int16Array.from(p.pieces, (a) => a.set)
    const nSets = Math.max(...setOf, 0) + 1
    // totals of every piece for every member (HP/ATK/DEF depend on the base value)
    const vec = members.map((c) => {
      const v = new Float64Array(P * DIMS)
      p.pieces.forEach((a, i) =>
        v.set(totals(a.stats, m.members[c].base), i * DIMS)
      )
      return v
    })
    const flat = (r: Map<number, number[]>) => {
      const v = new Float64Array(nSets * N).fill(1)
      for (const [s, x] of r) x.forEach((y, j) => (v[s * N + j] = y))
      return v
    }
    const two = m.members.map((x) => flat(x.two))
    const four = m.members.map((x) => flat(x.four))
    const perSet = (r: Map<number, number>) => {
      const v = new Float64Array(nSets)
      for (const [s, x] of r) v[s] = x
      return v
    }
    const energy2 = m.members.map((x) => perSet(x.energy.two))
    const energy4 = m.members.map((x) => perSet(x.energy.four))
    // small cost for taking a piece from a character outside the team
    const cost = Float64Array.from(p.pieces, (a) => (a.taken ? 4e-4 : 0))

    const dims = m.members.map((q) => {
      const d = new Set(q.factors.map((f) => f.dim))
      if (q.crits.length) d.add(CR).add(CD)
      return [...d]
    })
    /**
     * damage ratio of each member caused by member c's equipment -> out[c*N..];
     * returns the Energy Recharge of that equipment
     */
    const below = limits?.(center)
    const CELLS_G = N * N + (below ? N : 0)
    const x = new Float64Array(DIMS)
    const evalMember = (
      c: number,
      pieces: number[],
      weapon: number,
      out: Float64Array,
      withSets = true
    ): number => {
      const mm = m.members[c]
      const v = vec[c]
      const ds = dims[c]
      for (let k = 0; k < ds.length; k++) x[ds[k]] = 0
      x[ER] = 0
      let extra = 1
      for (let s = 0; s < 5; s++) {
        const i = pieces[s]
        if (i < 0) continue
        const q = i * DIMS
        for (let k = 0; k < ds.length; k++) x[ds[k]] += v[q + ds[k]]
        extra -= cost[i]
      }
      const w = mm.weapon.get(weapon) ?? ONES
      // Energy Recharge that does not come from the pieces counts like theirs
      x[ER] += mm.energy.weapon.get(weapon) ?? 0
      if (withSets) x[ER] -= mm.energy.sets
      const off = c * N
      for (let j = 0; j < n; j++)
        out[off + j] = withSets ? (extra * w[j]) / mm.setNorm[j] : extra * w[j]
      // set bonuses
      for (let s = 0; withSets && s < 5; s++) {
        const i = pieces[s]
        if (i < 0) continue
        const set = setOf[i]
        let k = 0
        let before = false
        for (let s2 = 0; s2 < 5; s2++)
          if (pieces[s2] >= 0 && setOf[pieces[s2]] === set) {
            if (s2 < s) before = true
            k++
          }
        if (before || k < 2) continue
        const r = k >= 4 ? four[c] : two[c]
        for (let j = 0; j < n; j++) out[off + j] *= r[set * N + j]
        x[ER] += (k >= 4 ? energy4 : energy2)[c][set]
      }
      for (const f of mm.factors) out[off + f.of] *= at(f.c, x[f.dim])
      for (const f of mm.crits)
        out[off + f.of] *= at(f.flat, x[CR]) + at(f.perCd, x[CR]) * x[CD]
      if (below) out[N * N + c] = below[c]({ weapon, pieces })
      return x[ER]
    }
    const total = (g: Float64Array) => {
      let t = 0
      for (let j = 0; j < n; j++) {
        let r = m.dps[j]
        for (let c = 0; c < n; c++) r *= g[c * N + j]
        t += r
      }
      // below a minimum: allowed on the way, but never worth it
      if (below)
        for (let c = 0; c < n; c++)
          if (g[N * N + c] > 0) t /= 1.02 + 4 * g[N * N + c]
      return t
    }
    const missing = (g: Float64Array) => {
      let t = 0
      if (below) for (let c = 0; c < n; c++) t += g[N * N + c]
      return t
    }
    let closest = { missing: Number.POSITIVE_INFINITY, members: [] as number[] }

    // candidate pieces per member and slot, best stats first (one piece changed
    // in the centre, set bonuses left out: one piece alone cannot show them)
    const g0 = new Float64Array(CELLS_G)
    center.forEach((l, c) => evalMember(c, l.pieces, l.weapon, g0, false))
    const tmp = new Float64Array(CELLS_G)
    const base0 = total(g0)
    /** log of the team's DPS ratio when member c wears this one piece instead */
    const gain = members.map(() => new Float64Array(P))
    const ranked = center.map((l, c) =>
      bySlot.map((list, s) => {
        const keep = l.pieces.slice()
        for (const i of list) {
          tmp.set(g0)
          keep[s] = i
          evalMember(c, keep, l.weapon, tmp, false)
          gain[c][i] = Math.log(total(tmp) / base0)
        }
        return list.slice().sort((a, b) => gain[c][b] - gain[c][a])
      })
    )
    const rankOf = ranked.map((slots) => {
      const r = new Int32Array(P)
      for (const l of slots) l.forEach((i, k) => (r[i] = k))
      return r
    })
    const rankedSet = members.map((c) => {
      const r = new Map<number, number[][]>()
      for (const [s, slots] of bySet)
        r.set(
          s,
          slots.map((l) =>
            l.slice().sort((a, b) => rankOf[c][a] - rankOf[c][b])
          )
        )
      return r
    })
    const worth = (c: number, k: 2 | 4) =>
      [...(k === 4 ? m.members[c].four : m.members[c].two)]
        .filter(([s]) => canWear(c, s, k))
        .map(([s, v]) => [s, sum(v.map((y, j) => y * m.dps[j]))] as const)
        .filter(([, v]) => p.sets?.[c] || v > sum(m.dps) * 1.0005)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 14)
        .map(([s]) => s)
    /** the team's DPS ratio, from the ratios of the members */
    const share = (v: number[]) =>
      sum(v.map((y, j) => y * m.dps[j])) / (sum(m.dps) || 1)
    /**
     * the most promising set combinations of one member with their best pieces,
     * as if every piece counted on its own
     */
    function combinations(c: number, count: number) {
      const list: { v: number; sets: Fixed['sets']; wear: number[] }[] = []
      const any = ranked[c].map((l) => l[0] ?? -1)
      const G = (i: number) => (i < 0 ? 0 : gain[c][i])
      const consider = (sets: Fixed['sets'], bonus: number, of: number[]) => {
        // of[slot]: set this slot has to have, -1 = any
        const wear = of.map((set, s) =>
          set < 0 ? any[s] : (rankedSet[c].get(set)![s][0] ?? -2)
        )
        if (wear.includes(-2)) return undefined
        return { v: Math.log(bonus) + sum(wear.map(G)), sets, wear }
      }
      const best = (of: (ReturnType<typeof consider> | undefined)[]) => {
        const l = of.filter((q) => q !== undefined)
        if (l.length) list.push(l.reduce((a, b) => (b.v > a.v ? b : a)))
      }
      const slots = [0, 1, 2, 3, 4]
      const pairs = slots.flatMap((a) =>
        slots.filter((b) => b > a).map((b) => [a, b])
      )
      const r4 = m.members[c].four
      const r2 = m.members[c].two
      for (const [set, v] of r4)
        best(
          slots.map((off) =>
            consider(
              [[set, 4]],
              share(v),
              slots.map((s) => (s === off ? -1 : set))
            )
          )
        )
      const sets2 = [...r2]
      sets2.forEach(([a, va], i) => {
        best(
          pairs.map((q) =>
            consider(
              [[a, 2]],
              share(va),
              slots.map((s) => (q.includes(s) ? a : -1))
            )
          )
        )
        for (const [b, vb] of sets2.slice(i + 1))
          best(
            pairs.flatMap((q) =>
              pairs
                .filter((o) => !o.some((s) => q.includes(s)))
                .map((o) =>
                  consider(
                    [
                      [a, 2],
                      [b, 2],
                    ],
                    share(va) * share(vb),
                    slots.map((s) =>
                      q.includes(s) ? a : o.includes(s) ? b : -1
                    )
                  )
                )
            )
          )
      })
      return list
        .filter(
          (q) =>
            !setsMissing(p.pieces, p.sets?.[c], { weapon: 0, pieces: q.wear })
        )
        .sort((x, y) => y.v - x.v)
        .slice(0, count)
        .map((q) => [q.sets, q.wear] as const)
    }
    const good4 = members.map((c) => worth(c, 4))
    const good2 = members.map((c) => worth(c, 2))

    interface Found {
      team: Team
      v: number
    }
    const styles = new Map<string, Found>()
    const styleHash = (pcs: number[][], wps: number[]) => {
      let h = ''
      for (let c = 0; c < n; c++) {
        h += `|${wps[c]}`
        const a = pcs[c]
        for (let s = 0; s < 5; s++) {
          if (a[s] < 0) continue
          let k = 0
          let firstOne = true
          for (let q = 0; q < 5; q++)
            if (a[q] >= 0 && setOf[a[q]] === setOf[a[s]]) {
              if (q < s) firstOne = false
              k++
            }
          if (firstOne && k >= 2) h += `,${setOf[a[s]]}x${k >= 4 ? 4 : 2}`
        }
      }
      return h
    }

    const pieces = center.map((l) => l.pieces.slice())
    const weapons = center.map((l) => l.weapon)
    const user = new Int8Array(P).fill(-1)
    const g = new Float64Array(CELLS_G)
    const load = (t: Team) => {
      user.fill(-1)
      t.forEach((l, c) => {
        weapons[c] = l.weapon
        l.pieces.forEach((i, s) => {
          pieces[c][s] = i
          if (i >= 0) user[i] = c
        })
        evalMember(c, pieces[c], weapons[c], g)
      })
      return total(g)
    }
    let cur = load(center)
    let bestV = missing(g) ? 0 : cur
    // undo information of one move: [member, slot, old piece]
    const undo: number[] = []
    const put = (c: number, s: number, i: number) => {
      const old = pieces[c][s]
      if (old === i) return
      const other = user[i]
      if (other >= 0) {
        // the piece is on another member: they swap
        undo.push(other, s, i)
        pieces[other][s] = old
        if (old >= 0) user[old] = other
      } else if (old >= 0) user[old] = -1
      undo.push(c, s, old)
      pieces[c][s] = i
      user[i] = c
    }
    const revert = () => {
      // set all touched slots back, then the users
      for (let k = undo.length - 3; k >= 0; k -= 3)
        if (pieces[undo[k]][undo[k + 1]] >= 0)
          user[pieces[undo[k]][undo[k + 1]]] = -1
      for (let k = undo.length - 3; k >= 0; k -= 3)
        pieces[undo[k]][undo[k + 1]] = undo[k + 2]
      for (let k = undo.length - 3; k >= 0; k -= 3) {
        const i = pieces[undo[k]][undo[k + 1]]
        if (i >= 0) user[i] = undo[k]
      }
    }
    const pick = (l: number[]) => {
      // mostly from the top of the list
      const k = l.length
      const r = rnd()
      return l[Math.min(k - 1, Math.floor((r < 0.8 ? 30 : k) * rnd() * rnd()))]
    }
    const g2 = new Float64Array(CELLS_G)
    /** what one member has to keep while everything else is searched */
    interface Fixed {
      c: number
      sets: [set: number, count: number][]
      weapon?: number
      /** sets it must not wear four pieces of */
      not?: number[]
    }
    const worn = (c: number, set: number) => {
      let k = 0
      for (const i of pieces[c]) if (i >= 0 && setOf[i] === set) k++
      return k
    }
    const keeps = ({ c, sets, weapon, not }: Fixed) =>
      (weapon === undefined || weapons[c] === weapon) &&
      sets.every(([set, count]) => worn(c, set) >= count) &&
      !not?.some((set) => worn(c, set) > 3)
    let last = performance.now()
    /** simulated annealing from the loaded team; returns the best team it saw */
    async function anneal(steps: number, hot: number, fixed?: Fixed[]) {
      let found: Found | undefined
      for (let k = 0; k < steps; k++) {
        if ((k & 2047) === 0 && performance.now() - last > 14) {
          await pause()
          last = performance.now()
          if (stopped()) break
        }
        const T = hot * (0.0002 / hot) ** (k / steps)
        undo.length = 0
        const c = (rnd() * n) | 0
        let wOld = -1
        let wC2 = -1
        const kind = rnd()
        if (kind < 0.82) {
          const s = (rnd() * 5) | 0
          const l = ranked[c][s]
          if (!l.length) continue
          put(c, s, pick(l))
        } else if (kind < 0.92 && good4[c].length) {
          // a whole four-piece set, one slot stays
          const set = good4[c][(rnd() * rnd() * good4[c].length) | 0]
          const l = rankedSet[c].get(set)!
          const off = (rnd() * 5) | 0
          for (let s = 0; s < 5; s++)
            if (s !== off && l[s].length)
              put(c, s, l[s][(rnd() * rnd() * Math.min(6, l[s].length)) | 0])
        } else if (kind < 0.97 && good2[c].length) {
          const set = good2[c][(rnd() * rnd() * good2[c].length) | 0]
          const l = rankedSet[c].get(set)!
          let left = 2
          const from = (rnd() * 5) | 0
          for (let q = 0; q < 5 && left; q++) {
            const s = (from + q) % 5
            if (!l[s].length) continue
            put(c, s, l[s][(rnd() * rnd() * Math.min(6, l[s].length)) | 0])
            left--
          }
        } else if (arms[c].length > 1) {
          const w = arms[c][(rnd() * arms[c].length) | 0]
          if (w === weapons[c]) continue
          wC2 = weapons.indexOf(w)
          // another member may take the old one only if it fits
          if (wC2 >= 0 && !arms[wC2].includes(weapons[c])) continue
          wOld = weapons[c]
          weapons[c] = w
          if (wC2 >= 0) weapons[wC2] = wOld
        } else continue
        if (!undo.length && wOld < 0) continue
        let v = -1
        if (!fixed || fixed.every(keeps)) {
          g2.set(g)
          let mask = 0
          for (let q = 0; q < undo.length; q += 3) mask |= 1 << undo[q]
          if (wOld >= 0) mask |= (1 << c) | (wC2 >= 0 ? 1 << wC2 : 0)
          for (let q = 0; q < n; q++)
            if (mask & (1 << q)) evalMember(q, pieces[q], weapons[q], g2)
          v = total(g2)
        }
        if (v >= 0 && (v >= cur || rnd() < Math.exp((v / cur - 1) / T))) {
          cur = v
          g.set(g2)
          const lack = missing(g2)
          if (lack > 0) {
            if (lack < closest.missing)
              closest = {
                missing: lack,
                members: members.filter((q) => g2[N * N + q] > 0),
              }
          } else if (fixed) {
            if (!found || v > found.v) found = snapshot(v, found)
          } else if (v > bestV * 0.94) {
            const h = styleHash(pieces, weapons)
            const f = styles.get(h)
            if (!f || v > f.v) styles.set(h, snapshot(v, f))
            if (v > bestV) bestV = v
          }
        } else {
          revert()
          if (wOld >= 0) {
            const now = weapons[c]
            weapons[c] = wOld
            if (wC2 >= 0) weapons[wC2] = now
          }
        }
      }
      return found
    }
    /** the current team, written over `old` if there is one */
    const snapshot = (v: number, old?: Found): Found => {
      if (!old)
        return {
          v,
          team: pieces.map((a, q) => ({
            weapon: weapons[q],
            pieces: a.slice(),
          })),
        }
      old.v = v
      old.team.forEach((l, q) => {
        l.weapon = weapons[q]
        for (let s = 0; s < 5; s++) l.pieces[s] = pieces[q][s]
      })
      return old
    }
    /**
     * Loadouts of one member while the others keep theirs, by annealing over
     * this member's pieces (and weapon) only: the best ones, the best for more
     * and more Energy Recharge, and the best of every set combination. The
     * measurements miss a burst that is late once in many rotations, and set
     * bonuses are only good to a few percent: the simulator decides.
     */
    async function alone(c: number): Promise<Found[]> {
      const seen = new Map<string, { v: number; er: number }>()
      const steps = Math.round(9000 * effort)
      const own = pieces[c]
      const change = (s: number, l: number[]) => {
        const i = l[Math.floor(rnd() * rnd() * Math.min(l.length, 25))]
        if (i !== undefined && user[i] < 0) put(c, s, i)
      }
      for (const liking of [0, 0.03, 0.08]) {
        cur = load(center) * (1 + liking * evalMember(c, own, weapons[c], g))
        for (let k = 0; k < steps; k++) {
          if ((k & 2047) === 0 && performance.now() - last > 14) {
            await pause()
            last = performance.now()
            if (stopped()) return []
          }
          const T = 0.01 * 0.02 ** (k / steps)
          undo.length = 0
          const wOld = weapons[c]
          const kind = rnd()
          const l4 = kind < 0.95 ? good4[c] : good2[c]
          if (kind < 0.9 || !l4.length) {
            // one or two slots
            for (let q = kind < 0.6 ? 1 : 2; q; q--) {
              const s = (rnd() * 5) | 0
              change(s, ranked[c][s])
            }
          } else {
            const l = rankedSet[c].get(l4[(rnd() * rnd() * l4.length) | 0])!
            const from = (rnd() * 5) | 0
            for (let q = 0; q < (l4 === good4[c] ? 4 : 2); q++)
              change((from + q) % 5, l[(from + q) % 5])
          }
          if (arms[c].length > 1 && rnd() < 0.05) {
            const w = arms[c][(rnd() * arms[c].length) | 0]
            if (!weapons.includes(w)) weapons[c] = w
          }
          if (!undo.length && weapons[c] === wOld) continue
          g2.set(g)
          const er = evalMember(c, own, weapons[c], g2)
          const v = total(g2)
          const liked = v * (1 + liking * er)
          if (liked >= cur || rnd() < Math.exp((liked / cur - 1) / T)) {
            cur = liked
            g.set(g2)
            if (!missing(g2)) seen.set(`${weapons[c]},${own.join()}`, { v, er })
          } else {
            revert()
            weapons[c] = wOld
          }
        }
      }
      const list = [...seen]
        .map(([key, q]) => {
          const [weapon, ...wear] = key.split(',').map(Number)
          return { ...q, own: { weapon, pieces: wear } }
        })
        .sort((a, b) => b.v - a.v)
      const out = list.slice(0, 8)
      const setsOf = (q: (typeof list)[number]) =>
        simMember(p, q.own).sets.join()
      let most = Math.max(...out.map((q) => q.er))
      const sets = new Set(out.map(setsOf))
      for (const q of list) {
        const loss = 1 - q.v / list[0].v
        if (loss > 0.04 || out.length >= 24) break
        if (loss < 0.02 && q.er >= most + 0.02) most = q.er
        else if (sets.has(setsOf(q))) continue
        sets.add(setsOf(q))
        out.push(q)
      }
      return out.map(({ v, own }) => {
        const team = copyTeam(center)
        team[c] = own
        return { v, team }
      })
    }

    for (let r = 0; steps && r < 3 && !stopped(); r++) {
      cur = load(center)
      await anneal(steps, r === 0 ? 0.012 : 0.05)
    }
    // The measured set bonuses are only good to a few percent, so the promising
    // sets and weapons of every member get a team of their own to be simulated.
    const others: Found[] = []
    for (let c = 0; steps && c < n && !stopped(); c++) {
      for (const [sets, wear] of combinations(c, 10)) {
        load(center)
        undo.length = 0
        for (const i of wear) if (i >= 0) put(c, p.pieces[i].slot, i)
        cur = load(
          pieces.map((a, q) => ({ weapon: weapons[q], pieces: a.slice() }))
        )
        const f = await anneal(steps >> 4, 0.01, [{ c, sets }])
        if (f) others.push(f)
      }
      const ways = arms[c]
        .filter((w) => w !== center[c].weapon)
        .map((w) => ({ w, v: share(m.members[c].weapon.get(w) ?? ONES) }))
        .sort((a, b) => b.v - a.v)
      for (const { w } of ways.slice(0, 5)) {
        const t = copyTeam(center)
        const o = t.findIndex((l) => l.weapon === w)
        if (o >= 0) {
          if (!arms[o].includes(t[c].weapon)) continue
          t[o].weapon = t[c].weapon
        }
        t[c].weapon = w
        cur = load(t)
        const f = await anneal(steps >> 4, 0.01, [{ c, sets: [], weapon: w }])
        if (f) others.push(f)
      }
    }
    // A bonus for the whole team (Deepwood, Silken Moon) counts once, so the
    // measurements see nothing in a second wearer and never hand it over. Every
    // other way to share out the four-piece sets of the team gets its chance;
    // who ends up without one is free to wear anything.
    const owned = center.map(
      (l) => simMember(p, l).sets.find(([, k]) => k === 4)?.[0]
    )
    const shared: Found[] = []
    const wearers = members.filter((c) => owned[c] !== undefined)
    const ways = (k: number, who: number[]): number[][] =>
      k === wearers.length
        ? [who]
        : members.flatMap((c) =>
            who.includes(c) || !canWear(c, owned[wearers[k]]!, 4)
              ? []
              : ways(k + 1, [...who, c])
          )
    for (const who of steps ? ways(0, []) : []) {
      if (stopped()) break
      if (who.every((c, k) => owned[c] === owned[wearers[k]])) continue
      const t = copyTeam(center)
      const fixed: Fixed[] = who.map((c, k) => {
        t[c].pieces = center[wearers[k]].pieces.slice()
        return { c, sets: [[owned[wearers[k]]!, 4]] }
      })
      load(t.map((l, c) => (who.includes(c) ? l : { ...l, pieces: NONE })))
      undo.length = 0
      for (const c of members) {
        if (who.includes(c)) continue
        // the measurements would give it a set again that now does nothing
        fixed.push({ c, sets: [], not: owned.filter((x) => x !== undefined) })
        const wear = combinations(c, 12).find(
          ([sets]) => !sets.some(([x]) => owned.includes(x))
        )?.[1]
        for (let q = 0; q < 5; q++) {
          // pieces nobody has: first those of the sets, then any
          const i = [wear?.[q] ?? -1, ...ranked[c][q]].find(
            (x) => x >= 0 && user[x] < 0
          )
          if (i !== undefined) put(c, q, i)
        }
      }
      cur = load(
        pieces.map((x, q) => ({ weapon: weapons[q], pieces: x.slice() }))
      )
      const f = await anneal(steps >> 4, 0.01, fixed)
      if (f) shared.push(f)
    }
    const top = [...styles.values()].sort((a, b) => b.v - a.v)
    // close variants of the best ones: one piece or weapon different
    const near: Found[] = []
    for (const f of steps ? top.slice(0, 3) : [{ team: center, v: 0 }]) {
      load(f.team)
      const consider = (mask: number) => {
        g2.set(g)
        for (let q = 0; q < n; q++)
          if (mask & (1 << q)) evalMember(q, pieces[q], weapons[q], g2)
        const v = total(g2)
        if (v > f.v * 0.99 && !missing(g2))
          near.push({
            v,
            team: pieces.map((a, q) => ({
              weapon: weapons[q],
              pieces: a.slice(),
            })),
          })
      }
      for (let c = 0; c < n; c++) {
        for (let s = 0; s < 5; s++)
          for (const i of steps ? ranked[c][s].slice(0, 40) : ranked[c][s]) {
            undo.length = 0
            put(c, s, i)
            if (!undo.length) continue
            let mask = 0
            for (let q = 0; q < undo.length; q += 3) mask |= 1 << undo[q]
            consider(mask)
            revert()
          }
        const own = weapons[c]
        for (const w of arms[c]) {
          const other = weapons.indexOf(w)
          if (other >= 0 && (other === c || !arms[other].includes(own)))
            continue
          weapons[c] = w
          if (other >= 0) weapons[other] = own
          consider((1 << c) | (other >= 0 ? 1 << other : 0))
          weapons[c] = own
          if (other >= 0) weapons[other] = w
        }
      }
    }
    near.sort((a, b) => b.v - a.v)
    const solo: Found[] = []
    if (!steps) for (const c of members) solo.push(...(await alone(c)))
    return {
      styles: top,
      others,
      shared,
      near,
      solo,
      unmet:
        top.length || others.length || shared.length ? [] : closest.members,
    }
  }

  // ---- 3. compare --------------------------------------------------------
  interface Rated {
    team: Team
    dps: number
  }
  /** simulates the teams with this many seeds; returns the best `keep` */
  async function rate(
    teams: Team[],
    seeds: Panel,
    keep: number
  ): Promise<Rated[]> {
    const seen = new Set<string>()
    const list = teams.filter((t) => {
      const k = teamKey(t)
      return !seen.has(k) && !!seen.add(k)
    })
    const out = await Promise.all(
      list.map(async (team) => ({ team, dps: await dpsOf(team, seeds) }))
    )
    return out.sort((a, b) => b.dps - a.dps).slice(0, keep)
  }
  const teamsOf = (l: Rated[]) => l.map((x) => x.team)
  /** the pieces and weapons in which `a` and `b` differ from `t`, together */
  function both(t: Team, a: Team, b: Team): Team | undefined {
    const out = copyTeam(a)
    b.forEach((l, c) => {
      if (l.weapon !== t[c].weapon) out[c].weapon = l.weapon
      l.pieces.forEach((i, s) => {
        if (i !== t[c].pieces[s]) out[c].pieces[s] = i
      })
    })
    return distinct(out) ? out : undefined
  }
  /**
   * Few seeds that tell what all of LAST would: from the worst one for this team
   * (a burst that is late) to the best, one of each group of similar seeds, with
   * small groups at the bad end.
   */
  function sample(team: Team, count: number): Panel {
    const { dps } = known.get(teamKey(team))!
    const sorted = seedsTo(LAST)
      .map(([s]) => s)
      .sort((a, b) => dps[a] - dps[b])
    const from = (i: number) => Math.round(LAST * (i / count) ** 2)
    return Array.from({ length: count }, (_, i) => i).flatMap((i): Panel => {
      const size = from(i + 1) - from(i)
      return size ? [[sorted[from(i) + (size >> 1)], size / LAST]] : []
    })
  }
  /**
   * changes one member at a time, or two things, as long as the simulator likes
   * it; `last`: with the precision of the final decision
   */
  async function polish(m: Model, team: Team, last = false) {
    const all = seedsTo(last ? LAST : FINAL)
    // from a team that misses a minimum, anything that reaches it is better
    let at = { team, dps: allowed(team) ? await dpsOf(team, all) : 0 }
    offer(at)
    for (let k = 0; k < 8 && !stopped(); k++) {
      const quick = last ? sample(at.team, 8) : seedsTo(2)
      const { near, solo } = await explore(m, at.team, k, 0)
      const one = await rate(
        near.slice(0, last ? 16 : 32).map((f) => f.team),
        quick,
        32
      )
      const two = one
        .slice(0, 7)
        .flatMap((a, i, l) =>
          l.slice(i + 1).map((b) => both(at.team, a.team, b.team))
        )
        .filter((t) => t !== undefined)
      const some = await rate(
        [...teamsOf(one), ...two, ...solo.map((f) => f.team)],
        quick,
        last ? 24 : 12
      )
      const few = await rate(
        teamsOf(some),
        last ? sample(at.team, 40) : seedsTo(8),
        last ? 6 : 4
      )
      const next = (await rate(teamsOf(few), all, 4)).find(
        (x) => x.dps > at.dps * 1.0002 && allowed(x.team)
      )
      if (!next) break
      at = next
      offer(at)
    }
  }

  // ---- rounds ------------------------------------------------------------
  const steps = Math.round(260000 * effort)
  const tried = new Set<string>()
  let unmet: number[] = []
  let center = neutral()
  async function explored(seed: number) {
    for (let r = 0, idle = 0; r < rounds && !stopped(); r++) {
      // most searches need two rounds: each one gets half of the bar that is left
      const at = (x: number) => report(0.7 * (1 - 0.5 ** r * (1 - x / 2)))
      const m = await measure(center)
      if (stopped()) break
      at(0.3)
      const found = await explore(m, center, (o.seed ?? 0) + seed + r, steps)
      at(0.5)
      unmet = found.unmet
      const teams = [
        ...found.others,
        ...found.styles.slice(0, 12),
        ...found.near.slice(0, 16),
      ].map((f) => f.team)
      if (distinct(center)) teams.push(center)
      if (!teams.length) break
      const before = bestDps
      tried.add(styleKey(p, center))
      const good = await rate(
        teamsOf(await rate(teams, seedsTo(2), 14)),
        seedsTo(8),
        14
      )
      // the best teams with different sets each get their chance, those that
      // miss a minimum (the current team may) only after the others
      const fits = new Set(good.filter((q) => allowed(q.team)))
      const styles = new Set<string>()
      const starts = [...fits, ...good.filter((q) => !fits.has(q))].filter(
        ({ team }) => {
          const k = styleKey(p, team)
          return !styles.has(k) && !!styles.add(k)
        }
      )
      // the measurements know little about these: the best ones always count
      const shared = await rate(
        teamsOf(
          await rate(
            found.shared.map((f) => f.team),
            seedsTo(2),
            8
          )
        ),
        seedsTo(8),
        2
      )
      const picked = [
        ...starts.slice(0, 3),
        ...shared.filter((q) => !tried.has(styleKey(p, q.team))),
      ]
      for (const [i, { team }] of picked.entries()) {
        if (stopped()) break
        await polish(m, team)
        at(0.5 + ((i + 1) / picked.length) * 0.45)
      }
      if (best && bestDps > before * 1.0005) {
        center = best
        idle = 0
        continue
      }
      // nothing better from here: measure around a good team with other sets
      const next = [...shared.slice(0, idle ? 0 : 1), ...starts].find(
        (q) => !tried.has(styleKey(p, q.team))
      )
      if (++idle > 2) break
      // the last one around the best team again: the annealing goes another way
      center = (idle < 2 && next?.team) || (best ?? center)
    }
  }
  async function search() {
    await explored(1)
    // the current team may be better than all of that: then go on from there
    if (startAllowed && startDps > bestDps && !stopped()) {
      best = start
      bestDps = startDps
      center = filled(start)
      await explored(1 + rounds)
    }
    if (best && !stopped()) await decide(best)
  }
  /** the last stage: the best teams so far again, with the seeds of LAST */
  async function decide(first: Team) {
    const good = [...known.values()]
      .filter((k) => k.dps[FINAL] !== undefined && allowed(k.team))
      .map(({ team, dps }) => ({ team, dps: mean(dps.slice(1, FINAL + 1)) }))
      .sort((a, b) => b.dps - a.dps)
      .slice(0, 10)
    const exact = await dpsOf(start, seedsTo(LAST))
    const [top] = await rate(
      // the current team, too: 32 seeds may have flattered the others
      [first, ...teamsOf(good), ...(startAllowed ? [start] : [])],
      seedsTo(LAST),
      1
    )
    startDps = exact
    best = top.team
    bestDps = top.dps
    // measured again after every improvement: the reactions change with the team
    for (let k = 0; k < 4 && !stopped(); k++) {
      report(1 - 0.3 * 0.5 ** k)
      const from: Team = best
      await polish(await measure(from), from, true)
      if (best === from) break
    }
  }
  try {
    await search()
  } catch (e) {
    // the engines are gone after a stop: what was found so far still counts
    if (!stopped()) throw e
  }
  if (startAllowed && startDps > bestDps) {
    best = start
    bestDps = startDps
  }
  report(1)
  return {
    start: startDps,
    best: bestDps,
    team: best,
    unmet: best ? [] : unmet.length ? unmet : lacking(center),
    runs,
  }
}
