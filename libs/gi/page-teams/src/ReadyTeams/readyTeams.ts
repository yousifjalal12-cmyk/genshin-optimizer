/**
 * Ready-made teams with their rotations (readyTeams_gen.json, loaded on demand).
 *
 * They come from the KQM gcsim database (https://db.kqm.gg). Each script was
 * replayed as Rotation tab steps, and only teams whose steps deal the damage of
 * the original script were kept. The gear is not part of a team: the Rotation
 * tab's optimizer fills it from the user's own artifacts and weapons.
 */
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase, LoadoutDatum } from '@genshin-optimizer/gi/db'

export interface ReadyTeam {
  /** entry in the KQM database; none = made for this app */
  id?: string
  /** main damage dealer first */
  team: CharacterKey[]
  /** constellations the rotation was written for */
  cons: number[]
  /** simulated team DPS with the gear of the database entry */
  dps: number
  /** times the steps are repeated */
  loops: number
  /** gcsim swap_delay */
  swap?: number
  /** the enemy cannot be frozen */
  boss?: boolean
  /** gcsim character params by position in the team */
  params?: Record<string, Record<string, number>>
  /** see `parseSteps` */
  steps: string
}

export const loadReadyTeams = () =>
  import('./readyTeams_gen.json').then(
    (m) => m.default as unknown as ReadyTeam[]
  )

export const readyTeamLink = (r: ReadyTeam) =>
  r.id && `https://db.kqm.gg/db/${r.id}`

const STEP =
  /^(\d)([a-z_]+)(?:\[([^\]]*)\])?(?:\*(\d+))?(\?)?(?:~(\d+))?(?:>(\w+))?$/
/**
 * Steps separated by spaces: position in the team, gcsim action, then
 * optionally `[params]`, `*repeat`, `?` (skip if not ready), `~cyclic hits`
 * and `>ending`. Returns RotationDoc steps.
 */
export function parseSteps(steps: string, teamCharIds: string[]) {
  return steps.split(' ').map((s, i) => {
    const m = STEP.exec(s)
    if (!m) throw new Error(`bad rotation step ${s}`)
    const [, c, action, params, repeat, skip, cyclic, ending] = m
    return {
      id: `s${i}`,
      teamCharId: teamCharIds[Number(c)],
      action,
      params: Object.fromEntries(
        (params?.split(',') ?? []).map((p) => {
          const [k, v] = p.split('=')
          return [k, Number(v)]
        })
      ),
      repeat: Number(repeat ?? 1),
      ...(skip && { skipIfNotReady: true }),
      ...(cyclic && { cyclic: Number(cyclic) }),
      ...(ending && { ending }),
    }
  })
}

/** the rotation of a ready team, for `team.rotation` */
export const readyRotation = (r: ReadyTeam, teamCharIds: string[]) => ({
  version: 3,
  steps: parseSteps(r.steps, teamCharIds),
  rotations: r.loops,
  iterations: 100,
  humanDelays: false,
  ...(r.swap && { swapDelay: r.swap }),
  enemyEnergy: true,
  seed: '1',
  enemy: r.boss ? 'boss' : 'normal',
  extra: Object.fromEntries(
    Object.entries(r.params ?? {}).map(([c, char]) => [
      teamCharIds[Number(c)],
      { char },
    ])
  ),
  optimizer: { weapons: true },
})

/** adds the team to the database, with the user's own loadouts where there are any */
export function addReadyTeam(
  database: ArtCharDatabase,
  r: ReadyTeam,
  name: string,
  description: string
): string {
  const teamCharIds = r.team.map((key) => {
    database.chars.getWithInitWeapon(key)
    return (
      database.teamChars.keys.find(
        (id) => database.teamChars.get(id)!.key === key
      ) ?? database.teamChars.new(key)
    )
  })
  return database.teams.new({
    name,
    description,
    loadoutData: teamCharIds.map(
      (teamCharId) => ({ teamCharId }) as LoadoutDatum
    ),
    rotation: readyRotation(r, teamCharIds),
  })
}
