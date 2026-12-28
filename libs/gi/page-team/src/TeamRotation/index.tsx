import { CardThemed } from '@genshin-optimizer/common/ui'
import { useDatabase, useDBMeta, useTeam } from '@genshin-optimizer/gi/db-ui'
import {
  CharacterName,
  CharIconSide,
  getTeamDataCalc,
} from '@genshin-optimizer/gi/ui'
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward'
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward'
import AutoAwesomeIcon from '@mui/icons-material/AutoAwesome'
import BoltIcon from '@mui/icons-material/Bolt'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import DeleteIcon from '@mui/icons-material/Delete'
import GpsFixedIcon from '@mui/icons-material/GpsFixed'
import InsightsIcon from '@mui/icons-material/Insights'
import ListAltIcon from '@mui/icons-material/ListAlt'
import PlayArrowIcon from '@mui/icons-material/PlayArrow'
import RepeatIcon from '@mui/icons-material/Repeat'
import TimelineIcon from '@mui/icons-material/Timeline'
import TuneIcon from '@mui/icons-material/Tune'
import WavesIcon from '@mui/icons-material/Waves'
import {
  Alert,
  Box,
  Button,
  CardContent,
  Chip,
  Collapse,
  Divider,
  FormControlLabel,
  IconButton,
  LinearProgress,
  Link,
  MenuItem,
  Select,
  Switch,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material'
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import {
  AuraChart,
  EnergyChart,
  fmt,
  SLOT_COLORS,
  sec,
  Timeline,
} from './Charts'
import { gcsimRun } from './gcsim/client'
import {
  buildConfig,
  capSeconds,
  GC_CATALOG,
  type GcMember,
  type GcTeam,
  goTeamToGcsim,
} from './gcsim/config'
import itemParams from './gcsim/gcsimItemParams.json'
import {
  DEFAULT_MOVEMENT,
  HOLD_LENGTH_MATTERS,
  isPlunge,
  needsMovement,
  ownPlungeButtons,
} from './gcsim/kit'
import {
  type ActionButton,
  buttonsFor,
  CYCLIC_MAX,
  CYCLIC_MIN,
  canSkipIfNotReady,
  endingsFor,
  paramsOf,
} from './gcsim/presets'
import type { ParsedSample } from './gcsim/sample'
import { runSample } from './gcsim/sampleRun'
import { stepNotes } from './gcsim/stepNotes'
import OptimizerCard from './optimizer/OptimizerCard'
import { RefusalText, type SampleNotes, StepNoteLine } from './StepNote'
import {
  type Ending,
  type EnemyPreset,
  type GcAction,
  type HurtSettings,
  MAX_ROTATIONS,
  type MemberParams,
  migrateRotation,
  type RotationDoc,
  type RotStep,
} from './types'

const NS = 'page_team_rotation'
const uid = () => Math.random().toString(36).slice(2, 10)
const BASE_ACTIONS: GcAction[] = ['dash', 'jump', 'walk']

// ---------------------------------------------------------------------------
// persistence: the rotation lives on GO's Team document (exported/imported with the team)

function useRotationDoc(teamId: string) {
  const database = useDatabase()
  const team = useTeam(teamId)
  const stored = team?.rotation
  const [doc, setLocal] = useState<RotationDoc>(() => migrateRotation(stored))
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pending = useRef(false)
  useEffect(() => {
    if (!pending.current && stored) setLocal(migrateRotation(stored))
  }, [stored])
  const setDoc = useCallback(
    (d: RotationDoc) => {
      setLocal(d)
      pending.current = true
      clearTimeout(timer.current)
      timer.current = setTimeout(() => {
        database.teams.set(teamId, { rotation: d })
        pending.current = false
      }, 400)
    },
    [database, teamId]
  )
  return [doc, setDoc] as const
}

/** bumps when anything that affects the build changes (not when only the rotation changes) */
function useBuildVersion(teamId: string) {
  const database = useDatabase()
  const [v, setV] = useState(0)
  useEffect(() => {
    const bump = () => setV((x) => x + 1)
    const sig = () => {
      const t = database.teams.get(teamId)
      if (!t) return ''
      const { rotation: _r, lastEdit: _l, ...rest } = t
      return JSON.stringify(rest)
    }
    let last = sig()
    const team = database.teams.get(teamId)
    const unsub: (() => void)[] = [
      database.teams.follow(teamId, () => {
        const s = sig()
        if (s !== last) {
          last = s
          bump()
        }
      }),
      database.weapons.followAny(bump),
      database.arts.followAny(bump),
      database.buildTcs.followAny(bump),
    ]
    for (const ld of team?.loadoutData ?? []) {
      if (!ld) continue
      unsub.push(
        database.teamChars.follow(ld.teamCharId, bump),
        database.teamChars.followChar(ld.teamCharId, bump),
        database.teams.followLoadoutDatum(ld, bump)
      )
    }
    return () => {
      for (const u of unsub) u()
    }
  }, [database, teamId, v])
  return v
}

// ---------------------------------------------------------------------------

/** subset of gcsim's SimulationStatistics we display */
interface Stat {
  max?: number
  mean?: number
  sd?: number
}
interface GcStats {
  iterations?: number
  duration?: Stat
  dps?: Stat
  character_dps?: Stat[]
  source_dps?: { sources?: Record<string, Stat> }[]
  field_time?: Stat[]
  total_source_energy?: { sources?: Record<string, Stat> }[]
  end_stats?: { ending_energy?: Stat }[]
  failed_actions?: Record<string, Stat>[]
  warnings?: Record<string, boolean>
  target_dps?: Record<string, Stat>
  dps_by_target?: { targets?: Record<string, Stat> }[]
}

/**
 * Two-enemy preset: DPS is counted on the main enemy only (gcsim target 1,
 * the one closest to the player); the second enemy is only there so swirl,
 * bloom and other AoE behave as with two enemies.
 */
const MAIN_TARGET = '1'
function mainTargetOnly(s: GcStats): GcStats {
  return {
    ...s,
    dps: s.target_dps?.[MAIN_TARGET] ?? s.dps,
    character_dps: s.dps_by_target?.map(
      (x) => x.targets?.[MAIN_TARGET] ?? { mean: 0, sd: 0 }
    ),
  }
}

const ACTION_ORDER: GcAction[] = [
  'skill',
  'burst',
  'attack',
  'charge',
  'aim',
  'high_plunge',
  'low_plunge',
]
function actionsOf(m: GcMember): GcAction[] {
  const acts = ((m.info?.actions ?? []) as GcAction[])
    .slice()
    .sort(
      (a, b) =>
        ((ACTION_ORDER.indexOf(a) + 99) % 99) -
        ((ACTION_ORDER.indexOf(b) + 99) % 99)
    )
  return [...acts.filter((a) => !BASE_ACTIONS.includes(a)), ...BASE_ACTIONS]
}

const ACTION_COLOR: Partial<
  Record<GcAction, 'success' | 'warning' | 'primary' | 'info'>
> = {
  skill: 'success',
  burst: 'warning',
  attack: 'primary',
  charge: 'info',
  aim: 'info',
}

/** small numbered section heading */
function SectionTitle({ n, children }: { n?: number; children: ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      {n !== undefined && (
        <Box
          sx={{
            width: 24,
            height: 24,
            borderRadius: '50%',
            bgcolor: 'primary.main',
            color: 'primary.contrastText',
            display: 'grid',
            placeItems: 'center',
            fontSize: 13,
            fontWeight: 700,
          }}
        >
          {n}
        </Box>
      )}
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
        {children}
      </Typography>
    </Box>
  )
}

export default function TeamRotation({ teamId }: { teamId: string }) {
  const { t } = useTranslation(NS)
  const database = useDatabase()
  const { gender } = useDBMeta()
  const [doc, setDoc] = useRotationDoc(teamId)
  const version = useBuildVersion(teamId)

  const teamCalc = useMemo(
    () => getTeamDataCalc(database, teamId, gender, ''),
    // biome-ignore lint/correctness/useExhaustiveDependencies: version tracks DB changes
    [database, teamId, gender, version]
  )
  const gcTeam = useMemo(
    () => goTeamToGcsim(database, teamId, gender, (k) => teamCalc?.[k]?.target),
    [database, teamId, gender, teamCalc]
  )
  const config = useMemo(() => buildConfig(doc, gcTeam), [doc, gcTeam])
  const deferredConfig = useDeferredValue(config)
  const runnable = doc.steps.length > 0 && gcTeam.members.every((m) => m.info)

  // one logged iteration: re-simulated automatically after edits
  const [sample, setSample] = useState<ParsedSample>()
  const [notes, setNotes] = useState<SampleNotes>()
  const [sampleErr, setSampleErr] = useState('')
  const [sampling, setSampling] = useState(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the config is all of doc and gcTeam that is simulated
  useEffect(() => {
    if (!runnable) {
      setSample(undefined)
      setNotes(undefined)
      return
    }
    let cancelled = false
    const h = setTimeout(() => {
      setSampling(true)
      runSample(doc, gcTeam, () => cancelled)
        .then(({ sample: run, refused }) => {
          if (cancelled) return
          const s =
            doc.enemy === 'two'
              ? {
                  ...run,
                  hits: run.hits.filter((h) => h.target === MAIN_TARGET),
                }
              : run
          setSample(s)
          const byStep = stepNotes(s, doc.steps)
          setNotes({
            notes: new Map(
              doc.steps.flatMap((step, i) => {
                const note = byStep[i]
                return note ? [[step.id, note] as const] : []
              })
            ),
            refused: refused && {
              ...refused,
              id: doc.steps[refused.index].id,
            },
          })
          setSampleErr('')
        })
        .catch((e: Error) => !cancelled && setSampleErr(e.message))
        .finally(() => !cancelled && setSampling(false))
    }, 500)
    return () => {
      cancelled = true
      clearTimeout(h)
    }
  }, [deferredConfig, doc.seed, runnable])

  // averaged statistics over N iterations: on demand
  const [stats, setStats] = useState<{ cfg: string; s: GcStats }>()
  const [progress, setProgress] = useState<number>()
  const [runErr, setRunErr] = useState('')
  const run = () => {
    setProgress(0)
    setRunErr('')
    gcsimRun(config, doc.iterations, setProgress)
      .then((raw) => {
        const st = (JSON.parse(raw) as { statistics: GcStats }).statistics
        setStats({
          cfg: config,
          s: doc.enemy === 'two' ? mainTargetOnly(st) : st,
        })
      })
      .catch((e: Error) => setRunErr(e.message))
      .finally(() => setProgress(undefined))
  }

  // new builds from the optimizer: show their DPS as soon as they are in the config
  const gearChanges = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the config changes
  useEffect(() => {
    if (!gearChanges.current) return
    gearChanges.current = false
    run()
  }, [config])

  const update = (p: Partial<RotationDoc>) => setDoc({ ...doc, ...p })
  if (!gcTeam.members.length)
    return <Alert severity="info">{t('noMembers')}</Alert>

  const stale = !!stats && stats.cfg !== config
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <HeaderCard
        doc={doc}
        update={update}
        team={gcTeam}
        config={config}
        endFrame={sample?.endFrame}
      />
      <OptimizerCard
        teamId={teamId}
        doc={doc}
        update={update}
        gcTeam={gcTeam}
        teamCalc={teamCalc}
        config={config}
        runnable={runnable}
        onApplied={() => {
          gearChanges.current = true
        }}
      />
      <CardThemed bgt="light">
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <ActionsPanel
            doc={doc}
            team={gcTeam}
            onAdd={(s) => update({ steps: [...doc.steps, s] })}
          />
          <Divider />
          <StepsList
            doc={doc}
            team={gcTeam}
            notes={sampleErr ? undefined : notes}
            setSteps={(steps) => update({ steps })}
          />
        </CardContent>
      </CardThemed>

      {/* run bar */}
      <CardThemed bgt="light">
        <CardContent
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 1,
            '&:last-child': { pb: 2 },
          }}
        >
          <Box
            sx={{
              display: 'flex',
              gap: 2,
              alignItems: 'center',
              flexWrap: 'wrap',
            }}
          >
            <Button
              variant="contained"
              size="large"
              startIcon={<PlayArrowIcon />}
              disabled={!runnable || progress !== undefined}
              onClick={run}
            >
              {t('run.button', { n: doc.iterations })}
            </Button>
            {stats && (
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
                >
                  {fmt(stats.s.dps?.mean ?? 0)}
                  <Typography
                    component="span"
                    variant="body2"
                    sx={{ opacity: 0.6, ml: 1 }}
                  >
                    ± {fmt(stats.s.dps?.sd ?? 0)}
                  </Typography>
                </Typography>
              </Box>
            )}
            {stale && (
              <Chip size="small" color="warning" label={t('run.stale')} />
            )}
            {sampling && <Chip size="small" label={t('run.sampling')} />}
          </Box>
          {stats &&
            (stats.s.duration?.max ?? 0) >=
              capSeconds(doc.rotations) - 0.05 && (
              <Alert severity="error">
                {t('run.stuck', {
                  s: capSeconds(doc.rotations),
                  mean: fmt(stats.s.duration?.mean ?? 0, 1),
                })}
                {(stats.s.failed_actions ?? []).map((f, i) => {
                  const w = f['insufficient_energy']?.mean ?? 0
                  const m = gcTeam.members[i]
                  return w > 0.05 && m ? (
                    <Box key={m.teamCharId} sx={{ mt: 0.5 }}>
                      {t('run.waitedEnergy', { name: m.key, s: fmt(w, 1) })}
                    </Box>
                  ) : null
                })}
              </Alert>
            )}
          {progress !== undefined && (
            <LinearProgress variant="determinate" value={progress * 100} />
          )}
          {!runnable && doc.steps.length === 0 && (
            <Typography variant="body2" sx={{ opacity: 0.7 }}>
              {t('run.empty')}
            </Typography>
          )}
          {notes?.refused && !sampleErr ? (
            <Alert severity="error" dir="auto">
              {t('run.refused', {
                n: notes.refused.index + 1,
                loop: notes.refused.loop + 1,
              })}{' '}
              <RefusalText message={notes.refused.message} />
            </Alert>
          ) : (
            (runErr || sampleErr) && (
              <Alert severity="error">
                {runErr || sampleErr}
                {/error encountered|cannot|can only|only plunge|need to use|should be/i.test(
                  runErr || sampleErr
                ) && (
                  <Box sx={{ mt: 0.5, opacity: 0.85 }}>
                    {t('run.stateError')}
                  </Box>
                )}
              </Alert>
            )
          )}
          {sample && sample.endFrame >= capSeconds(doc.rotations) * 60 - 1 && (
            <Alert severity="warning">
              {t('run.capped', { s: capSeconds(doc.rotations) })}
              {sample.notReady.length > 0 && (
                <Box sx={{ mt: 0.5, opacity: 0.85 }}>
                  {sample.notReady[sample.notReady.length - 1].msg}
                </Box>
              )}
            </Alert>
          )}
        </CardContent>
      </CardThemed>

      {(stats || sample) && (
        <ResultsCard
          stats={stats?.s}
          sample={sample}
          team={gcTeam}
          doc={doc}
          update={update}
        />
      )}
    </Box>
  )
}

// ---------------------------------------------------------------------------

function HeaderCard({
  doc,
  update,
  team,
  config,
  endFrame,
}: {
  endFrame?: number
  doc: RotationDoc
  update: (p: Partial<RotationDoc>) => void
  team: GcTeam
  config: string
}) {
  const { t } = useTranslation(NS)
  const [advanced, setAdvanced] = useState(false)
  const [memberOpen, setMemberOpen] = useState(false)
  const [hurtOpen, setHurtOpen] = useState(false)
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
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 1,
            flexWrap: 'wrap',
          }}
        >
          <TimelineIcon color="primary" />
          <Typography variant="h6" sx={{ fontWeight: 700, flexGrow: 1 }}>
            {t('title')}
          </Typography>
          <Link
            href={`${GC_CATALOG.source}/tree/${GC_CATALOG.commit}`}
            target="_blank"
            rel="noreferrer"
            variant="caption"
            sx={{ opacity: 0.8 }}
          >
            gcsim {GC_CATALOG.commit.slice(0, 7)}
          </Link>
        </Box>
        <Box
          sx={{
            display: 'flex',
            gap: 2,
            alignItems: 'center',
            flexWrap: 'wrap',
          }}
        >
          <NumField
            label={t('settings.rotations')}
            value={doc.rotations}
            min={1}
            max={MAX_ROTATIONS}
            width={170}
            onChange={(v) =>
              update({ rotations: Math.max(1, Math.round(v ?? 1)) })
            }
          />
          <TextField
            select
            size="small"
            label={t('enemy.label')}
            value={doc.enemy}
            onChange={(e) => update({ enemy: e.target.value as EnemyPreset })}
            sx={{ minWidth: 170 }}
          >
            {(['normal', 'boss', 'two'] as const).map((k) => (
              <MenuItem key={k} value={k}>
                {t(`enemy.${k}`)}
              </MenuItem>
            ))}
          </TextField>
          {endFrame !== undefined && (
            <Box>
              <Typography
                variant="caption"
                sx={{ opacity: 0.7, display: 'block' }}
              >
                {t('settings.length')}
              </Typography>
              <Typography variant="body1" sx={{ fontWeight: 700 }}>
                {endFrame >= capSeconds(doc.rotations) * 60 - 1
                  ? t('settings.capped')
                  : t('settings.lengthValue', {
                      one: fmt(sec(endFrame / Math.max(1, doc.rotations)), 2),
                      total: fmt(sec(endFrame), 1),
                    })}
              </Typography>
            </Box>
          )}
          <Button
            size="small"
            startIcon={<TuneIcon />}
            onClick={() => setAdvanced(!advanced)}
            sx={{ ml: 'auto' }}
          >
            {t('settings.advanced')}
          </Button>
        </Box>
        {doc.enemy !== 'normal' && (
          <Typography variant="caption" sx={{ opacity: 0.75, mt: -0.5 }}>
            {t(`enemy.${doc.enemy}Tip`)}
          </Typography>
        )}
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button
            size="small"
            variant={memberOpen ? 'contained' : 'outlined'}
            onClick={() => setMemberOpen(!memberOpen)}
          >
            {t('member.title')}
          </Button>
          <Button
            size="small"
            variant={doc.hurt ? 'contained' : 'outlined'}
            onClick={() => setHurtOpen(!hurtOpen)}
          >
            {t('hurt.title')}
            {doc.hurt ? ' ✓' : ''}
          </Button>
        </Box>
        <Collapse in={hurtOpen} unmountOnExit>
          <HurtEditor doc={doc} update={update} />
        </Collapse>
        <Collapse in={memberOpen} unmountOnExit>
          <MemberSettings doc={doc} team={team} update={update} />
        </Collapse>
        <Collapse in={advanced} unmountOnExit>
          <Box
            sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: 0.5 }}
          >
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
              <TextField
                size="small"
                type="number"
                label={t('settings.iterations')}
                value={doc.iterations}
                slotProps={{ htmlInput: { min: 1, step: 10 } }}
                onChange={(e) =>
                  update({
                    iterations: Math.max(1, Math.round(+e.target.value)),
                  })
                }
                sx={{ width: 150 }}
              />
              <TextField
                size="small"
                label={t('settings.seed')}
                value={doc.seed}
                onChange={(e) =>
                  update({ seed: e.target.value.replace(/\D/g, '') })
                }
                sx={{ width: 150 }}
              />
              <NumField
                label={t('settings.swapDelay')}
                value={doc.swapDelay}
                placeholder={t('steps.default')}
                min={0}
                max={60}
                width={190}
                onChange={(v) =>
                  update({
                    swapDelay: v === undefined ? undefined : Math.round(v),
                  })
                }
              />
            </Box>
            <FormControlLabel
              control={
                <Switch
                  checked={doc.humanDelays}
                  onChange={(e) => update({ humanDelays: e.target.checked })}
                />
              }
              label={t('settings.human')}
            />
            <FormControlLabel
              control={
                <Switch
                  checked={doc.enemyEnergy}
                  onChange={(e) => update({ enemyEnergy: e.target.checked })}
                />
              }
              label={t('settings.enemyEnergy')}
            />
            <Box component="details">
              <Box
                component="summary"
                sx={{ cursor: 'pointer', fontSize: 14, opacity: 0.85 }}
              >
                {t('config.title')}
              </Box>
              <Button
                size="small"
                startIcon={<ContentCopyIcon />}
                onClick={() =>
                  navigator.clipboard?.writeText(config).catch(() => {})
                }
              >
                {t('config.copy')}
              </Button>
              <Box
                component="pre"
                sx={{
                  fontSize: 12,
                  overflow: 'auto',
                  maxHeight: 320,
                  bgcolor: '#0003',
                  p: 1,
                  borderRadius: 1,
                  m: 0,
                }}
              >
                {config}
              </Box>
            </Box>
            <Typography variant="caption" sx={{ opacity: 0.7 }}>
              {t('engine')}
            </Typography>
          </Box>
        </Collapse>
        {team.problems.length > 0 && (
          <Alert severity="warning" sx={{ py: 0 }}>
            {team.problems.map((p) => (
              <div key={p}>{p}</div>
            ))}
          </Alert>
        )}
      </CardContent>
    </CardThemed>
  )
}

// ---------------------------------------------------------------------------

const ITEM_PARAMS = itemParams as unknown as {
  weapons: Record<string, Record<string, string>>
  sets: Record<string, Record<string, string>>
}
const HURT_ELEMENTS = [
  'physical',
  'pyro',
  'hydro',
  'electro',
  'cryo',
  'anemo',
  'geo',
  'dendro',
]

/** gcsim `hurt every`: the enemy hits the active character */
function HurtEditor({
  doc,
  update,
}: {
  doc: RotationDoc
  update: (p: Partial<RotationDoc>) => void
}) {
  const { t } = useTranslation(NS)
  const h = doc.hurt
  const set = (p: Partial<HurtSettings>) =>
    update({
      hurt: {
        // gcsim's documented example: hurt every interval=480,720 amount=1,300
        everyMin: 8,
        everyMax: 12,
        amountMin: 1,
        amountMax: 300,
        element: 'physical',
        ...h,
        ...p,
      },
    })
  return (
    <Box
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        p: 1,
        borderRadius: 2,
        bgcolor: 'rgba(255,255,255,0.03)',
      }}
    >
      <FormControlLabel
        control={
          <Switch
            checked={!!h}
            onChange={(e) =>
              e.target.checked ? set({}) : update({ hurt: undefined })
            }
          />
        }
        label={t('hurt.on')}
      />
      {h && (
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <NumField
            label={t('hurt.everyMin')}
            value={h.everyMin}
            min={0}
            step={0.5}
            width={120}
            onChange={(v) => set({ everyMin: v ?? 0 })}
          />
          <NumField
            label={t('hurt.everyMax')}
            value={h.everyMax}
            min={0}
            step={0.5}
            width={120}
            onChange={(v) => set({ everyMax: v ?? 0 })}
          />
          <NumField
            label={t('hurt.amountMin')}
            value={h.amountMin}
            min={0}
            step={100}
            width={130}
            onChange={(v) => set({ amountMin: v ?? 0 })}
          />
          <NumField
            label={t('hurt.amountMax')}
            value={h.amountMax}
            min={0}
            step={100}
            width={130}
            onChange={(v) => set({ amountMax: v ?? 0 })}
          />
          <TextField
            select
            size="small"
            label={t('hurt.element')}
            value={h.element}
            onChange={(e) => set({ element: e.target.value })}
            sx={{ minWidth: 120 }}
          >
            {HURT_ELEMENTS.map((e) => (
              <MenuItem key={e} value={e}>
                {e}
              </MenuItem>
            ))}
          </TextField>
        </Box>
      )}
      <Typography variant="caption" sx={{ opacity: 0.75 }}>
        {t('hurt.tip')}
      </Typography>
    </Box>
  )
}

/** gcsim `+params` of each member's character line, weapon and artifact sets */
function MemberSettings({
  doc,
  team,
  update,
}: {
  doc: RotationDoc
  team: GcTeam
  update: (p: Partial<RotationDoc>) => void
}) {
  const { t } = useTranslation(NS)
  const { gender } = useDBMeta()
  const setParam = (
    tc: string,
    where: 'char' | 'weapon' | string,
    key: string,
    v: number | undefined
  ) => {
    const cur: MemberParams = { ...(doc.extra?.[tc] ?? {}) }
    const apply = (o: Record<string, number> | undefined) => {
      const { [key]: _, ...rest } = o ?? {}
      return v === undefined ? rest : { ...rest, [key]: Math.round(v) }
    }
    if (where === 'char') cur.char = apply(cur.char)
    else if (where === 'weapon') cur.weapon = apply(cur.weapon)
    else cur.sets = { ...cur.sets, [where]: apply(cur.sets?.[where]) }
    update({ extra: { ...doc.extra, [tc]: cur } })
  }
  const rows = team.members.map((m, i) => {
    const groups: {
      where: string
      title: string
      params: Record<string, string>
      values?: Record<string, number>
    }[] = []
    const x = doc.extra?.[m.teamCharId]
    const cp = m.info?.abilities['default']?.params
    if (cp && Object.keys(cp).length)
      groups.push({ where: 'char', title: m.key, params: cp, values: x?.char })
    const wp = m.weapon ? ITEM_PARAMS.weapons[m.weapon] : undefined
    if (wp && m.weapon)
      groups.push({
        where: 'weapon',
        title: m.weapon,
        params: wp,
        values: x?.weapon,
      })
    for (const sk of m.sets ?? []) {
      const sp = ITEM_PARAMS.sets[sk]
      if (sp)
        groups.push({ where: sk, title: sk, params: sp, values: x?.sets?.[sk] })
    }
    if (!groups.length) return null
    return (
      <Box
        key={m.teamCharId}
        sx={{
          p: 1,
          borderRadius: 2,
          bgcolor: 'rgba(255,255,255,0.03)',
          borderInlineStart: `3px solid ${SLOT_COLORS[i]}`,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', mb: 0.5 }}>
          <CharIconSide characterKey={m.key} sideMargin />
          <Typography variant="body2" sx={{ fontWeight: 600 }}>
            <CharacterName characterKey={m.key} gender={gender} />
          </Typography>
        </Box>
        {groups.map((g) => (
          <Box key={g.where} sx={{ mt: 0.5 }}>
            <Typography variant="caption" sx={{ opacity: 0.8 }}>
              {g.title}
            </Typography>
            {Object.entries(g.params).map(([k, desc]) => (
              <Box
                key={k}
                sx={{
                  display: 'flex',
                  gap: 1,
                  alignItems: 'center',
                  mt: 0.75,
                  fontSize: 12,
                }}
              >
                <NumField
                  label={k}
                  value={g.values?.[k]}
                  placeholder={t('steps.default')}
                  onChange={(v) => setParam(m.teamCharId, g.where, k, v)}
                />
                <span style={{ opacity: 0.85 }}>{desc}</span>
              </Box>
            ))}
          </Box>
        ))}
      </Box>
    )
  })
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {rows.some((r) => r) ? (
        rows
      ) : (
        <Typography variant="body2" sx={{ opacity: 0.7 }}>
          {t('member.none')}
        </Typography>
      )}
      {needsMovement(team.members.map((m) => m.gc)) && (
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
          <Box sx={{ flexShrink: 0 }}>
            <NumField
              label={t('member.movement')}
              value={doc.movement}
              placeholder={String(DEFAULT_MOVEMENT)}
              min={0}
              max={10}
              step={0.5}
              width={130}
              onChange={(v) => update({ movement: v })}
            />
          </Box>
          <Typography variant="caption" dir="auto">
            {t('member.movementTip')}
          </Typography>
        </Box>
      )}
      <Typography variant="caption" dir="auto" sx={{ opacity: 0.75 }}>
        {t('member.tip')}
      </Typography>
    </Box>
  )
}

/** label of a button: "E · Hold", "Charged · Cyclic hits" */
function useButtonLabel() {
  const { t } = useTranslation(NS)
  return (b: {
    action: GcAction
    option?: string
    cyclic?: boolean
    n1?: boolean
    surf?: boolean
  }) => {
    if (b.surf) return t('add.surf')
    const base = b.cyclic
      ? `${t(`action.${b.action}`)} · ${t('add.cyclic')}`
      : b.option
        ? `${t(`action.${b.action}`)} · ${b.option}`
        : t(`action.${b.action}`)
    return b.n1 ? `${t('add.n1')} ${base}` : base
  }
}

/** the button a stored step came from (matched on its variant params) */
function buttonOfStep(
  m: GcMember | undefined,
  s: RotStep
): ActionButton | undefined {
  if (!m?.info || s.action === 'wait') return undefined
  const bs = buttonsFor(m.gc, m.info, [s.action])
  if (s.cyclic !== undefined) return bs.find((b) => b.cyclic)
  const kinds = new Map(paramsOf(m.info, s.action).map((p) => [p.key, p.kind]))
  // the button whose own params the step carries (most specific first)
  const fits = bs
    .filter(
      (b) =>
        !b.cyclic &&
        Object.entries(b.params).every(([k, v]) =>
          kinds.get(k) === 'seconds' ? k in s.params : s.params[k] === v
        )
    )
    .sort((a, b) => Object.keys(b.params).length - Object.keys(a.params).length)
  return fits[0]
}

function ActionsPanel({
  doc,
  team,
  onAdd,
}: {
  doc: RotationDoc
  team: GcTeam
  onAdd: (s: RotStep) => void
}) {
  const { t } = useTranslation(NS)
  const { gender } = useDBMeta()
  const label = useButtonLabel()
  const [waitS, setWaitS] = useState(0.5)
  // everyone plunges in Xianyun's burst, some characters also on their own (kit.ts)
  const hasXianyun = team.members.some((m) => m.gc === 'xianyun')
  const [more, setMore] = useState(false)
  const isExtra = (gc: string, b: ActionButton) =>
    isPlunge(b.action)
      ? !hasXianyun && !ownPlungeButtons(gc).includes(b.action)
      : BASE_ACTIONS.includes(b.action) && !b.surf
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <SectionTitle n={1}>{t('add.title')}</SectionTitle>
      <Typography variant="caption" sx={{ opacity: 0.7, mt: -0.5 }}>
        {t('add.hint')}
      </Typography>
      {team.members.map((m, i) => (
        <Box
          key={m.teamCharId}
          sx={{
            display: 'flex',
            gap: 1,
            alignItems: 'center',
            flexWrap: 'wrap',
            p: 1,
            borderRadius: 2,
            bgcolor: 'rgba(255,255,255,0.03)',
            borderInlineStart: `3px solid ${SLOT_COLORS[i]}`,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 150 }}>
            <CharIconSide characterKey={m.key} sideMargin />
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              <CharacterName characterKey={m.key} gender={gender} />
            </Typography>
          </Box>
          {!m.info && (
            <Chip size="small" color="error" label={t('add.unsupported')} />
          )}
          <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', flex: 1 }}>
            {m.info &&
              buttonsFor(m.gc, m.info, actionsOf(m))
                .filter((b) => more || !isExtra(m.gc, b))
                .map((b) => (
                  <Chip
                    key={b.id}
                    size="small"
                    label={label(b)}
                    color={ACTION_COLOR[b.action] ?? 'default'}
                    variant={
                      ACTION_COLOR[b.action] && !b.option && !b.cyclic
                        ? 'filled'
                        : 'outlined'
                    }
                    onClick={() =>
                      onAdd({
                        id: uid(),
                        teamCharId: m.teamCharId,
                        action: b.action,
                        params: { ...b.params },
                        repeat: 1,
                        ...(b.cyclic ? { cyclic: 4 } : {}),
                      })
                    }
                  />
                ))}
          </Box>
        </Box>
      ))}
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        <Button
          size="small"
          sx={{ alignSelf: 'flex-start' }}
          onClick={() => setMore(!more)}
        >
          {more ? t('add.less') : t('add.more')}
        </Button>
        {more && (
          <Typography variant="caption" sx={{ opacity: 0.75 }}>
            {t('add.plungeTip')}
          </Typography>
        )}
      </Box>
      <Box
        sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}
      >
        <TextField
          size="small"
          type="number"
          label={t('add.waitSeconds')}
          value={waitS}
          slotProps={{ htmlInput: { min: 0, step: 0.1 } }}
          onChange={(e) => setWaitS(Math.max(0, +e.target.value))}
          sx={{ width: 140 }}
        />
        <Button
          size="small"
          variant="outlined"
          onClick={() => {
            const last = doc.steps[doc.steps.length - 1]
            const tc = last?.teamCharId ?? team.members[0]?.teamCharId
            if (tc)
              onAdd({
                id: uid(),
                teamCharId: tc,
                action: 'wait',
                params: { f: Math.round(waitS * 60) },
                repeat: 1,
              })
          }}
        >
          {t('add.wait')}
        </Button>
        <Box
          component="details"
          sx={{ fontSize: 12, opacity: 0.75, flexBasis: '100%' }}
        >
          <Box component="summary" sx={{ cursor: 'pointer' }}>
            {t('add.frames')}
          </Box>
          <Box sx={{ mt: 0.5 }}>{t('add.framesHint')}</Box>
          {team.members.map((m) =>
            m.info?.frameSources.length ? (
              <Box key={m.teamCharId} sx={{ mt: 0.5 }}>
                <b>{m.key}</b>:{' '}
                {m.info.frameSources.map((f, k) => (
                  <span key={`${k}-${f.count ?? f.video}`}>
                    {k > 0 && ' · '}
                    {f.count ? (
                      <Link href={f.count} target="_blank" rel="noreferrer">
                        {f.count_credit ?? 'count'}
                      </Link>
                    ) : null}
                    {f.video ? (
                      <>
                        {' '}
                        (
                        <Link href={f.video} target="_blank" rel="noreferrer">
                          video
                        </Link>
                        )
                      </>
                    ) : null}
                  </span>
                ))}
              </Box>
            ) : null
          )}
        </Box>
      </Box>
    </Box>
  )
}

// ---------------------------------------------------------------------------

/** number field that keeps what is typed until it is a valid number */
function NumField({
  label,
  value,
  onChange,
  min,
  max,
  step = 1,
  width = 92,
  placeholder,
}: {
  label: string
  value: number | undefined
  onChange: (v: number | undefined) => void
  min?: number
  max?: number
  step?: number
  width?: number
  placeholder?: string
}) {
  const compact = { '& input': { py: 0.5 } }
  return (
    <TextField
      size="small"
      type="number"
      label={label}
      placeholder={placeholder}
      value={value ?? ''}
      slotProps={{
        htmlInput: { min, max, step },
        inputLabel: { shrink: true },
      }}
      onChange={(e) => {
        if (e.target.value === '') return onChange(undefined)
        let v = +e.target.value
        if (!Number.isFinite(v)) return
        if (min !== undefined) v = Math.max(min, v)
        if (max !== undefined) v = Math.min(max, v)
        onChange(v)
      }}
      sx={{ width, ...compact }}
    />
  )
}

function StepsList({
  doc,
  team,
  notes,
  setSteps,
}: {
  doc: RotationDoc
  team: GcTeam
  /** of the last sample run */
  notes?: SampleNotes
  setSteps: (s: RotStep[]) => void
}) {
  const { t } = useTranslation(NS)
  const label = useButtonLabel()
  const idx = new Map(team.members.map((m, i) => [m.teamCharId, i]))
  const set = (id: string, p: Partial<RotStep>) =>
    setSteps(doc.steps.map((s) => (s.id === id ? { ...s, ...p } : s)))
  const setParam = (s: RotStep, k: string, v: number | undefined) => {
    const { [k]: _, ...rest } = s.params
    set(s.id, { params: v === undefined ? rest : { ...rest, [k]: v } })
  }
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= doc.steps.length) return
    const arr = [...doc.steps]
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
    setSteps(arr)
  }
  const [confirm, setConfirm] = useState(false)
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <SectionTitle n={2}>
          {t('steps.title', { count: doc.steps.length })}
        </SectionTitle>
        <Box sx={{ flexGrow: 1 }} />
        <Button
          size="small"
          color="error"
          disabled={!doc.steps.length}
          onBlur={() => setConfirm(false)}
          onClick={() => {
            if (confirm) {
              setSteps([])
              setConfirm(false)
            } else setConfirm(true)
          }}
        >
          {confirm ? t('steps.confirmClear') : t('steps.clear')}
        </Button>
      </Box>
      {doc.steps.length === 0 && (
        <Typography variant="body2" sx={{ opacity: 0.6 }}>
          {t('run.empty')}
        </Typography>
      )}
      {notes && doc.steps.length > 0 && (
        <Typography
          variant="caption"
          dir="auto"
          sx={{ opacity: 0.7, mt: -0.5 }}
        >
          {t('note.tip')}
        </Typography>
      )}
      {doc.steps.some(canSkipIfNotReady) && (
        <Typography
          variant="caption"
          dir="auto"
          sx={{ opacity: 0.7, mt: -0.5 }}
        >
          {t('steps.skipTip')}
        </Typography>
      )}
      {doc.steps.map((s, i) => {
        const mi = idx.get(s.teamCharId) ?? 0
        const m = team.members[mi]
        const btn = buttonOfStep(m, s)
        const ps = s.action === 'wait' ? [] : paramsOf(m?.info, s.action)
        // simple inputs: counts, and the hold time of a Hold button where it changes something
        const simple =
          s.cyclic !== undefined
            ? []
            : ps.filter(
                (p) =>
                  p.kind === 'count' ||
                  (p.kind === 'seconds' &&
                    s.params[p.key] !== undefined &&
                    (s.params[p.key] > 1 ||
                      (!!m && HOLD_LENGTH_MATTERS.has(m.gc))))
              )
        // the hit on the way down
        const collision =
          isPlunge(s.action) && ps.some((p) => p.key === 'collision')
        const advanced = ps.filter(
          (p) => !simple.includes(p) && !(collision && p.key === 'collision')
        )
        const note = m?.info?.abilities[s.action]?.note
        const ends = m && s.action !== 'wait' ? endingsFor(m.gc, s) : undefined
        return (
          <Box
            key={s.id}
            sx={{
              display: 'flex',
              gap: 1,
              alignItems: 'center',
              flexWrap: 'wrap',
              px: 1,
              py: 0.75,
              borderRadius: 2,
              bgcolor: 'rgba(255,255,255,0.04)',
              borderInlineStart: `3px solid ${SLOT_COLORS[mi]}`,
            }}
          >
            <Typography
              variant="caption"
              sx={{ width: 22, textAlign: 'center', opacity: 0.6 }}
            >
              {i + 1}
            </Typography>
            {m && <CharIconSide characterKey={m.key} />}
            <Chip
              size="small"
              color={
                s.action === 'wait'
                  ? 'default'
                  : (ACTION_COLOR[s.action] ?? 'default')
              }
              label={
                s.action === 'wait'
                  ? t('action.wait')
                  : label(btn ?? { action: s.action })
              }
            />
            {s.action === 'wait' ? (
              <NumField
                label={t('steps.seconds')}
                value={+((s.params.f ?? 0) / 60).toFixed(2)}
                min={0}
                step={0.1}
                onChange={(v) =>
                  set(s.id, { params: { f: Math.round((v ?? 0) * 60) } })
                }
              />
            ) : (
              <NumField
                label={t('steps.repeat')}
                value={s.repeat}
                min={1}
                width={76}
                onChange={(v) =>
                  set(s.id, { repeat: Math.max(1, Math.round(v ?? 1)) })
                }
              />
            )}
            {s.cyclic !== undefined && (
              <NumField
                label={t('steps.cyclic')}
                value={Math.max((m && CYCLIC_MIN[m.gc]) ?? 1, s.cyclic)}
                min={(m && CYCLIC_MIN[m.gc]) ?? 1}
                max={(m && CYCLIC_MAX[m.gc]) ?? 9}
                width={110}
                onChange={(v) =>
                  set(s.id, {
                    cyclic: Math.max(
                      (m && CYCLIC_MIN[m.gc]) ?? 1,
                      Math.round(v ?? 1)
                    ),
                  })
                }
              />
            )}
            {ends && (
              <Select
                size="small"
                value={
                  s.ending && ends.options.includes(s.ending)
                    ? s.ending
                    : ends.def
                }
                onChange={(e) =>
                  set(s.id, { ending: e.target.value as Ending })
                }
                sx={{ minWidth: 130, '& .MuiSelect-select': { py: 0.75 } }}
              >
                {ends.options.map((o) => (
                  <MenuItem key={o} value={o}>
                    {t(`ending.${o}`)}
                  </MenuItem>
                ))}
              </Select>
            )}
            {simple.map((p) =>
              p.kind === 'seconds' ? (
                <NumField
                  key={p.key}
                  label={t('steps.holdSeconds')}
                  value={+((s.params[p.key] ?? 0) / 60).toFixed(2)}
                  min={((p.min ?? 1) || 1) / 60}
                  max={p.max !== undefined ? p.max / 60 : undefined}
                  step={0.1}
                  width={110}
                  onChange={(v) =>
                    setParam(
                      s,
                      p.key,
                      Math.max(p.min ?? 1, Math.round((v ?? 0) * 60)) || 1
                    )
                  }
                />
              ) : (
                <NumField
                  key={p.key}
                  label={p.key.replace(/_/g, ' ')}
                  value={s.params[p.key]}
                  placeholder={
                    p.def !== undefined ? String(p.def) : t('steps.default')
                  }
                  min={p.min ?? 0}
                  max={p.max}
                  onChange={(v) =>
                    setParam(s, p.key, v === undefined ? v : Math.round(v))
                  }
                />
              )
            )}
            {collision && (
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={!!s.params.collision}
                    onChange={(e) =>
                      setParam(s, 'collision', e.target.checked ? 1 : 0)
                    }
                  />
                }
                label={t('steps.collision')}
                slotProps={{ typography: { variant: 'body2' } }}
                sx={{ mx: 0 }}
              />
            )}
            {canSkipIfNotReady(s) && (
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={!!s.skipIfNotReady}
                    onChange={(e) =>
                      set(s.id, {
                        skipIfNotReady: e.target.checked || undefined,
                      })
                    }
                  />
                }
                label={t('steps.skip')}
                slotProps={{ typography: { variant: 'body2' } }}
                sx={{ mx: 0 }}
              />
            )}
            <Box sx={{ ml: 'auto', display: 'flex' }}>
              <IconButton
                size="small"
                onClick={() => move(i, -1)}
                disabled={i === 0}
              >
                <ArrowUpwardIcon fontSize="inherit" />
              </IconButton>
              <IconButton
                size="small"
                onClick={() => move(i, 1)}
                disabled={i === doc.steps.length - 1}
              >
                <ArrowDownwardIcon fontSize="inherit" />
              </IconButton>
              <IconButton
                size="small"
                title={t('steps.duplicate')}
                onClick={() =>
                  setSteps([
                    ...doc.steps.slice(0, i + 1),
                    { ...s, id: uid() },
                    ...doc.steps.slice(i + 1),
                  ])
                }
              >
                <ContentCopyIcon fontSize="inherit" />
              </IconButton>
              <IconButton
                size="small"
                color="error"
                title={t('steps.delete')}
                onClick={() => setSteps(doc.steps.filter((x) => x.id !== s.id))}
              >
                <DeleteIcon fontSize="inherit" />
              </IconButton>
            </Box>
            {notes && <StepNoteLine step={s} sample={notes} />}
            {(simple.length > 0 ||
              advanced.length > 0 ||
              s.cyclic !== undefined ||
              ends ||
              note) && (
              <Box
                component="details"
                sx={{ flexBasis: '100%', fontSize: 12, opacity: 0.85, pl: 4 }}
              >
                <Box component="summary" sx={{ cursor: 'pointer' }}>
                  {t('steps.more')}
                </Box>
                {s.cyclic !== undefined && (
                  <Box sx={{ mt: 0.5 }}>{t('steps.cyclicTip')}</Box>
                )}
                {ends && (
                  <Box sx={{ mt: 0.5 }}>
                    {t(`endingTip.${m?.gc}`, { defaultValue: '' })}
                  </Box>
                )}
                {simple.map((p) => (
                  <Box key={p.key} sx={{ mt: 0.5 }}>
                    <b>
                      {p.kind === 'seconds' ? t('steps.holdSeconds') : p.key}
                    </b>
                    : {p.desc || t('steps.noDesc')}
                  </Box>
                ))}
                {note ? (
                  <Box sx={{ mt: 0.5, fontStyle: 'italic' }}>{note}</Box>
                ) : null}
                {advanced.length > 0 && s.cyclic === undefined && (
                  <>
                    <Box sx={{ mt: 1, opacity: 0.8 }}>
                      {t('steps.emptyDefault')}
                    </Box>
                    {advanced.map((p) => (
                      <Box
                        key={p.key}
                        sx={{
                          mt: 0.75,
                          display: 'flex',
                          gap: 1,
                          alignItems: 'center',
                        }}
                      >
                        <NumField
                          label={p.key}
                          value={s.params[p.key]}
                          placeholder={t('steps.default')}
                          onChange={(v) =>
                            setParam(
                              s,
                              p.key,
                              v === undefined ? v : Math.round(v)
                            )
                          }
                        />
                        <span>{p.desc || t('steps.noDesc')}</span>
                      </Box>
                    ))}
                  </>
                )}
              </Box>
            )}
          </Box>
        )
      })}
    </Box>
  )
}

// ---------------------------------------------------------------------------

type ResultTab =
  | 'overview'
  | 'rotations'
  | 'timeline'
  | 'energy'
  | 'buffs'
  | 'aura'
  | 'actions'
  | 'hits'
const RESULT_TABS: {
  key: ResultTab
  icon: ReactElement
  needsSample: boolean
}[] = [
  { key: 'overview', icon: <InsightsIcon />, needsSample: false },
  { key: 'rotations', icon: <RepeatIcon />, needsSample: true },
  { key: 'timeline', icon: <TimelineIcon />, needsSample: true },
  { key: 'energy', icon: <BoltIcon />, needsSample: true },
  { key: 'buffs', icon: <AutoAwesomeIcon />, needsSample: true },
  { key: 'aura', icon: <WavesIcon />, needsSample: true },
  { key: 'actions', icon: <ListAltIcon />, needsSample: true },
  { key: 'hits', icon: <GpsFixedIcon />, needsSample: true },
]

function ResultsCard({
  stats,
  sample,
  team,
  doc,
  update,
}: {
  stats?: GcStats
  sample?: ParsedSample
  team: GcTeam
  doc: RotationDoc
  update: (p: Partial<RotationDoc>) => void
}) {
  const { t } = useTranslation(NS)
  const [tab, setTab] = useState<ResultTab>(stats ? 'overview' : 'timeline')
  const [loopSel, setLoopSel] = useState(-1)
  const s = sample
  const loops = s
    ? s.loops.map((f, k) => ({ start: f, end: s.loops[k + 1] ?? s.endFrame }))
    : []
  const range: [number, number] =
    s && loopSel >= 0 && loops[loopSel]
      ? [loops[loopSel].start, loops[loopSel].end]
      : [0, s?.endFrame ?? 0]
  const current = RESULT_TABS.find((x) => x.key === tab)
  return (
    <CardThemed bgt="light" sx={{ overflow: 'visible' }}>
      <Box
        sx={{
          position: 'sticky',
          top: 0,
          zIndex: 3,
          bgcolor: 'neutral800.main',
          borderTopLeftRadius: 'inherit',
          borderTopRightRadius: 'inherit',
          borderBottom: '1px solid rgba(255,255,255,0.12)',
          boxShadow: '0 4px 12px rgba(0,0,0,0.35)',
        }}
      >
        <Tabs
          value={tab}
          onChange={(_, v) => setTab(v)}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          sx={{
            minHeight: 60,
            px: 0.5,
            '& .MuiTabs-indicator': { height: 3, borderRadius: 3 },
            '& .MuiTab-root': {
              minHeight: 60,
              minWidth: 84,
              textTransform: 'none',
              fontWeight: 600,
              borderRadius: 2,
              my: 0.5,
              mx: 0.25,
              opacity: 0.75,
            },
            '& .MuiTab-root.Mui-selected': {
              opacity: 1,
              bgcolor: 'rgba(51,140,237,0.16)',
            },
          }}
        >
          {RESULT_TABS.map((x) => (
            <Tab
              key={x.key}
              value={x.key}
              icon={x.icon}
              iconPosition="top"
              label={t(`tabs.${x.key}`)}
              disabled={x.needsSample ? !s : false}
            />
          ))}
        </Tabs>
      </Box>
      <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {current?.needsSample && s && (
          <Box
            sx={{
              display: 'flex',
              gap: 1,
              alignItems: 'center',
              flexWrap: 'wrap',
            }}
          >
            <Select
              size="small"
              value={loopSel}
              onChange={(e) => setLoopSel(+e.target.value)}
              sx={{ minWidth: 220 }}
            >
              <MenuItem value={-1}>{t('sample.whole')}</MenuItem>
              {loops.map((l, k) => (
                <MenuItem key={l.start} value={k}>
                  {t('sample.loopN', {
                    n: k + 1,
                    from: fmt(sec(l.start), 2),
                    len: fmt(sec(l.end - l.start), 2),
                  })}
                </MenuItem>
              ))}
            </Select>
            <Button
              size="small"
              onClick={() =>
                update({ seed: String(Math.floor(Math.random() * 1e9)) })
              }
            >
              {t('sample.newSeed')}
            </Button>
            <Typography variant="caption" sx={{ opacity: 0.6 }}>
              {t('sample.seedNote', { seed: doc.seed })}
            </Typography>
          </Box>
        )}
        {tab === 'overview' &&
          (stats ? (
            <StatsOverview s={stats} team={team} />
          ) : (
            <Typography variant="body2" sx={{ opacity: 0.7 }}>
              {t('run.runToSee')}
            </Typography>
          ))}
        {s && tab === 'rotations' && (
          <RotationsTab
            s={s}
            loops={loops}
            loopSel={loopSel}
            setLoopSel={setLoopSel}
          />
        )}
        {s && tab === 'timeline' && (
          <Timeline
            s={s}
            range={range}
            hoverHint={t('sample.hover')}
            buffTitle={t('sample.tab.buffs')}
          />
        )}
        {s && tab === 'energy' && <EnergyTab s={s} range={range} />}
        {s && tab === 'buffs' && <BuffTable s={s} range={range} />}
        {s && tab === 'aura' && <AuraTab s={s} range={range} />}
        {s && tab === 'actions' && <ActionsTab s={s} range={range} />}
        {s && tab === 'hits' && <HitsTab s={s} range={range} />}
      </CardContent>
    </CardThemed>
  )
}

function StatTile({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: 'rgba(255,255,255,0.04)' }}>
      <Typography variant="caption" sx={{ opacity: 0.7 }}>
        {label}
      </Typography>
      <Typography variant="h6" sx={{ fontWeight: 700 }}>
        {value}
      </Typography>
    </Box>
  )
}

function StatsOverview({ s, team }: { s: GcStats; team: GcTeam }) {
  const { t } = useTranslation(NS)
  const { gender } = useDBMeta()
  const total = s.dps?.mean ?? 0
  const cdps = s.character_dps ?? []
  const max = Math.max(...cdps.map((c) => c.mean ?? 0), 1)
  const warnings = Object.entries(s.warnings ?? {}).filter(([, v]) => v)
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 1,
        }}
      >
        <StatTile
          label={t('stats.dps')}
          value={`${fmt(total)} ± ${fmt(s.dps?.sd ?? 0)}`}
        />
        <StatTile
          label={t('stats.duration')}
          value={`${fmt(s.duration?.mean ?? 0, 1)}s`}
        />
        <StatTile
          label={t('stats.iterations')}
          value={fmt(s.iterations ?? 0)}
        />
      </Box>
      {team.members.map((m, i) => {
        const fa = s.failed_actions?.[i] ?? {}
        const waits = (
          [
            ['waitEnergy', fa['insufficient_energy']?.mean],
            ['waitSkill', fa['skill_cd']?.mean],
            ['waitBurst', fa['burst_cd']?.mean],
            ['waitSwap', fa['swap_cd']?.mean],
          ] as [string, number | undefined][]
        ).filter(([, v]) => (v ?? 0) > 0.005)
        return (
          <Box
            key={m.teamCharId}
            sx={{
              p: 1.25,
              borderRadius: 2,
              bgcolor: 'rgba(255,255,255,0.03)',
              borderInlineStart: `3px solid ${SLOT_COLORS[i]}`,
            }}
          >
            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                flexWrap: 'wrap',
              }}
            >
              <Box
                sx={{ display: 'flex', alignItems: 'center', minWidth: 150 }}
              >
                <CharIconSide characterKey={m.key} sideMargin />
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  <CharacterName characterKey={m.key} gender={gender} />
                </Typography>
              </Box>
              <Box
                sx={{
                  flex: 1,
                  minWidth: 120,
                  height: 10,
                  bgcolor: '#ffffff12',
                  borderRadius: 5,
                  overflow: 'hidden',
                }}
              >
                <Box
                  sx={{
                    width: `${((cdps[i]?.mean ?? 0) / max) * 100}%`,
                    height: '100%',
                    bgcolor: SLOT_COLORS[i],
                  }}
                />
              </Box>
              <Typography
                variant="body2"
                sx={{ minWidth: 150, textAlign: 'end' }}
              >
                <b>{fmt(cdps[i]?.mean ?? 0)}</b> DPS ·{' '}
                {fmt(total ? ((cdps[i]?.mean ?? 0) / total) * 100 : 0, 1)}%
              </Typography>
            </Box>
            <Box
              sx={{
                display: 'flex',
                gap: 2,
                flexWrap: 'wrap',
                mt: 0.75,
                fontSize: 12,
                opacity: 0.8,
              }}
            >
              <span>
                {t('stats.fieldTime')}: {fmt(s.field_time?.[i]?.mean ?? 0, 1)}s
              </span>
              <span>
                {t('stats.endEnergy')}:{' '}
                {fmt(s.end_stats?.[i]?.ending_energy?.mean ?? 0, 1)}
              </span>
              {waits.map(([k, v]) => (
                <Box component="span" key={k} sx={{ color: 'warning.main' }}>
                  {t(`stats.${k}`)}: {fmt(v ?? 0, 2)}s
                </Box>
              ))}
            </Box>
            <Box component="details" sx={{ mt: 0.5, fontSize: 12 }}>
              <Box component="summary" sx={{ cursor: 'pointer', opacity: 0.8 }}>
                {t('stats.sources')} · {t('stats.energySources')}
              </Box>
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                  gap: 2,
                  mt: 0.5,
                }}
              >
                <Box>
                  {Object.entries(s.source_dps?.[i]?.sources ?? {})
                    .sort((a, b) => (b[1].mean ?? 0) - (a[1].mean ?? 0))
                    .map(([k, v]) => (
                      <Box
                        key={k}
                        sx={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: 1,
                        }}
                      >
                        <span>{k}</span>
                        <span>{fmt(v.mean ?? 0)}</span>
                      </Box>
                    ))}
                </Box>
                <Box>
                  {Object.entries(s.total_source_energy?.[i]?.sources ?? {})
                    .sort((a, b) => (b[1].mean ?? 0) - (a[1].mean ?? 0))
                    .map(([k, v]) => (
                      <Box
                        key={k}
                        sx={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: 1,
                        }}
                      >
                        <span>{k}</span>
                        <span>{fmt(v.mean ?? 0, 1)}</span>
                      </Box>
                    ))}
                </Box>
              </Box>
            </Box>
          </Box>
        )
      })}
      {warnings.length > 0 && (
        <Alert severity="warning">
          {warnings.map(([k]) => (
            <div key={k}>{t(`stats.warn.${k}`, { defaultValue: k })}</div>
          ))}
        </Alert>
      )}
    </Box>
  )
}

function RotationsTab({
  s,
  loops,
  loopSel,
  setLoopSel,
}: {
  s: ParsedSample
  loops: { start: number; end: number }[]
  loopSel: number
  setLoopSel: (n: number) => void
}) {
  const { t } = useTranslation(NS)
  // every repeat is complete: the run ends when the last action is done
  const complete = loops
  const avgLen = complete.length
    ? complete.reduce((a, l) => a + l.end - l.start, 0) / complete.length
    : 0
  const dmgIn = (a: number, b: number) =>
    s.hits
      .filter((h) => h.frame >= a && h.frame < b)
      .reduce((x, h) => x + h.damage, 0)
  return (
    <Box>
      <Typography variant="body2" sx={{ mb: 1 }}>
        {t('sample.loops', { n: complete.length, len: fmt(sec(avgLen), 2) })}
      </Typography>
      <TableContainer sx={{ maxHeight: 420 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              {['loop', 'start', 'length', 'damage', 'dps'].map((k) => (
                <TableCell key={k}>{t(`sample.col.${k}`)}</TableCell>
              ))}
              {s.team.map((nm, i) => (
                <TableCell key={nm} sx={{ color: SLOT_COLORS[i] }}>
                  {t('sample.col.burstEnergy', { name: nm })}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {loops.map((l, k) => {
              const dmg = dmgIn(l.start, l.end)
              return (
                <TableRow
                  key={l.start}
                  hover
                  selected={k === loopSel}
                  onClick={() => setLoopSel(k)}
                  sx={{ cursor: 'pointer' }}
                >
                  <TableCell>{k + 1}</TableCell>
                  <TableCell>{fmt(sec(l.start), 2)}s</TableCell>
                  <TableCell>
                    {fmt(sec(l.end - l.start), 2)}s ({l.end - l.start}f)
                  </TableCell>
                  <TableCell>{fmt(dmg)}</TableCell>
                  <TableCell>
                    {fmt(l.end > l.start ? dmg / sec(l.end - l.start) : 0)}
                  </TableCell>
                  {s.team.map((nm, i) => (
                    <TableCell key={nm}>
                      {s.bursts
                        .filter(
                          (b) =>
                            b.member === i &&
                            b.frame >= l.start &&
                            b.frame < l.end
                        )
                        .map((b) => `${fmt(b.energy, 1)}/${b.max}`)
                        .join(', ')}
                    </TableCell>
                  ))}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography
        variant="caption"
        sx={{ display: 'block', mt: 1, opacity: 0.6 }}
      >
        {t('sample.hint')}
      </Typography>
    </Box>
  )
}

function EnergyTab({ s, range }: { s: ParsedSample; range: [number, number] }) {
  const { t } = useTranslation(NS)
  return (
    <Box>
      <EnergyChart s={s} range={range} />
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
          gap: 1,
          mt: 1,
        }}
      >
        {s.team.map((nm, i) => (
          <Box
            key={nm}
            sx={{ p: 1, borderRadius: 2, bgcolor: 'rgba(255,255,255,0.03)' }}
          >
            <Typography variant="subtitle2" sx={{ color: SLOT_COLORS[i] }}>
              {nm} — {t('stats.energySources')}
            </Typography>
            {Object.entries(s.energySources[i] ?? {})
              .sort((a, b) => b[1] - a[1])
              .map(([k, v]) => (
                <Box
                  key={k}
                  sx={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 12,
                  }}
                >
                  <span>{k}</span>
                  <span>{fmt(v, 1)}</span>
                </Box>
              ))}
          </Box>
        ))}
      </Box>
    </Box>
  )
}

function ActionsTab({
  s,
  range,
}: {
  s: ParsedSample
  range: [number, number]
}) {
  const { t } = useTranslation(NS)
  return (
    <TableContainer sx={{ maxHeight: 480 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            {['start', 'char', 'action', 'frames', 'end'].map((k) => (
              <TableCell key={k}>{t(`sample.act.${k}`)}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {s.actions
            .filter((a) => a.start >= range[0] && a.start < range[1])
            .map((a) => {
              const waits = s.notReady.filter(
                (r) => r.frame >= a.start && r.frame < a.end
              ).length
              return (
                <TableRow key={a.start}>
                  <TableCell>{fmt(sec(a.start), 2)}s</TableCell>
                  <TableCell sx={{ color: SLOT_COLORS[a.member] }}>
                    {s.team[a.member]}
                  </TableCell>
                  <TableCell>{a.label}</TableCell>
                  <TableCell>
                    {a.end - a.start}f ({fmt(sec(a.end - a.start), 2)}s)
                    {waits > 0 && (
                      <Chip
                        size="small"
                        color="error"
                        label={t('sample.act.waited')}
                        sx={{ ml: 1, height: 18 }}
                      />
                    )}
                  </TableCell>
                  <TableCell>{fmt(sec(a.end), 2)}s</TableCell>
                </TableRow>
              )
            })}
        </TableBody>
      </Table>
    </TableContainer>
  )
}

function HitsTab({ s, range }: { s: ParsedSample; range: [number, number] }) {
  const { t } = useTranslation(NS)
  return (
    <TableContainer sx={{ maxHeight: 480 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            {['time', 'char', 'abil', 'ele', 'reaction', 'crit', 'dmg'].map(
              (k) => (
                <TableCell key={k}>{t(`sample.hit.${k}`)}</TableCell>
              )
            )}
          </TableRow>
        </TableHead>
        <TableBody>
          {s.hits
            .filter((h) => h.frame >= range[0] && h.frame < range[1])
            .map((h, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: hits have no id
              <TableRow key={`${h.frame}-${k}`}>
                <TableCell>{fmt(sec(h.frame), 2)}s</TableCell>
                <TableCell sx={{ color: SLOT_COLORS[h.member] }}>
                  {s.team[h.member] ?? '—'}
                </TableCell>
                <TableCell>{h.abil}</TableCell>
                <TableCell>{h.ele}</TableCell>
                <TableCell>
                  {[h.amp, h.cata].filter(Boolean).join(' ')}
                </TableCell>
                <TableCell>{h.crit ? '✓' : ''}</TableCell>
                <TableCell>
                  <b>{fmt(h.damage)}</b>
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
    </TableContainer>
  )
}

function BuffTable({ s, range }: { s: ParsedSample; range: [number, number] }) {
  const { t } = useTranslation(NS)
  const [f0, f1] = range
  const rows = new Map<
    string,
    {
      member: number
      key: string
      count: number
      uptime: number
      refreshed: number
    }
  >()
  for (const b of s.statuses) {
    const a = Math.max(b.start, f0)
    const e = Math.min(b.end, f1)
    if (e <= a) continue
    const id = `${b.member}|${b.key}`
    const r = rows.get(id) ?? {
      member: b.member,
      key: b.key,
      count: 0,
      uptime: 0,
      refreshed: 0,
    }
    r.count++
    r.uptime += e - a
    r.refreshed += b.refreshed
    rows.set(id, r)
  }
  const span = Math.max(1, f1 - f0)
  return (
    <TableContainer sx={{ maxHeight: 480 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            {['owner', 'key', 'count', 'refreshed', 'uptime'].map((k) => (
              <TableCell key={k}>{t(`sample.buff.${k}`)}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {[...rows.values()]
            .sort((a, b) => b.uptime - a.uptime)
            .map((r) => (
              <TableRow key={`${r.member}|${r.key}`}>
                <TableCell
                  sx={{
                    color: r.member >= 0 ? SLOT_COLORS[r.member] : undefined,
                  }}
                >
                  {r.member >= 0 ? s.team[r.member] : t('sample.buff.global')}
                </TableCell>
                <TableCell>{r.key}</TableCell>
                <TableCell>{r.count}</TableCell>
                <TableCell>{r.refreshed}</TableCell>
                <TableCell>
                  {fmt(sec(r.uptime), 2)}s ({fmt((r.uptime / span) * 100, 0)}%)
                </TableCell>
              </TableRow>
            ))}
        </TableBody>
      </Table>
    </TableContainer>
  )
}

function AuraTab({ s, range }: { s: ParsedSample; range: [number, number] }) {
  const { t } = useTranslation(NS)
  const [f0, f1] = range
  const fmtAura = (a: Record<string, number>) =>
    Object.entries(a)
      .map(([k, v]) => `${k} ${fmt(v / 25, 2)}U`)
      .join(' · ') || '—'
  // which aura the hit reacted with = the aura modifiers gcsim reduced on this application
  const REACTION: Record<string, string> = {
    'pyro>hydro': 'vaporize',
    'hydro>pyro': 'vaporize',
    'pyro>cryo': 'melt',
    'cryo>pyro': 'melt',
    'pyro>frozen': 'melt',
    'electro>pyro': 'overload',
    'pyro>electro': 'overload',
    'electro>cryo': 'superconduct',
    'cryo>electro': 'superconduct',
    'electro>frozen': 'superconduct',
    'electro>hydro': 'electrocharged',
    'hydro>electro': 'electrocharged',
    'hydro>cryo': 'freeze',
    'cryo>hydro': 'freeze',
    'dendro>hydro': 'bloom',
    'hydro>dendro': 'bloom',
    'dendro>pyro': 'burning',
    'pyro>dendro': 'burning',
    'electro>dendro': 'quicken',
    'dendro>electro': 'quicken',
    'electro>quicken': 'aggravate',
    'dendro>quicken': 'spread',
  }
  const reactions = (a: ParsedSample['applications'][number]) =>
    Object.entries(a.before)
      .filter(([k, v]) => v - (a.after[k] ?? 0) > 0.01)
      .map(([k, v]) => {
        const name =
          REACTION[`${a.ele}>${k}`] ??
          (a.ele === 'anemo'
            ? `swirl-${k}`
            : a.ele === 'geo'
              ? `crystallize-${k}`
              : k)
        return `${name} (−${fmt((v - (a.after[k] ?? 0)) / 25, 2)}U ${k})`
      })
      .join(' · ')
  const apps = s.applications.filter((a) => a.frame >= f0 && a.frame < f1)
  return (
    <Box>
      <Typography
        variant="caption"
        sx={{ display: 'block', opacity: 0.75, mb: 1 }}
      >
        {t('sample.aura.hint')}
      </Typography>
      <AuraChart s={s} range={range} />
      <TableContainer sx={{ maxHeight: 480, mt: 1 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              {[
                'time',
                'char',
                'abil',
                'applied',
                'before',
                'after',
                'reaction',
              ].map((k) => (
                <TableCell key={k}>{t(`sample.aura.${k}`)}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {apps.map((a, k) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: applications have no id
              <TableRow key={`${a.frame}-${k}`}>
                <TableCell>{fmt(sec(a.frame), 2)}s</TableCell>
                <TableCell sx={{ color: SLOT_COLORS[a.member] }}>
                  {s.team[a.member] ?? '—'}
                </TableCell>
                <TableCell>{a.abil}</TableCell>
                <TableCell>
                  {a.ele} {fmt(a.dur / 25, 2)}U
                </TableCell>
                <TableCell>{fmtAura(a.before)}</TableCell>
                <TableCell>{fmtAura(a.after)}</TableCell>
                <TableCell>{reactions(a)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
    </Box>
  )
}
