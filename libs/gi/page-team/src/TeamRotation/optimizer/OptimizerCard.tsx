/**
 * "Optimize the whole team": one button that finds the artifacts (and weapons)
 * of all members that give the rotation its highest team DPS, with minimum
 * stats per character, and applies them as builds of the team.
 */
import {
  useDataManagerKeys,
  useDataManagerValues,
} from '@genshin-optimizer/common/database-ui'
import { CardThemed } from '@genshin-optimizer/common/ui'
import { objKeyMap } from '@genshin-optimizer/common/util'
import {
  type ArtifactSetKey,
  allArtifactSetKeys,
  allArtifactSlotKeys,
  charKeyToLocGenderedCharKey,
  type LocationKey,
} from '@genshin-optimizer/gi/consts'
import type { ArtCharDatabase, LoadoutDatum } from '@genshin-optimizer/gi/db'
import {
  useDatabase,
  useDBMeta,
  useOptConfig,
  useTeamChar,
} from '@genshin-optimizer/gi/db-ui'
import { StatIcon } from '@genshin-optimizer/gi/svgicons'
import {
  ArtifactCardPico,
  ArtifactSetMultiAutocomplete,
  CharacterName,
  CharIconSide,
  DataContext,
  GetCalcDisplay,
  type TeamData,
  useNumWorkers,
  WeaponCardPico,
} from '@genshin-optimizer/gi/ui'
import type { UIData } from '@genshin-optimizer/gi/uidata'
import AddIcon from '@mui/icons-material/Add'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import BusinessCenterIcon from '@mui/icons-material/BusinessCenter'
import CheckIcon from '@mui/icons-material/Check'
import StopIcon from '@mui/icons-material/Stop'
import TuneIcon from '@mui/icons-material/Tune'
import {
  Alert,
  Box,
  Button,
  CardContent,
  Chip,
  Collapse,
  FormControlLabel,
  LinearProgress,
  MenuItem,
  Switch,
  TextField,
  Tooltip,
  Typography,
} from '@mui/material'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import OptimizationTargetEditorList from '../../CharacterDisplay/Tabs/TabOptimize/Components/OptimizationTargetEditorList'
import { fmt, SLOT_COLORS } from '../Charts'
import type { GcMember, GcTeam } from '../gcsim/config'
import type { RotationDoc, SetWish } from '../types'
import { activeFilters, filtersOf, teamLimits, teamStats } from './limits'
import { openPool, type Pool, poolSimulator, poolSize } from './pool'
import { type TeamProblem, teamProblem } from './problem'
import { optimizeTeam, type Progress, type Team } from './search'

const NS = 'page_team_rotation'

type Build = NonNullable<ReturnType<ArtCharDatabase['builds']['get']>>
interface Found {
  tp: TeamProblem
  team: Team
  /** average DPS over the same simulations, before and after */
  start: number
  best: number
  /** config the search was done for */
  config: string
  /** stats of every member with the new gear */
  stats: Record<string, UIData>
}
interface Job {
  stopped: boolean
  pool?: Pool
}
/** what Apply changed, to take it back */
interface Applied {
  loadouts: LoadoutDatum[]
  extra: RotationDoc['extra']
  made: string[]
  changed: [id: string, build: Build][]
}

export default function OptimizerCard({
  teamId,
  doc,
  update,
  gcTeam,
  teamCalc,
  config,
  runnable,
  onApplied,
}: {
  teamId: string
  doc: RotationDoc
  update: (p: Partial<RotationDoc>) => void
  gcTeam: GcTeam
  teamCalc: TeamData | undefined
  config: string
  runnable: boolean
  /** the team's gear is about to change */
  onApplied: () => void
}) {
  const { t, i18n } = useTranslation(NS)
  const dir = i18n.dir()
  const { t: tn } = useTranslation('charNames_gen')
  const database = useDatabase()
  const { gender } = useDBMeta()
  const [threads] = useNumWorkers()
  const arts = useDataManagerValues(database.arts)
  /** label in the lists of sets: how many pieces there are */
  const setTotals = useMemo(() => {
    const n = objKeyMap(allArtifactSetKeys, () => 0)
    for (const a of arts) n[a.setKey]++
    return objKeyMap(allArtifactSetKeys, (k) => `${n[k]}`)
  }, [arts])
  const members = gcTeam.members
  const settings = doc.optimizer ?? {}
  const set = (p: RotationDoc['optimizer']) =>
    update({ optimizer: { ...settings, ...p } })

  const hasSets = ({ teamCharId: id }: GcMember) =>
    !!(settings.sets?.[id]?.four?.length || settings.sets?.[id]?.two?.length)
  const [showMinimums, setShowMinimums] = useState(() =>
    members.some(
      (m) =>
        hasSets(m) ||
        Object.keys(activeFilters(filtersOf(database, m.teamCharId))).length
    )
  )
  const [progress, setProgress] = useState<Partial<Progress>>()
  const [found, setFound] = useState<Found>()
  /** a minimum was changed after the search */
  const [newMinimums, setNewMinimums] = useState(false)
  const [applied, setApplied] = useState<Applied>()
  const [message, setMessage] = useState<{
    severity: 'error' | 'warning' | 'success'
    text: string
  }>()

  const job = useRef<Job | undefined>(undefined)
  const stop = useCallback(() => {
    if (!job.current) return
    job.current.stopped = true
    job.current.pool?.close()
  }, [])
  useEffect(() => stop, [stop]) // when the tab is left

  const otherTeams = useDataManagerKeys(database.teams).filter(
    (id) => id !== teamId
  )
  useDataManagerValues(database.teams) // names may change
  const keepTeams = (settings.keepTeams ?? []).filter((id) =>
    otherTeams.includes(id)
  )
  const nameOf = (m: GcMember) => (
    <CharacterName characterKey={m.key} gender={gender} />
  )
  const usesTc = members.filter(
    (m) =>
      database.teams.getLoadoutDatum(teamId, m.teamCharId)?.buildType === 'tc'
  )

  const start = async () => {
    const me: Job = { stopped: false }
    job.current = me
    setFound(undefined)
    setApplied(undefined)
    setMessage(undefined)
    setNewMinimums(false)
    setProgress({})
    // a phone that turns its screen off would pause the search
    const awake = await navigator.wakeLock
      ?.request('screen')
      .catch(() => undefined)
    try {
      const tp = teamProblem(database, teamId, doc, gcTeam, {
        weapons: !!settings.weapons,
        keepTeams,
        sets: settings.sets,
      })
      tp.problem.limits = teamLimits(database, teamId, gender, members, tp)
      me.pool = await openPool(poolSize(threads), tp.config)
      if (me.stopped) return
      const r = await optimizeTeam(
        tp.problem,
        poolSimulator(me.pool.evaluate, tp.header),
        { stopped: () => me.stopped, onProgress: setProgress }
      )
      if (r.team && isSame(tp, r.team)) {
        // a search that was stopped does not know
        if (!me.stopped)
          setMessage({ severity: 'success', text: t('optimizer.alreadyBest') })
      } else if (r.team)
        setFound({
          tp,
          team: r.team,
          start: r.start,
          best: r.best,
          config,
          stats: teamStats(database, teamId, gender, members, tp, r.team),
        })
      else if (!me.stopped)
        setMessage({
          severity: 'warning',
          text: t('optimizer.unmet', {
            names: r.unmet
              .map((c) =>
                tn(charKeyToLocGenderedCharKey(members[c].key, gender))
              )
              .join(', '),
          }),
        })
    } catch (e) {
      if (!me.stopped)
        setMessage({
          severity: 'error',
          text: e instanceof Error ? e.message : String(e),
        })
    } finally {
      me.pool?.close()
      awake?.release().catch(() => undefined)
      if (job.current === me) {
        job.current = undefined
        setProgress(undefined)
      }
    }
  }

  const apply = ({ tp, team }: Found) => {
    const undo: Applied = {
      loadouts: [],
      extra: doc.extra,
      made: [],
      changed: [],
    }
    const name = t('optimizer.buildName', {
      team: database.teams.get(teamId)!.name,
    })
    members.forEach((m, c) => {
      const datum = database.teams.getLoadoutDatum(teamId, m.teamCharId)!
      undo.loadouts.push(datum)
      const gear = {
        weaponId: tp.weaponIds[team[c].weapon],
        artifactIds: objKeyMap(
          allArtifactSlotKeys,
          (_, s) => tp.artifactIds[team[c].pieces[s]]
        ),
      }
      // the build of an earlier search is replaced, unless it is used elsewhere
      const old = database.builds.get(datum.buildId)
      const mine =
        datum.buildType === 'real' &&
        old?.name === name &&
        old.srcTeamCharId === m.teamCharId &&
        !database.teams.entries.some(
          ([id, x]) =>
            id !== teamId &&
            x.loadoutData.some((l) => l?.buildId === datum.buildId)
        )
      if (mine) {
        undo.changed.push([datum.buildId, old])
        database.builds.set(datum.buildId, gear)
        return
      }
      const buildId = database.builds.new({
        name,
        description: t('optimizer.buildDescription'),
        characterKey: m.key,
        srcTeamCharId: m.teamCharId,
        ...gear,
      })
      undo.made.push(buildId)
      database.teams.setLoadoutDatum(teamId, m.teamCharId, {
        buildType: 'real',
        buildId,
      })
    })
    update({
      extra: tp.docFor(
        doc,
        team.map((l) => l.weapon)
      ).extra,
    })
    setApplied(undo)
    setFound(undefined)
    onApplied()
  }
  const undo = ({ loadouts, extra, made, changed }: Applied) => {
    for (const [id, build] of changed) database.builds.set(id, build)
    for (const l of loadouts)
      database.teams.setLoadoutDatum(teamId, l.teamCharId, l)
    for (const id of made) database.builds.remove(id)
    update({ extra })
    setApplied(undefined)
    onApplied()
  }

  const running = !!progress
  const gain = (a: number, b: number) =>
    a > 0 ? `${b >= a ? '+' : ''}${fmt((b / a - 1) * 100, 1)}%` : ''
  return (
    <CardThemed bgt="light">
      <CardContent
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 1.5,
          '&:last-child': { pb: 2 },
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <AutoAwesomeIcon color="primary" />
          <Typography variant="h6" sx={{ fontWeight: 700 }}>
            {t('optimizer.title')}
          </Typography>
        </Box>
        <Typography variant="body2" sx={{ opacity: 0.8 }} dir={dir}>
          {t('optimizer.tip')}
        </Typography>
        <Box
          sx={{
            display: 'flex',
            gap: 2,
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          {running ? (
            <Button
              variant="contained"
              color="error"
              size="large"
              startIcon={<StopIcon />}
              onClick={stop}
            >
              {t('optimizer.stop')}
            </Button>
          ) : (
            <Button
              variant="contained"
              size="large"
              startIcon={<AutoAwesomeIcon />}
              disabled={!runnable}
              onClick={start}
            >
              {t('optimizer.run')}
            </Button>
          )}
          <FormControlLabel
            control={
              <Switch
                checked={!!settings.weapons}
                disabled={running}
                onChange={(e) => set({ weapons: e.target.checked })}
              />
            }
            label={t('optimizer.weapons')}
          />
          {otherTeams.length > 0 && (
            <Tooltip title={t('optimizer.keepTip')} placement="top">
              <TextField
                select
                size="small"
                label={t('optimizer.keep')}
                value={keepTeams}
                disabled={running}
                slotProps={{ select: { multiple: true } }}
                onChange={(e) =>
                  set({ keepTeams: e.target.value as unknown as string[] })
                }
                sx={{ minWidth: 220, maxWidth: 420 }}
              >
                {otherTeams.map((id) => (
                  <MenuItem key={id} value={id}>
                    {database.teams.get(id)?.name}
                  </MenuItem>
                ))}
              </TextField>
            </Tooltip>
          )}
          <Button
            size="small"
            variant={showMinimums ? 'contained' : 'outlined'}
            startIcon={<TuneIcon />}
            onClick={() => setShowMinimums(!showMinimums)}
          >
            {t('optimizer.minimums')}
          </Button>
        </Box>
        <Collapse in={showMinimums} unmountOnExit>
          <Typography
            variant="caption"
            component="div"
            sx={{ opacity: 0.75 }}
            dir={dir}
          >
            {t('optimizer.minimumsTip')}
          </Typography>
          <Box
            sx={{
              display: 'grid',
              gap: 1,
              mt: 0.5,
              gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
            }}
          >
            {members.map(
              (m, i) =>
                teamCalc?.[m.key] && (
                  <MemberMinimums
                    key={m.teamCharId}
                    member={m}
                    color={SLOT_COLORS[i]}
                    teamCalc={teamCalc}
                    disabled={running}
                    onChange={() => setNewMinimums(true)}
                    setTotals={setTotals}
                    wish={settings.sets?.[m.teamCharId] ?? {}}
                    setWish={(w) => {
                      set({ sets: { ...settings.sets, [m.teamCharId]: w } })
                      setNewMinimums(true)
                    }}
                  />
                )
            )}
          </Box>
        </Collapse>
        {usesTc.length > 0 && !found && (
          <Typography variant="caption" sx={{ opacity: 0.75 }} dir={dir}>
            {usesTc.map((m, i) => (
              <span key={m.teamCharId}>
                {i > 0 && ', '}
                {nameOf(m)}
              </span>
            ))}
            {': '}
            {t('optimizer.tcBuild')}
          </Typography>
        )}
        {!runnable && (
          <Typography variant="body2" sx={{ opacity: 0.7 }} dir={dir}>
            {t('optimizer.needsSteps')}
          </Typography>
        )}
        {progress && (
          <Box>
            <LinearProgress
              variant={progress.done ? 'determinate' : 'indeterminate'}
              value={Math.round((progress.done ?? 0) * 100)}
            />
            <Typography variant="body2" sx={{ mt: 0.75 }} dir={dir}>
              {progress.start === undefined
                ? t('optimizer.starting')
                : progress.best === undefined
                  ? t('optimizer.noneYet')
                  : t('optimizer.soFar', {
                      from: fmt(progress.start),
                      to: fmt(progress.best),
                      gain: gain(progress.start, progress.best),
                    })}
            </Typography>
          </Box>
        )}
        {message && (
          <Alert severity={message.severity}>
            <Box dir={message.severity === 'error' ? 'auto' : dir}>
              {message.text}
            </Box>
          </Alert>
        )}
        {applied && (
          <Alert
            severity="success"
            action={
              <Button
                color="inherit"
                size="small"
                onClick={() => undo(applied)}
              >
                {t('optimizer.undo')}
              </Button>
            }
          >
            <Box dir={dir}>{t('optimizer.applied')}</Box>
          </Alert>
        )}
        {found && (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Box
              sx={{
                display: 'flex',
                gap: 2,
                alignItems: 'center',
                flexWrap: 'wrap',
              }}
            >
              <Box>
                <Typography
                  variant="caption"
                  sx={{ opacity: 0.7, display: 'block' }}
                >
                  {t('stats.dps')}
                </Typography>
                <Typography
                  variant="h5"
                  sx={{ fontWeight: 700, lineHeight: 1.1 }}
                  dir="ltr"
                >
                  {fmt(found.start)} → {fmt(found.best)}
                </Typography>
              </Box>
              <Chip
                color={found.best >= found.start ? 'success' : 'warning'}
                label={gain(found.start, found.best)}
              />
              {found.best < found.start && (
                <Typography
                  variant="body2"
                  sx={{ flexBasis: '100%' }}
                  dir={dir}
                >
                  {t('optimizer.weaker')}
                </Typography>
              )}
              {(found.config !== config || newMinimums) && (
                <Chip
                  size="small"
                  color="warning"
                  label={t('optimizer.stale')}
                />
              )}
              <Button
                variant="contained"
                color="success"
                startIcon={<CheckIcon />}
                onClick={() => apply(found)}
              >
                {t('optimizer.apply')}
              </Button>
              <Button color="inherit" onClick={() => setFound(undefined)}>
                {t('optimizer.discard')}
              </Button>
            </Box>
            <Box
              sx={{
                display: 'grid',
                gap: 1,
                gridTemplateColumns: { xs: '1fr', lg: '1fr 1fr' },
              }}
            >
              {members.map((m, c) => (
                <MemberGear
                  key={m.teamCharId}
                  teamId={teamId}
                  member={m}
                  color={SLOT_COLORS[c]}
                  weaponId={found.tp.weaponIds[found.team[c].weapon]}
                  artifactIds={found.team[c].pieces.map(
                    (i) => found.tp.artifactIds[i]
                  )}
                  before={teamCalc?.[m.key]?.target}
                  after={found.stats[m.key]}
                />
              ))}
            </Box>
            <Typography variant="caption" sx={{ opacity: 0.75 }} dir={dir}>
              {t('optimizer.applyTip')}
            </Typography>
          </Box>
        )}
      </CardContent>
    </CardThemed>
  )
}

const isSame = ({ problem: p }: TeamProblem, team: Team) =>
  team.every(
    (l, c) =>
      l.weapon === p.weapons[c][0] &&
      l.pieces.every((i, s) => i === p.start[c][s])
  )

const ENERGY = JSON.stringify(['basic', 'enerRech_'])
const basicStat = (data: UIData | undefined, key: string) =>
  data?.getDisplay()['basic']?.[key]

/** minimum stats of one member: the stat constraints of its Optimize tab */
function MemberMinimums({
  member,
  color,
  teamCalc,
  disabled,
  onChange,
  setTotals,
  wish,
  setWish,
}: {
  member: GcMember
  color: string
  teamCalc: TeamData
  disabled: boolean
  onChange: () => void
  setTotals: Record<ArtifactSetKey, string>
  wish: SetWish
  setWish: (w: SetWish) => void
}) {
  const { t, i18n } = useTranslation(NS)
  const database = useDatabase()
  const optConfigId = useTeamChar(member.teamCharId)?.optConfigId ?? ''
  const statFilters = useOptConfig(optConfigId)?.statFilters ?? {}
  const data = teamCalc[member.key]!.target
  const energy = basicStat(data, 'enerRech_')
  const setFilters = (f: typeof statFilters) => {
    database.optConfigs.set(optConfigId, { statFilters: f })
    onChange()
  }
  return (
    <MemberBox color={color}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
        <MemberTitle member={member} />
        <Typography
          variant="caption"
          sx={{ opacity: 0.75, flexGrow: 1, textAlign: 'left' }}
          dir={i18n.dir()}
        >
          {energy &&
            t('optimizer.energyNow', {
              er: GetCalcDisplay(energy).valueString,
            })}
        </Typography>
        {energy && !statFilters[ENERGY] && (
          <Button
            size="small"
            startIcon={<AddIcon />}
            disabled={disabled}
            onClick={() =>
              setFilters({
                ...statFilters,
                [ENERGY]: [
                  { value: Math.floor(energy.value * 100), disabled: false },
                ],
              })
            }
          >
            {t('optimizer.energy')}
          </Button>
        )}
      </Box>
      <DataContext.Provider value={{ data, teamData: teamCalc }}>
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 1,
            '.MuiButtonBase-root': { fontSize: '0.75rem' },
          }}
        >
          <OptimizationTargetEditorList
            statFilters={statFilters}
            setStatFilters={setFilters}
            disabled={disabled}
          />
        </Box>
      </DataContext.Provider>
      <Box
        // the lists cannot be disabled on their own
        sx={{
          display: 'grid',
          gap: 1,
          mt: 1,
          ...(disabled && { opacity: 0.5, pointerEvents: 'none' }),
          gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
        }}
      >
        {(['four', 'two'] as const).map((k) => (
          <Box key={k} sx={{ minWidth: 0 }}>
            <Typography
              variant="caption"
              component="div"
              sx={{ mb: 0.5 }}
              dir={i18n.dir()}
            >
              {t(`optimizer.sets.${k}`)}
            </Typography>
            <ArtifactSetMultiAutocomplete
              artSetKeys={wish[k] ?? []}
              setArtSetKeys={(keys) => setWish({ ...wish, [k]: keys })}
              totals={setTotals}
            />
          </Box>
        ))}
      </Box>
    </MemberBox>
  )
}

function MemberBox({
  color,
  children,
}: {
  color: string
  children: ReactNode
}) {
  return (
    <Box
      sx={{
        p: 1,
        borderRadius: 2,
        bgcolor: 'rgba(255,255,255,0.03)',
        borderInlineStart: `3px solid ${color}`,
        minWidth: 0,
      }}
    >
      {children}
    </Box>
  )
}
function MemberTitle({ member }: { member: GcMember }) {
  const { gender } = useDBMeta()
  return (
    <Box sx={{ display: 'flex', alignItems: 'center' }}>
      <CharIconSide characterKey={member.key} sideMargin />
      <Typography variant="body2" sx={{ fontWeight: 600 }}>
        <CharacterName characterKey={member.key} gender={gender} />
      </Typography>
    </Box>
  )
}

const SHOWN_STATS = [
  'hp',
  'atk',
  'def',
  'eleMas',
  'enerRech_',
  'critRate_',
  'critDMG_',
]
/** the gear found for one member; what differs from now is outlined */
function MemberGear({
  teamId,
  member,
  color,
  weaponId,
  artifactIds,
  before,
  after,
}: {
  teamId: string
  member: GcMember
  color: string
  weaponId: string
  artifactIds: (string | undefined)[]
  before: UIData | undefined
  after: UIData | undefined
}) {
  const database = useDatabase()
  const datum = database.teams.getLoadoutDatum(teamId, member.teamCharId)
  if (!datum) return null
  const now = database.teams.getLoadoutArtifactIds(datum)
  const newWeapon = weaponId !== database.teams.getLoadoutWeaponId(datum)
  const isNew = (k: number) =>
    !!artifactIds[k] && artifactIds[k] !== now[allArtifactSlotKeys[k]]
  const anyNew = newWeapon || artifactIds.some((_, k) => isNew(k))
  const slot = (
    key: string,
    changed: boolean,
    location: LocationKey | undefined,
    card: ReactNode
  ) => (
    <Box key={key}>
      <Box
        sx={{
          borderRadius: 1,
          outline: changed ? '2px solid' : undefined,
          outlineColor: 'success.main',
        }}
      >
        {card}
      </Box>
      {anyNew && (
        <Box sx={{ height: 28, display: 'grid', placeItems: 'center' }}>
          {changed &&
            (location ? (
              <CharIconSide
                characterKey={database.chars.LocationToCharacterKey(location)}
              />
            ) : (
              <BusinessCenterIcon sx={{ fontSize: 16, opacity: 0.7 }} />
            ))}
        </Box>
      )}
    </Box>
  )
  return (
    <MemberBox color={color}>
      <MemberTitle member={member} />
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(6, minmax(0, 72px))',
          gap: 0.75,
          mt: 0.75,
        }}
      >
        {slot(
          'weapon',
          newWeapon,
          database.weapons.get(weaponId)?.location,
          <WeaponCardPico weaponId={weaponId} />
        )}
        {allArtifactSlotKeys.map((s, k) => {
          const art = database.arts.get(artifactIds[k] ?? '')
          return slot(
            s,
            isNew(k),
            art?.location,
            <ArtifactCardPico artifactObj={art} slotKey={s} />
          )
        })}
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1.5, mt: 0.5 }}>
        {SHOWN_STATS.map((k) => {
          const a = basicStat(before, k)
          const b = basicStat(after, k)
          if (!b) return null
          const diff = a ? b.value - a.value : 0
          return (
            <Tooltip
              key={k}
              title={
                a &&
                `${GetCalcDisplay(a).valueString} → ${GetCalcDisplay(b).valueString}`
              }
            >
              <Typography
                variant="caption"
                sx={{
                  color:
                    Math.abs(diff) < 1e-6
                      ? undefined
                      : diff > 0
                        ? 'success.main'
                        : 'warning.main',
                }}
              >
                <StatIcon statKey={k} iconProps={{ fontSize: 'inherit' }} />{' '}
                {GetCalcDisplay(b).valueString}
              </Typography>
            </Tooltip>
          )
        })}
      </Box>
    </MemberBox>
  )
}
