/**
 * Turns the GO database and a team into the optimizer's input, and the
 * optimizer's teams into gcsim configs (same lines as the Run button).
 */
import { toDecimal } from '@genshin-optimizer/common/util'
import {
  type ArtifactSetKey,
  allArtifactSetKeys,
  allArtifactSlotKeys,
  type CharacterKey,
  charKeyToLocCharKey,
  type LocationCharacterKey,
} from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase, ICachedArtifact } from '@genshin-optimizer/gi/db'
import { getCharStat, getWeaponStat } from '@genshin-optimizer/gi/stats'
import { getMainStatValue } from '@genshin-optimizer/gi/util'
import {
  buildConfig,
  charLine,
  FIRST_LOOP,
  type GcTeam,
  isGcSet,
  isGcWeapon,
  norm,
  STAT_MAP,
  setLine,
  statsLine,
  weaponLine,
} from '../gcsim/config'
import type { OptimizerSettings, RotationDoc } from '../types'
import { type Loadout, type Problem, type SimMember, STATS } from './search'

export interface TeamProblem {
  problem: Problem
  /** ids behind the optimizer's indices */
  artifactIds: string[]
  weaponIds: string[]
  /** how many things of the kept teams a member takes; undefined = no team is kept */
  takes?: (member: number, l: Loadout) => number
  /** config of a team without its actions */
  header: (team: SimMember[]) => string
  /** the rotation for these weapons: `+params` set for a weapon don't fit another one */
  docFor: (doc: RotationDoc, weapons: number[]) => RotationDoc
  /** config of the team as it is now, with actions */
  config: string
}
export interface ProblemOptions {
  /** also choose weapons */
  weapons: boolean
  /** GO teams whose artifacts and weapons stay with their characters */
  keepTeams: string[]
  /** by team member id: sets the character has to wear */
  sets?: OptimizerSettings['sets']
}

const GO_KEYS = STATS.map(
  (s) => Object.entries(STAT_MAP).find(([, gc]) => gc === s)![0]
)
const statsOf = (a: ICachedArtifact) => {
  const v = artifactValues(a)
  return GO_KEYS.map((k) => v[k] ?? 0)
}
/** GO's values of an artifact (`dataObjForArtifact`): stats by GO key, 1 for its set */
export function artifactValues(art: ICachedArtifact): Record<string, number> {
  const v: Record<string, number> = {
    [art.setKey]: 1,
    [art.mainStatKey]: getMainStatValue(art.mainStatKey, art.rarity, art.level),
  }
  for (const s of art.substats)
    if (s.key) v[s.key] = (v[s.key] ?? 0) + toDecimal(s.accurateValue, s.key)
  return v
}

/** ids of the artifacts and weapons the teams use right now -> who uses them */
function gearOf(database: ArtCharDatabase, teamIds: string[]) {
  const users = new Map<string, Set<LocationCharacterKey>>()
  for (const teamId of teamIds)
    for (const ld of database.teams.get(teamId)?.loadoutData ?? []) {
      const key = ld && database.teamChars.get(ld.teamCharId)?.key
      if (!key) continue
      for (const id of [
        ...Object.values(database.teams.getLoadoutArtifactIds(ld)),
        database.teams.getLoadoutWeaponId(ld),
      ])
        if (id)
          users.set(
            id,
            (users.get(id) ?? new Set()).add(charKeyToLocCharKey(key))
          )
    }
  return users
}

export function teamProblem(
  database: ArtCharDatabase,
  teamId: string,
  doc: RotationDoc,
  gcTeam: GcTeam,
  options: ProblemOptions
): TeamProblem {
  const members = gcTeam.members
  // a theorycraft build is made of no real pieces: start from what the character wears
  const loadouts = members.map((m) => {
    const l = database.teams.getLoadoutDatum(teamId, m.teamCharId)!
    return l.buildType === 'tc' ? { ...l, buildType: 'equipped' as const } : l
  })
  const charLines = members.map((m) =>
    charLine(m.gc, database.chars.get(m.key)!)
  )
  const kept = gearOf(database, options.keepTeams)
  /** a character may wear the same things in both teams, nobody else may */
  const free = (id: string, key: CharacterKey) =>
    [...(kept.get(id) ?? [])].every((k) => k === charKeyToLocCharKey(key))
  const teamLocs = new Set<string>(
    members.map((m) => charKeyToLocCharKey(m.key))
  )

  // a set gcsim does not know has no bonus there, its pieces still count
  const owned = new Set(database.arts.values.map((a) => a.setKey))
  const sets = allArtifactSetKeys.filter((s) => owned.has(s))
  const own = new Set(
    loadouts.flatMap((l) =>
      Object.values(database.teams.getLoadoutArtifactIds(l))
    )
  )
  const arts = database.arts.values.filter(
    (a) => own.has(a.id) || members.some((m) => free(a.id, m.key))
  )
  const artifactIds = arts.map((a) => a.id)
  const index = new Map(artifactIds.map((id, i) => [id, i]))

  // the best ones first; the order must not depend on who uses which weapon now,
  // or the search would end differently (only equal ones: those of the team first)
  const inUse = new Set(
    loadouts.map((l) => database.teams.getLoadoutWeaponId(l))
  )
  const allWeapons = database.weapons.values
    .map((w) => ({ w, rarity: getWeaponStat(w.key).rarity }))
    .sort(
      (a, b) =>
        b.rarity - a.rarity ||
        b.w.level - a.w.level ||
        b.w.refinement - a.w.refinement ||
        a.w.key.localeCompare(b.w.key) ||
        +inUse.has(b.w.id) - +inUse.has(a.w.id)
    )
    .map(({ w }) => w)
  const weaponIds: string[] = options.weapons ? allWeapons.map((w) => w.id) : []
  const lines: string[][] = [] // [member][weapon]
  const types = members.map((m) => getCharStat(m.key).weaponType)
  const weapons = members.map((m, c) => {
    const type = types[c]
    const current = database.teams.getLoadoutWeaponId(loadouts[c])
    const list = options.weapons
      ? allWeapons.filter(
          (w) =>
            getWeaponStat(w.key).weaponType === type &&
            isGcWeapon(w.key) &&
            free(w.id, m.key)
        )
      : []
    // of equal weapons (key, level, refinement) as many as the team can carry
    const copies = new Map<string, number>()
    const ids = [
      current ?? '',
      ...list
        .filter((w) => {
          const line = weaponLine(m.gc, w)
          const n = (copies.get(line) ?? 0) + 1
          copies.set(line, n)
          return n <= types.filter((x) => x === type).length
        })
        .map((w) => w.id)
        .filter((id) => id !== current),
    ]
    return ids.map((id) => {
      let i = weaponIds.indexOf(id)
      if (i < 0 || !id) i = weaponIds.push(id) - 1
      const w = database.weapons.get(id)
      ;(lines[c] ??= [])[i] = w ? weaponLine(m.gc, w) : m.lines!.weapon
      return i
    })
  })

  const setsOf = (keys: ArtifactSetKey[] = []) =>
    keys.map((k) => sets.indexOf(k))
  const wishes = members.map((m) => {
    const { four = [], two = [] } = options.sets?.[m.teamCharId] ?? {}
    return four.length || two.length
      ? { four: setsOf(four), two: setsOf(two) }
      : undefined
  })

  const docFor = (d: RotationDoc, weapons: number[]): RotationDoc => {
    const extra = { ...d.extra }
    members.forEach((m, c) => {
      const w = database.weapons.get(weaponIds[weapons[c]])
      if (extra[m.teamCharId]?.weapon && w && norm(w.key) !== m.weapon)
        extra[m.teamCharId] = { ...extra[m.teamCharId], weapon: undefined }
    })
    return { ...d, extra }
  }
  const takes = (c: number, { weapon, pieces }: Loadout) => {
    let n = 0
    for (const i of pieces)
      if (i >= 0 && !free(artifactIds[i], members[c].key)) n++
    // without a choice of weapons everyone keeps the current one
    return options.weapons && !free(weaponIds[weapon], members[c].key)
      ? n + 1
      : n
  }
  return {
    takes: kept.size ? takes : undefined,
    problem: {
      pieces: arts.map((a) => ({
        slot: allArtifactSlotKeys.indexOf(a.slotKey),
        set: sets.indexOf(a.setKey),
        stats: statsOf(a),
        taken: !!a.location && !teamLocs.has(a.location),
      })),
      weapons,
      sets: wishes.some((w) => w) ? wishes : undefined,
      start: loadouts.map((l) => {
        const ids = database.teams.getLoadoutArtifactIds(l)
        return allArtifactSlotKeys.map((s) => index.get(ids[s] ?? '') ?? -1)
      }),
    },
    artifactIds,
    weaponIds,
    docFor,
    config: buildConfig(doc, gcTeam),
    header: (team) =>
      buildConfig(
        docFor(
          doc,
          team.map((s) => s.weapon)
        ),
        {
          ...gcTeam,
          members: members.map((m, c) => {
            const s = team[c]
            return {
              ...m,
              lines: {
                char: charLines[c],
                weapon: lines[c][s.weapon],
                sets: s.sets
                  .filter(([set]) => isGcSet(sets[set]))
                  .map(([set, n]) => setLine(m.gc, sets[set], n)),
                stats: statsLine(m.gc, (k) => s.stats[GO_KEYS.indexOf(k)]),
              },
            }
          }),
        }
      ).split(FIRST_LOOP)[0],
  }
}
