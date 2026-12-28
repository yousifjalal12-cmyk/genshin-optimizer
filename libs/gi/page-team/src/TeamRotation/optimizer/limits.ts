/**
 * What the team optimizer has to respect: gear of the kept teams, and minimum
 * stats per member. The minimums are the "stat constraints" of each character's
 * Optimize tab (`optConfig.statFilters`) and are evaluated with GO's own
 * formulas, like that tab does.
 */
import type { GenderKey } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase, StatFilters } from '@genshin-optimizer/gi/db'
import { getTeamData, statFilterToNumNode } from '@genshin-optimizer/gi/ui'
import { type UIData, uiDataForTeam } from '@genshin-optimizer/gi/uidata'
import {
  type Data,
  dynamicData,
  mergeData,
  optimize,
  precompute,
} from '@genshin-optimizer/gi/wr'
import type { GcMember } from '../gcsim/config'
import { artifactValues, type TeamProblem } from './problem'
import type { Loadout, Problem, Team } from './search'

export const activeFilters = (f: StatFilters | undefined): StatFilters =>
  Object.fromEntries(
    Object.entries(f ?? {})
      .map(([k, l]) => [k, l.filter((s) => !s.disabled)] as const)
      .filter(([, l]) => l.length)
  )

export function filtersOf(
  database: ArtCharDatabase,
  teamCharId: string
): StatFilters | undefined {
  const id = database.teamChars.get(teamCharId)?.optConfigId
  return id ? database.optConfigs.get(id)?.statFilters : undefined
}

type Ids = Pick<TeamProblem, 'artifactIds' | 'weaponIds'>

/** GO's data of one member wearing a loadout */
const loadoutData = (
  database: ArtCharDatabase,
  teamId: string,
  { teamCharId, key }: GcMember,
  { artifactIds, weaponIds }: Ids,
  { weapon, pieces }: Loadout
): Data[] =>
  getTeamData(
    database,
    teamId,
    teamCharId,
    0,
    pieces.flatMap((i) => database.arts.get(artifactIds[i] ?? '') ?? []),
    database.weapons.get(weaponIds[weapon]),
    database.chars.get(key)
  )!.teamData[key]!

/** every member's stats as GO would show them for this team, by character key */
export function teamStats(
  database: ArtCharDatabase,
  teamId: string,
  gender: GenderKey,
  members: GcMember[],
  ids: Ids,
  team: Team
): Record<string, UIData> {
  const data = uiDataForTeam(
    Object.fromEntries(
      members.map((m, c) => [
        m.key,
        loadoutData(database, teamId, m, ids, team[c]),
      ])
    ),
    gender,
    database.teams.getActiveTeamChar(teamId)!.key
  )
  return Object.fromEntries(members.map((m) => [m.key, data[m.key]!.target]))
}

/** undefined when there is nothing to respect */
export function teamLimits(
  database: ArtCharDatabase,
  teamId: string,
  gender: GenderKey,
  members: GcMember[],
  ids: Ids & Pick<TeamProblem, 'takes'>
): Problem['limits'] {
  const { takes } = ids
  const minimums = minimumStats(database, teamId, gender, members, ids)
  if (!takes) return minimums
  return (team) => {
    const below = minimums?.(team)
    return team.map((_, c) => (l) => takes(c, l) + (below?.[c](l) ?? 0))
  }
}

function minimumStats(
  database: ArtCharDatabase,
  teamId: string,
  gender: GenderKey,
  members: GcMember[],
  ids: Ids
): Problem['limits'] {
  const filters = members.map((m) =>
    activeFilters(filtersOf(database, m.teamCharId))
  )
  if (!filters.some((f) => Object.keys(f).length)) return undefined
  const activeKey = database.teams.getActiveTeamChar(teamId)!.key
  const none = { values: {} as Record<string, number> }
  const values = ids.artifactIds.map((id) => ({
    values: artifactValues(database.arts.get(id)!),
  }))
  const dataOf = (c: number, l: Loadout) =>
    loadoutData(database, teamId, members[c], ids, l)
  return (team: Team) => {
    let others: Data[][]
    return members.map((m, c) => {
      if (!Object.keys(filters[c]).length) return () => 0
      const compile = (weapon: number) => {
        others ??= team.map((l, i) => dataOf(i, l))
        const teamData = Object.fromEntries(
          members.map((o, i) => [
            o.key,
            i === c ? dataOf(c, { weapon, pieces: [] }) : others[i],
          ])
        )
        const data = uiDataForTeam(teamData, gender, activeKey)[m.key]!.target
          .data[0]
        Object.assign(data, mergeData([data, dynamicData])) // artifacts stay variable
        const wanted = statFilterToNumNode(data, filters[c])
        const stats = precompute(
          optimize(
            wanted.map((x) => x.value),
            data,
            ({ path: [p] }) => p !== 'dyn'
          ),
          {},
          (f) => f.path[1],
          5
        )
        const min = wanted.map((x) => x.minimum)
        return ({ pieces: p }: Loadout) => {
          const v = stats([
            values[p[0]] ?? none,
            values[p[1]] ?? none,
            values[p[2]] ?? none,
            values[p[3]] ?? none,
            values[p[4]] ?? none,
          ])
          let below = 0
          for (let i = 0; i < min.length; i++)
            if (v[i] < min[i] - 1e-9)
              below += (min[i] - v[i]) / Math.max(1e-9, Math.abs(min[i]))
          return below
        }
      }
      const byWeapon = new Map<number, (l: Loadout) => number>()
      return (l: Loadout) => {
        let f = byWeapon.get(l.weapon)
        if (!f) {
          f = compile(l.weapon)
          byWeapon.set(l.weapon, f)
        }
        return f(l)
      }
    })
  }
}
