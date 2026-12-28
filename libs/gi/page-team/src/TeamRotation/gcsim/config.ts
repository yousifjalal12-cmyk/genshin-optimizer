/**
 * Converts the GO team (characters, builds, weapons, artifacts, enemy) into a
 * gcsim configuration (https://docs.gcsim.app). Key names follow gcsim's
 * own GOOD importer: GO keys lower-cased without punctuation.
 */
import type { CharacterKey, GenderKey } from '@genshin-optimizer/gi/consts'
import { allArtifactSetKeys } from '@genshin-optimizer/gi/consts'
import type {
  ArtCharDatabase,
  ICachedCharacter,
  ICachedWeapon,
} from '@genshin-optimizer/gi/db'
import { getCharEle } from '@genshin-optimizer/gi/stats'
import type { UIData } from '@genshin-optimizer/gi/uidata'
import { input } from '@genshin-optimizer/gi/wr'
import type { MemberParams, RotationDoc, RotStep } from '../types'
import catalog from './gcsimCatalog.json'
import {
  CYCLIC_MAX,
  CYCLIC_MIN,
  canSkipIfNotReady,
  chargeAllowedAfter,
  endingsFor,
  needsAttackBeforeCharge,
} from './presets'

export interface GcCharInfo {
  shortcuts: string[]
  actions: string[]
  params: Record<string, string[]>
  abilities: Record<
    string,
    { note: string | null; params: Record<string, string> }
  >
  frameSources: {
    count?: string
    count_credit?: string
    video?: string
    video_credit?: string
  }[]
}
export const GC_CATALOG = catalog as unknown as {
  source: string
  commit: string
  characters: Record<string, GcCharInfo>
  weapons: string[]
  sets: string[]
}

export interface GcMember {
  teamCharId: string
  key: CharacterKey
  /** gcsim character key */
  gc: string
  info?: GcCharInfo
  /** gcsim weapon key and set keys used in the config */
  weapon?: string
  sets?: string[]
  /** config lines of the member */
  lines?: GcLines
  problems: string[]
}
export interface GcLines {
  char: string
  weapon: string
  sets: string[]
  stats: string
}

/** GO key -> gcsim key */
export const norm = (k: string) => k.replace(/[^0-9a-z]/gi, '').toLowerCase()

export function gcsimCharKey(key: CharacterKey, gender: GenderKey) {
  if (key.startsWith('Traveler')) {
    const ele = getCharEle(key)
    return `${gender === 'F' ? 'lumine' : 'aether'}${ele}`
  }
  return norm(key)
}

const ASC_MAX = [20, 40, 50, 60, 70, 80, 90]
/** gcsim needs max level >= level; levels above 90 (up to 100) have no further ascension */
const maxLevelOf = (level: number, ascension: number) =>
  Math.max(level, ASC_MAX[ascension] ?? 90)

/** GO artifact stat key -> gcsim stat key (gcsim pkg/gcs/ast/keys.go StatKeys) */
export const STAT_MAP: Record<string, string> = {
  hp: 'hp',
  hp_: 'hp%',
  atk: 'atk',
  atk_: 'atk%',
  def: 'def',
  def_: 'def%',
  eleMas: 'em',
  enerRech_: 'er',
  critRate_: 'cr',
  critDMG_: 'cd',
  heal_: 'heal',
  physical_dmg_: 'phys%',
  anemo_dmg_: 'anemo%',
  geo_dmg_: 'geo%',
  electro_dmg_: 'electro%',
  hydro_dmg_: 'hydro%',
  pyro_dmg_: 'pyro%',
  cryo_dmg_: 'cryo%',
  dendro_dmg_: 'dendro%',
}

const fmtNum = (v: number) => Number(v.toFixed(6)).toString()

type WeaponLvl = Pick<
  ICachedWeapon,
  'key' | 'refinement' | 'level' | 'ascension'
>
export const isGcWeapon = (key: string) =>
  GC_CATALOG.weapons.includes(norm(key))
export const isGcSet = (key: string) => GC_CATALOG.sets.includes(norm(key))
export const charLine = (
  gc: string,
  c: Pick<ICachedCharacter, 'level' | 'ascension' | 'constellation' | 'talent'>
) =>
  `${gc} char lvl=${c.level}/${maxLevelOf(c.level, c.ascension)} cons=${c.constellation} talent=${c.talent.auto},${c.talent.skill},${c.talent.burst};`
export const weaponLine = (gc: string, w: WeaponLvl) =>
  `${gc} add weapon="${norm(w.key)}" refine=${w.refinement} lvl=${w.level}/${maxLevelOf(w.level, w.ascension)};`
export const setLine = (gc: string, set: string, n: number) =>
  `${gc} add set="${norm(set)}" count=${n >= 4 ? 4 : 2};`
/** `stat`: value of a GO artifact stat key */
export function statsLine(
  gc: string,
  stat: (goKey: string) => number | undefined
): string {
  const stats: string[] = []
  for (const [goKey, gcKey] of Object.entries(STAT_MAP)) {
    const v = stat(goKey)
    if (typeof v === 'number' && Math.abs(v) > 1e-9)
      stats.push(`${gcKey}=${fmtNum(v)}`)
  }
  return stats.length ? `${gc} add stats ${stats.join(' ')};` : ''
}
/** character + weapon + set + stats lines */
const charLines = (members: { lines?: GcLines }[]) =>
  members
    .flatMap(({ lines: l }) =>
      l ? [l.char, l.weapon, ...l.sets, l.stats, ''] : []
    )
    .filter((x, i, a) => x || a[i - 1])
    .join('\n')

export interface GcTeam {
  members: GcMember[]
  targetLine: string
  problems: string[]
}

export function goTeamToGcsim(
  database: ArtCharDatabase,
  teamId: string,
  gender: GenderKey,
  uiOf: (key: CharacterKey) => UIData | undefined
): GcTeam {
  const team = database.teams.get(teamId)
  const members: GcMember[] = []
  const problems: string[] = []
  if (!team) return { members, targetLine: '', problems }

  for (const ld of team.loadoutData) {
    if (!ld) continue
    const tc = database.teamChars.get(ld.teamCharId)
    if (!tc) continue
    const key = tc.key
    const gc = gcsimCharKey(key, gender)
    const info = GC_CATALOG.characters[gc]
    const m: GcMember = {
      teamCharId: ld.teamCharId,
      key,
      gc,
      info,
      problems: [],
    }
    members.push(m)
    if (!info) {
      m.problems.push(`gcsim does not implement ${key} yet`)
      continue
    }
    const tcBuild =
      ld.buildType === 'tc' ? database.buildTcs.get(ld.buildTcId) : undefined
    const char = tcBuild?.character ?? database.chars.get(key)
    if (!char) {
      m.problems.push(`${key} is not in the database`)
      continue
    }
    const w = database.teams.getLoadoutWeapon(ld)
    if (!isGcWeapon(w.key))
      m.problems.push(`gcsim does not implement weapon ${w.key}`)
    m.weapon = norm(w.key)
    const lines: GcLines = {
      char: charLine(gc, char),
      weapon: weaponLine(gc, w),
      sets: [],
      stats: '',
    }
    m.lines = lines

    const ui = uiOf(key)
    if (ui) {
      for (const s of allArtifactSetKeys) {
        const n = ui.get(input.artSet[s]).value
        if (n < 2) continue
        if (!isGcSet(s)) {
          m.problems.push(`gcsim does not implement set ${s}`)
          continue
        }
        ;(m.sets ??= []).push(norm(s))
        lines.sets.push(setLine(gc, s, n))
      }
      lines.stats = statsLine(
        gc,
        (goKey) =>
          ui.get(input.art[goKey as keyof typeof input.art] as never)?.value as
            | number
            | undefined
      )
    } else m.problems.push(`no GO calculation for ${key}`)
  }

  const eo = team.enemyOverride
  const lvl = eo.enemyLevel ?? 100
  // gcsim takes a RES per element on the target line (pyro=0.1 ...); elements
  // left out would be 0%, so all eight are written from GO's enemy settings
  const ELES = [
    'pyro',
    'hydro',
    'electro',
    'cryo',
    'anemo',
    'geo',
    'dendro',
    'physical',
  ]
  const resLine = ELES.map(
    (e) =>
      `${e}=${fmtNum(((eo as Record<string, number | undefined>)[`${e}_enemyRes_`] ?? 10) / 100)}`
  ).join(' ')
  if ((eo.enemyDefRed_ ?? 0) || (eo.enemyDefIgn_ ?? 0))
    problems.push(
      'enemy DEF reduction/ignore from GO settings is not passed to gcsim'
    )
  for (const m of members) problems.push(...m.problems)
  return {
    members,
    // hp makes gcsim end the run when the action list is finished (damage mode);
    // it is large enough that the enemy never dies.
    targetLine: `target lvl=${lvl} ${resLine} radius=2 pos=0,2.4 hp=${TARGET_HP};`,
    problems,
  }
}

export function stepToGcsim(step: RotStep, gc: string): string {
  if (step.action === 'wait')
    return `wait(${Math.max(0, Math.round(step.params.f ?? 0))});`
  const params = Object.entries(step.params)
  const p = params.length
    ? `[${params.map(([k, v]) => `${k}=${v}`).join(',')}]`
    : ''
  const ends = endingsFor(gc, step)
  const ending =
    ends && step.ending && ends.options.includes(step.ending)
      ? step.ending
      : ends?.def
  const cancel =
    ending === 'dash' ? ` ${gc} dash;` : ending === 'jump' ? ` ${gc} jump;` : ''
  let one: string
  if (step.cyclic !== undefined) {
    // gcsim: each `charge` is one cyclic hit, `charge[final=1]` performs the finisher
    const n = Math.min(
      CYCLIC_MAX[gc] ?? 9,
      Math.max(CYCLIC_MIN[gc] ?? 1, Math.round(step.cyclic))
    )
    const spin = n > 0 ? `${gc} charge${n > 1 ? `:${n}` : ''};` : ''
    one =
      ending === 'final'
        ? `${spin}${spin ? ' ' : ''}${gc} charge[final=1];`
        : `${spin || `${gc} charge;`}${cancel}`
  } else if (step.skipIfNotReady && canSkipIfNotReady(step))
    // checked again before every repeat; a skipped action takes its cancel with it
    one = `if .${gc}.${step.action}.ready { ${gc} ${step.action}${p};${cancel} }`
  else if (cancel) one = `${gc} ${step.action}${p};${cancel}`
  else {
    const rep = step.repeat > 1 ? `:${step.repeat}` : ''
    return `${gc} ${step.action}${p}${rep};`
  }
  return Array(Math.max(1, step.repeat)).fill(one).join(' ')
}

const TARGET_HP = 1e15
/** safety cap only: the run ends when the last action is done */
const MAX_SECONDS = 3600
/** run-time cap per rotation repeat; reaching it means an action never became ready */
export const CAP_PER_ROTATION = 120
export const capSeconds = (rotations: number) =>
  Math.min(MAX_SECONDS, CAP_PER_ROTATION * Math.max(1, rotations))

/**
 * Enemy presets. 'boss': freeze_resist=1 (gcsim's value for bosses that can't
 * be frozen, see pkg/catalog/monster.dm.go). 'two': a second enemy 4.4m to the
 * side of the first (no overlap, inside the radius-5 swirl and bloom
 * explosions; single-target attacks don't reach it). gcsim's main target is the
 * enemy closest to the player, i.e. the first one.
 */
export const SECOND_TARGET_POS = '4.4,2.4'
function targetLines(doc: RotationDoc, base: string): string[] {
  if (!base) return ['']
  if (doc.enemy === 'boss') return [base.replace(/;$/, ' freeze_resist=1;')]
  if (doc.enemy === 'two')
    return [base, base.replace('pos=0,2.4', `pos=${SECOND_TARGET_POS}`)]
  return [base]
}

function hurtLine(doc: RotationDoc): string {
  const h = doc.hurt
  if (!h) return ''
  const a = Math.max(0, Math.round(h.everyMin * 60))
  const b = Math.max(a + 1, Math.round(h.everyMax * 60))
  const lo = Math.max(0, Math.round(h.amountMin))
  const hi = Math.max(lo, Math.round(h.amountMax))
  return `hurt every interval=${a},${b} amount=${lo},${hi} element=${h.element || 'physical'};`
}

const paramList = (p: Record<string, number> | undefined) => {
  const e = Object.entries(p ?? {}).filter(([, v]) => Number.isFinite(v))
  return e.length
    ? ` +params=[${e.map(([k, v]) => `${k}=${Math.round(v)}`).join(',')}]`
    : ''
}
/** adds gcsim `+params=[...]` to the char, weapon and set lines of each member */
function withParams(
  lines: string,
  members: GcMember[],
  extra: Record<string, MemberParams>
): string {
  let out = lines
  for (const m of members) {
    const x = extra[m.teamCharId]
    if (!x) continue
    const esc = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const add = (re: RegExp, p: string) => {
      if (p) out = out.replace(re, (l) => l.replace(/;$/, `${p};`))
    }
    add(new RegExp(`^${esc(m.gc)} char .*;$`, 'm'), paramList(x.char))
    add(new RegExp(`^${esc(m.gc)} add weapon=.*;$`, 'm'), paramList(x.weapon))
    for (const [set, p] of Object.entries(x.sets ?? {}))
      add(
        new RegExp(`^${esc(m.gc)} add set="${esc(set)}".*;$`, 'm'),
        paramList(p)
      )
  }
  return out
}

/** the marker printed at the start of every loop, used to measure rotation length */
export const LOOP_MARK = '@rotation_start'

/** the marker comment before the first loop: everything above it is gear and settings */
export const FIRST_LOOP = '# rotation 1\n'

export function buildConfig(doc: RotationDoc, team: GcTeam): string {
  const gcOf = new Map(team.members.map((m) => [m.teamCharId, m.gc]))
  const infoOf = new Map(team.members.map((m) => [m.teamCharId, m.info]))
  const steps: string[] = []
  let prev: RotStep | undefined
  for (const s of doc.steps) {
    const gc = gcOf.get(s.teamCharId)
    if (!gc) continue
    if (
      s.action === 'charge' &&
      s.cyclic === undefined &&
      needsAttackBeforeCharge(gc)
    ) {
      // N1 + charged attack, as gcsim requires for this character
      const one = { ...s, repeat: 1 }
      for (let k = 0; k < Math.max(1, s.repeat); k++) {
        const afterAttack =
          k === 0 &&
          prev?.action === 'attack' &&
          prev.teamCharId === s.teamCharId &&
          chargeAllowedAfter(gc, prev.repeat)
        steps.push(
          `${afterAttack ? '' : `${gc} attack; `}${stepToGcsim(one, gc)}`
        )
      }
    } else steps.push(stepToGcsim(s, gc))
    if (s.action !== 'wait') prev = s
  }
  const firstChar = doc.steps.find(
    (s) => gcOf.has(s.teamCharId) && s.action !== 'wait'
  )
  const active = firstChar
    ? gcOf.get(firstChar.teamCharId)
    : team.members[0]?.gc
  const opts = [
    `iteration=${Math.max(1, doc.iterations | 0)}`,
    `duration=${capSeconds(doc.rotations)}`,
  ]
  if (doc.humanDelays) opts.push('frame_defaults=human')
  if (doc.swapDelay !== undefined) opts.push(`swap_delay=${doc.swapDelay}`)
  const body = [`print("${LOOP_MARK}");`, ...steps].join('\n')
  const n = Math.max(1, Math.round(doc.rotations || 1))
  return [
    `options ${opts.join(' ')};`,
    ...targetLines(doc, team.targetLine),
    doc.enemyEnergy ? 'energy every interval=480,720 amount=1;' : '',
    hurtLine(doc),
    '',
    withParams(charLines(team.members), team.members, doc.extra ?? {}),
    `active ${active};`,
    '',
    Array.from({ length: n }, (_, k) => `# rotation ${k + 1}\n${body}`).join(
      '\n\n'
    ),
    '',
  ].join('\n')
}
