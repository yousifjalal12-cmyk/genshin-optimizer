import { CardThemed } from '@genshin-optimizer/common/ui'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { useDatabase, useDBMeta, useTeam } from '@genshin-optimizer/gi/db-ui'
import {
  CharacterName,
  CharIconSide,
  getTeamDataCalc,
} from '@genshin-optimizer/gi/ui'
import AddIcon from '@mui/icons-material/Add'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import DeleteIcon from '@mui/icons-material/Delete'
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  CardContent,
  Checkbox,
  Chip,
  FormControlLabel,
  IconButton,
  LinearProgress,
  ListSubheader,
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
  Tooltip,
  Typography,
} from '@mui/material'
import {
  type ReactNode,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import { type BuffLane, ELE_COLOR, EnergyChart, fmt, Timeline } from './Charts'
import {
  activeRulesFor,
  type HitOption,
  listHitOptions,
  listMechanics,
  type Member,
  membersOf,
  type RotationResult,
  simulateRotation,
  TeamEvaluator,
} from './calc'
import {
  type CondEntry,
  condId,
  gearOf,
  listConditionals,
  type MemberGear,
} from './conditionals'
import { type ActionTpl, instantiate, templatesFor } from './templates'
import {
  type BuffWindow,
  migrateRotation,
  type RotationDoc,
  type RotHit,
  type RotReaction,
} from './types'

const NS = 'page_team_rotation'
const SLOT_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05']
const uid = () => Math.random().toString(36).slice(2, 10)
const r2 = (n: number) => Math.round(n * 100) / 100
const legacyKey = (teamId: string) => `go_team_rotation_${teamId}`

// ---------------------------------------------------------------------------
// persistence: the rotation lives on GO's Team document (exported/imported with the team)

function useRotationDoc(teamId: string) {
  const database = useDatabase()
  const team = useTeam(teamId)
  const stored = team?.rotation
  const [doc, setLocal] = useState<RotationDoc>(() => migrateRotation(stored))
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const pending = useRef(false)

  // one-time migration from the browser-only storage of the first version
  useEffect(() => {
    if (stored) return
    try {
      const raw = localStorage.getItem(legacyKey(teamId))
      if (!raw) return
      const migrated = migrateRotation(JSON.parse(raw))
      setLocal(migrated)
      database.teams.set(teamId, { rotation: migrated })
      localStorage.removeItem(legacyKey(teamId))
    } catch {
      /* ignore */
    }
  }, [database, teamId, stored])

  // external changes (import, another tab) when we have nothing pending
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

/** bumps when anything that affects damage changes (not when only the rotation changes) */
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

export default function TeamRotation({ teamId }: { teamId: string }) {
  const { t } = useTranslation(NS)
  const database = useDatabase()
  const { gender } = useDBMeta()
  const [doc, setDoc] = useRotationDoc(teamId)
  const deferredDoc = useDeferredValue(doc)
  const version = useBuildVersion(teamId)

  const teamCalc = useMemo(
    () => getTeamDataCalc(database, teamId, gender, ''),
    // biome-ignore lint/correctness/useExhaustiveDependencies: version tracks DB changes
    [database, teamId, gender, version]
  )
  const members = useMemo(
    () => membersOf(database, teamId, gender, deferredDoc),
    // biome-ignore lint/correctness/useExhaustiveDependencies: version tracks DB changes
    [database, teamId, gender, deferredDoc, version]
  )
  const uis = useMemo(
    () => members.map((m) => teamCalc?.[m.key]?.target),
    [members, teamCalc]
  )
  const gears: MemberGear[] = useMemo(
    () => members.map((m, i) => gearOf(uis[i], m.key)),
    [members, uis]
  )
  const options = useMemo(
    () => uis.map((ui) => (ui ? listHitOptions(ui) : [])),
    [uis]
  )
  const conds = useMemo(
    () => listConditionals(gears, uis, gender),
    [gears, uis, gender]
  )
  const evaluator = useMemo(
    () => new TeamEvaluator(database, teamId, gender),
    // biome-ignore lint/correctness/useExhaustiveDependencies: version tracks DB changes
    [database, teamId, gender, version]
  )
  const { result, error } = useMemo((): {
    result?: RotationResult
    error?: string
  } => {
    try {
      return {
        result: simulateRotation({
          doc: deferredDoc,
          members,
          gears,
          conds,
          ev: evaluator,
        }),
      }
    } catch (e) {
      return { error: String(e) }
    }
  }, [deferredDoc, members, gears, conds, evaluator])

  const update = (patch: Partial<RotationDoc>) => setDoc({ ...doc, ...patch })
  const setHits = (hits: RotHit[]) => update({ hits })
  const names = members.map((m) => m.key as string)

  if (!members.length) return <Alert severity="info">{t('noMembers')}</Alert>

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {doc !== deferredDoc && <LinearProgress />}
      <SettingsCard doc={doc} update={update} members={members} />
      <ActionsPanel
        doc={doc}
        members={members}
        options={options}
        onAdd={(hs) => setHits([...doc.hits, ...hs])}
      />
      <BuffPanel doc={doc} update={update} members={members} conds={conds} />
      <MechanicsPanel
        doc={doc}
        update={update}
        members={members}
        gears={gears}
      />
      <RotationTable
        doc={doc}
        members={members}
        options={options}
        setHits={setHits}
      />
      {error && <Alert severity="error">{error}</Alert>}
      {result && (
        <Results
          result={result}
          members={members}
          names={names}
          conds={conds}
        />
      )}
    </Box>
  )
}

// ---------------------------------------------------------------------------

function useSectionLabel() {
  const { t } = useTranslation(NS)
  return (s: string) => {
    if (s.startsWith('constellation')) return `C${s.slice(-1)}`
    if (s.startsWith('weapon:')) return `${t('section.weapon')}: ${s.slice(7)}`
    if (s.startsWith('artifact:'))
      return `${t('section.artifact')}: ${s.slice(9)}`
    return t(`section.${s}`, { defaultValue: s })
  }
}

function SettingsCard({
  doc,
  update,
  members,
}: {
  doc: RotationDoc
  update: (p: Partial<RotationDoc>) => void
  members: Member[]
}) {
  const { t } = useTranslation(NS)
  const num = (
    label: string,
    value: number,
    on: (v: number) => void,
    step = 0.1
  ) => (
    <TextField
      size="small"
      type="number"
      label={label}
      value={value}
      slotProps={{ htmlInput: { step } }}
      onChange={(e) => on(+e.target.value)}
      sx={{ width: 180 }}
    />
  )
  return (
    <CardThemed bgt="light">
      <CardContent
        sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'center' }}
      >
        <Typography variant="h6" sx={{ width: '100%' }}>
          {t('title')}
        </Typography>
        {num(t('settings.length'), doc.length, (v) => update({ length: v }))}
        {num(t('settings.swapCd'), doc.swapCd, (v) => update({ swapCd: v }))}
        {num(t('settings.particleDelay'), doc.particleDelay, (v) =>
          update({ particleDelay: v })
        )}
        {num(
          t('settings.enemyParticles'),
          doc.enemyParticles,
          (v) => update({ enemyParticles: v }),
          0.5
        )}
        <FormControlLabel
          control={
            <Checkbox
              checked={doc.autoReactions}
              onChange={(e) => update({ autoReactions: e.target.checked })}
            />
          }
          label={t('settings.autoReactions')}
        />
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', width: '100%' }}>
          {members.map((m) => (
            <TextField
              key={m.teamCharId}
              size="small"
              type="number"
              label={t('settings.burstCost', { name: m.key })}
              value={m.cost}
              onChange={(e) =>
                update({
                  energyCost: {
                    ...doc.energyCost,
                    [m.teamCharId]: +e.target.value,
                  },
                })
              }
              sx={{ width: 200 }}
            />
          ))}
        </Box>
      </CardContent>
    </CardThemed>
  )
}

// ---------------------------------------------------------------------------

/** next start time for an action of `teamCharId`: after the last on-field action, respecting swap CD */
function nextTime(
  doc: RotationDoc,
  teamCharId: string,
  onField: boolean,
  lastDuration = 0.4
) {
  const on = [...doc.hits].filter((h) => h.onField).sort((a, b) => a.t - b.t)
  if (!on.length) return 0
  const last = on[on.length - 1]
  let lastSwap = 0
  let act = ''
  for (const h of on)
    if (h.teamCharId !== act) {
      act = h.teamCharId
      lastSwap = h.t
    }
  // end of the last action: its group start + its animation duration
  const groupStart = last.group
    ? Math.min(...on.filter((h) => h.group === last.group).map((h) => h.t))
    : last.t
  const end = Math.max(last.t + 0.3, groupStart + lastDuration)
  if (!onField) return r2(last.t)
  if (last.teamCharId === teamCharId) return r2(end)
  return r2(Math.max(end, lastSwap + doc.swapCd))
}

function ActionsPanel({
  doc,
  members,
  options,
  onAdd,
}: {
  doc: RotationDoc
  members: Member[]
  options: HitOption[][]
  onAdd: (h: RotHit[]) => void
}) {
  const { t } = useTranslation(NS)
  // animation duration of the last inserted action (shared across rows)
  const lastDuration = useRef(0.4)
  return (
    <CardThemed bgt="light">
      <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Typography variant="subtitle1">{t('add.title')}</Typography>
        <Typography variant="caption" sx={{ opacity: 0.7 }}>
          {t('add.hint')}
        </Typography>
        {members.map((m, i) => (
          <ActionRow
            key={m.teamCharId}
            doc={doc}
            idx={i}
            member={m}
            opts={options[i] ?? []}
            onAdd={onAdd}
            lastDuration={lastDuration}
          />
        ))}
      </CardContent>
    </CardThemed>
  )
}

const KIND_COLOR: Record<
  ActionTpl['kind'],
  'default' | 'primary' | 'warning' | 'info' | 'success'
> = {
  normal: 'default',
  charged: 'info',
  plunging: 'info',
  skill: 'success',
  burst: 'warning',
  combo: 'primary',
}

function ActionRow({
  doc,
  idx,
  member,
  opts,
  onAdd,
  lastDuration,
}: {
  doc: RotationDoc
  idx: number
  member: Member
  opts: HitOption[]
  onAdd: (h: RotHit[]) => void
  lastDuration: { current: number }
}) {
  const { t } = useTranslation(NS)
  const { gender } = useDBMeta()
  const sectionLabel = useSectionLabel()
  const [time, setTime] = useState<number | ''>('')
  const tpls = useMemo(
    () => templatesFor(member.key as CharacterKey, opts),
    [member.key, opts]
  )
  const autoT = nextTime(doc, member.teamCharId, true, lastDuration.current)
  const addTpl = (tpl: ActionTpl) => {
    const t0 = time === '' ? autoT : time
    lastDuration.current = tpl.duration
    onAdd(
      instantiate(tpl, t0, member.teamCharId, member.key as CharacterKey, opts)
    )
    setTime('')
  }
  return (
    <Box
      sx={{
        borderInlineStart: `4px solid ${SLOT_COLORS[idx]}`,
        pl: 1,
        py: 0.5,
      }}
    >
      <Box
        sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}
      >
        <Box sx={{ width: 170, display: 'flex', alignItems: 'center' }}>
          <CharIconSide characterKey={member.key} sideMargin />
          <CharacterName characterKey={member.key} gender={gender} />
        </Box>
        <TextField
          size="small"
          type="number"
          label={t('add.time', { t: autoT })}
          value={time}
          onChange={(e) =>
            setTime(e.target.value === '' ? '' : +e.target.value)
          }
          sx={{ width: 140 }}
          slotProps={{ htmlInput: { step: 0.05 } }}
        />
        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', flex: 1 }}>
          {tpls.map((tpl) => (
            <Tooltip
              key={tpl.id}
              title={`${tpl.hits.length} · ${tpl.duration}s`}
            >
              <Chip
                size="small"
                label={tpl.label}
                color={KIND_COLOR[tpl.kind]}
                variant={tpl.kind === 'normal' ? 'outlined' : 'filled'}
                onClick={() => addTpl(tpl)}
              />
            </Tooltip>
          ))}
        </Box>
      </Box>
      <Accordion
        disableGutters
        sx={{
          bgcolor: 'transparent',
          boxShadow: 'none',
          '&:before': { display: 'none' },
        }}
      >
        <AccordionSummary
          expandIcon={<ExpandMoreIcon />}
          sx={{ minHeight: 0, '& .MuiAccordionSummary-content': { my: 0.5 } }}
        >
          <Typography variant="caption" sx={{ opacity: 0.7 }}>
            {t('add.single')}
          </Typography>
        </AccordionSummary>
        <AccordionDetails sx={{ pt: 0 }}>
          <SingleHitRow
            doc={doc}
            member={member}
            opts={opts}
            onAdd={onAdd}
            sectionLabel={sectionLabel}
          />
        </AccordionDetails>
      </Accordion>
    </Box>
  )
}

function SingleHitRow({
  doc,
  member,
  opts,
  onAdd,
  sectionLabel,
}: {
  doc: RotationDoc
  member: Member
  opts: HitOption[]
  onAdd: (h: RotHit[]) => void
  sectionLabel: (s: string) => string
}) {
  const { t } = useTranslation(NS)
  const [sel, setSel] = useState(0)
  const [time, setTime] = useState<number | ''>('')
  const [count, setCount] = useState(1)
  const [interval, setIntervalV] = useState(1)
  const [onField, setOnField] = useState(true)
  const [particles, setParticles] = useState(0)
  const opt = opts[sel]
  const autoT = nextTime(doc, member.teamCharId, onField)
  const sections = [...new Set(opts.map((o) => o.section))]
  const add = () => {
    if (!opt) return
    const t0 = time === '' ? autoT : time
    const group = uid()
    onAdd(
      Array.from(
        { length: Math.max(1, count) },
        (_, k): RotHit => ({
          id: uid(),
          t: r2(t0 + k * interval),
          teamCharId: member.teamCharId,
          path: opt.path,
          label: `${sectionLabel(opt.section)} · ${opt.path[1]}`,
          reaction: 'auto',
          onField: k === 0 ? onField : onField && interval < 1.5,
          gauge: 1,
          icd: opt.section,
          particles,
          attackType: opt.section as RotHit['attackType'],
          group,
        })
      )
    )
    setTime('')
  }
  return (
    <Box
      sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}
    >
      <Select
        size="small"
        value={opts.length ? sel : ''}
        onChange={(e) => setSel(+e.target.value)}
        sx={{ minWidth: 300, maxWidth: 420 }}
      >
        {sections.flatMap((s) => [
          <ListSubheader key={`h-${s}`}>{sectionLabel(s)}</ListSubheader>,
          ...opts
            .map((o, i) => ({ o, i }))
            .filter(({ o }) => o.section === s)
            .map(({ o, i }) => (
              <MenuItem
                key={`${o.path[0]}-${o.path[1]}`}
                value={i}
                data-path={o.path.join('.')}
              >
                <Box component="span" sx={{ color: ELE_COLOR[o.ele], mr: 1 }}>
                  ●
                </Box>
                {o.name}
                <Box component="span" sx={{ ml: 'auto', pl: 2, opacity: 0.6 }}>
                  {fmt(o.value)}
                </Box>
              </MenuItem>
            )),
        ])}
      </Select>
      <TextField
        size="small"
        type="number"
        label={t('add.time', { t: autoT })}
        value={time}
        onChange={(e) => setTime(e.target.value === '' ? '' : +e.target.value)}
        sx={{ width: 140 }}
        slotProps={{ htmlInput: { step: 0.05 } }}
      />
      <TextField
        size="small"
        type="number"
        label={t('add.count')}
        value={count}
        onChange={(e) => setCount(+e.target.value)}
        sx={{ width: 80 }}
      />
      <TextField
        size="small"
        type="number"
        label={t('add.every')}
        value={interval}
        onChange={(e) => setIntervalV(+e.target.value)}
        sx={{ width: 80 }}
        slotProps={{ htmlInput: { step: 0.1 } }}
      />
      <TextField
        size="small"
        type="number"
        label={t('add.particles')}
        value={particles}
        onChange={(e) => setParticles(+e.target.value)}
        sx={{ width: 90 }}
        slotProps={{ htmlInput: { step: 0.5 } }}
      />
      <FormControlLabel
        control={
          <Checkbox
            checked={onField}
            onChange={(e) => setOnField(e.target.checked)}
          />
        }
        label={t('add.onField')}
      />
      <Button
        startIcon={<AddIcon />}
        variant="contained"
        size="small"
        onClick={add}
        disabled={!opt}
      >
        {t('add.add')}
      </Button>
    </Box>
  )
}

// ---------------------------------------------------------------------------

function BuffPanel({
  doc,
  update,
  members,
  conds,
}: {
  doc: RotationDoc
  update: (p: Partial<RotationDoc>) => void
  members: Member[]
  conds: CondEntry[]
}) {
  const { t } = useTranslation(NS)
  const rules = useMemo(() => activeRulesFor(doc, conds, true), [doc, conds])
  const ruleIds = [...new Set(rules.map((r) => r.rule.id))]
  const [sel, setSel] = useState(0)
  const [state, setState] = useState('')
  const [start, setStart] = useState(0)
  const [end, setEnd] = useState(12)
  const cond = conds[sel]
  const condName = (id: string) => conds.find((c) => c.id === id)?.name ?? id
  const addWindow = () => {
    if (!cond) return
    const w: BuffWindow = {
      id: uid(),
      path: cond.path,
      value: state || cond.states[0]?.key || '',
      start,
      end,
    }
    update({ windows: [...doc.windows, w] })
  }
  return (
    <CardThemed bgt="light">
      <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Typography variant="subtitle1">{t('buffs.title')}</Typography>
        <Typography variant="caption" sx={{ opacity: 0.7 }}>
          {t('buffs.hint')}
        </Typography>
        <Typography variant="subtitle2">{t('buffs.auto')}</Typography>
        {!ruleIds.length && (
          <Typography variant="caption">{t('buffs.noRules')}</Typography>
        )}
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
          {ruleIds.map((id) => {
            const ar = rules.find((r) => r.rule.id === id)!
            const on = !doc.disabledRules.includes(id)
            return (
              <FormControlLabel
                key={id}
                sx={{
                  mr: 2,
                  borderInlineStart: `3px solid ${SLOT_COLORS[ar.owner]}`,
                  pl: 1,
                }}
                control={
                  <Switch
                    size="small"
                    checked={on}
                    onChange={(e) =>
                      update({
                        disabledRules: e.target.checked
                          ? doc.disabledRules.filter((x) => x !== id)
                          : [...doc.disabledRules, id],
                      })
                    }
                  />
                }
                label={
                  <Typography variant="body2">
                    {t(`rule.${id.replace(':', '_')}`, {
                      defaultValue: ar.rule.note,
                    })}{' '}
                    · {ar.rule.duration}s
                  </Typography>
                }
              />
            )
          })}
        </Box>
        <Typography variant="subtitle2" sx={{ mt: 1 }}>
          {t('buffs.manual')}
        </Typography>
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
            value={conds.length ? sel : ''}
            onChange={(e) => {
              setSel(+e.target.value)
              setState('')
            }}
            sx={{ minWidth: 320, maxWidth: 480 }}
          >
            {members.flatMap((m, mi) => [
              <ListSubheader key={`h${m.teamCharId}`}>{m.key}</ListSubheader>,
              ...conds
                .map((c, i) => ({ c, i }))
                .filter(({ c }) => c.owner === mi)
                .map(({ c, i }) => (
                  <MenuItem key={`${c.id}-${i}`} value={i}>
                    <Box component="span" sx={{ opacity: 0.6, mr: 1 }}>
                      {c.sheet}
                    </Box>
                    {c.name}
                  </MenuItem>
                )),
            ])}
          </Select>
          <Select
            size="small"
            value={state || cond?.states[0]?.key || ''}
            onChange={(e) => setState(e.target.value)}
            sx={{ minWidth: 140 }}
          >
            {(cond?.states ?? []).map((s) => (
              <MenuItem key={s.key} value={s.key}>
                {s.name}
              </MenuItem>
            ))}
          </Select>
          <TextField
            size="small"
            type="number"
            label={t('buffs.start')}
            value={start}
            onChange={(e) => setStart(+e.target.value)}
            sx={{ width: 100 }}
            slotProps={{ htmlInput: { step: 0.1 } }}
          />
          <TextField
            size="small"
            type="number"
            label={t('buffs.end')}
            value={end}
            onChange={(e) => setEnd(+e.target.value)}
            sx={{ width: 100 }}
            slotProps={{ htmlInput: { step: 0.1 } }}
          />
          <Button
            size="small"
            variant="contained"
            startIcon={<AddIcon />}
            onClick={addWindow}
            disabled={!cond}
          >
            {t('buffs.add')}
          </Button>
        </Box>
        {doc.windows.length === 0 ? (
          <Typography variant="caption" sx={{ opacity: 0.6 }}>
            {t('buffs.none')}
          </Typography>
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('buffs.cond')}</TableCell>
                <TableCell>{t('buffs.state')}</TableCell>
                <TableCell>{t('buffs.start')}</TableCell>
                <TableCell>{t('buffs.end')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {doc.windows.map((w) => (
                <TableRow key={w.id}>
                  <TableCell>
                    <Box component="span" sx={{ opacity: 0.6, mr: 1 }}>
                      {w.path[0]}
                    </Box>
                    {condName(condId(w.path))}
                  </TableCell>
                  <TableCell>{w.value}</TableCell>
                  <TableCell>
                    <TextField
                      size="small"
                      type="number"
                      value={w.start}
                      sx={{ width: 90 }}
                      slotProps={{ htmlInput: { step: 0.1 } }}
                      onChange={(e) =>
                        update({
                          windows: doc.windows.map((x) =>
                            x.id === w.id ? { ...x, start: +e.target.value } : x
                          ),
                        })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <TextField
                      size="small"
                      type="number"
                      value={w.end}
                      sx={{ width: 90 }}
                      slotProps={{ htmlInput: { step: 0.1 } }}
                      onChange={(e) =>
                        update({
                          windows: doc.windows.map((x) =>
                            x.id === w.id ? { ...x, end: +e.target.value } : x
                          ),
                        })
                      }
                    />
                  </TableCell>
                  <TableCell>
                    <IconButton
                      size="small"
                      color="error"
                      onClick={() =>
                        update({
                          windows: doc.windows.filter((x) => x.id !== w.id),
                        })
                      }
                    >
                      <DeleteIcon fontSize="inherit" />
                    </IconButton>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </CardThemed>
  )
}

function MechanicsPanel({
  doc,
  update,
  members,
  gears,
}: {
  doc: RotationDoc
  update: (p: Partial<RotationDoc>) => void
  members: Member[]
  gears: MemberGear[]
}) {
  const { t } = useTranslation(NS)
  const mechs = listMechanics(members, gears)
  if (!mechs.length) return null
  return (
    <CardThemed bgt="light">
      <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        <Typography variant="subtitle1">{t('mech.title')}</Typography>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
          {mechs.map((m) => (
            <FormControlLabel
              key={m.id}
              sx={{
                mr: 2,
                borderInlineStart: `3px solid ${SLOT_COLORS[m.member]}`,
                pl: 1,
              }}
              control={
                <Switch
                  size="small"
                  checked={!doc.disabledMechanics.includes(m.id)}
                  onChange={(e) =>
                    update({
                      disabledMechanics: e.target.checked
                        ? doc.disabledMechanics.filter((x) => x !== m.id)
                        : [...doc.disabledMechanics, m.id],
                    })
                  }
                />
              }
              label={
                <Typography variant="body2">
                  {t(`mech.${m.key}`, { name: members[m.member].key })}
                </Typography>
              }
            />
          ))}
        </Box>
      </CardContent>
    </CardThemed>
  )
}

// ---------------------------------------------------------------------------

function RotationTable({
  doc,
  members,
  options,
  setHits,
}: {
  doc: RotationDoc
  members: Member[]
  options: HitOption[][]
  setHits: (h: RotHit[]) => void
}) {
  const { t } = useTranslation(NS)
  const sectionLabel = useSectionLabel()
  const [confirmClear, setConfirmClear] = useState(false)
  const sorted = [...doc.hits].sort((a, b) => a.t - b.t)
  const idx = new Map(members.map((m, i) => [m.teamCharId, i]))
  const set = (id: string, p: Partial<RotHit>) =>
    setHits(doc.hits.map((h) => (h.id === id ? { ...h, ...p } : h)))
  const shiftFrom = (h0: RotHit, dt: number) =>
    setHits(
      doc.hits.map((h) =>
        h.t >= h0.t ? { ...h, t: r2(Math.max(0, h.t + dt)) } : h
      )
    )
  const nameOf = (h: RotHit): ReactNode => {
    const i = idx.get(h.teamCharId)
    if (i === undefined || h.path.length !== 2)
      return (
        <Box component="span" sx={{ opacity: 0.8, fontStyle: 'italic' }}>
          {h.label}
        </Box>
      )
    const o = options[i]?.find(
      (x) => x.path[0] === h.path[0] && x.path[1] === h.path[1]
    )
    return o ? (
      <>
        <Box component="span" sx={{ opacity: 0.6, mr: 0.5 }}>
          {sectionLabel(o.section)} ·
        </Box>
        {o.name}
      </>
    ) : (
      h.label
    )
  }
  const small = { '& input': { py: 0.5, px: 1 } }
  return (
    <CardThemed bgt="light">
      <CardContent>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
          <Typography variant="subtitle1">
            {t('table.title', { count: doc.hits.length })}
          </Typography>
          <Button
            size="small"
            color="error"
            disabled={!doc.hits.length}
            onBlur={() => setConfirmClear(false)}
            onClick={() => {
              if (confirmClear) {
                setHits([])
                setConfirmClear(false)
              } else setConfirmClear(true)
            }}
          >
            {confirmClear ? t('table.confirmClear') : t('table.clearAll')}
          </Button>
        </Box>
        <TableContainer sx={{ maxHeight: 520 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell>{t('table.time')}</TableCell>
                <TableCell>{t('table.char')}</TableCell>
                <TableCell>{t('table.hit')}</TableCell>
                <TableCell>{t('table.reaction')}</TableCell>
                <TableCell title={t('table.fieldTip')}>
                  {t('table.field')}
                </TableCell>
                <TableCell>{t('table.gauge')}</TableCell>
                <TableCell>{t('table.icd')}</TableCell>
                <TableCell>{t('table.particles')}</TableCell>
                <TableCell title={t('table.ecastTip')}>
                  {t('table.ecast')}
                </TableCell>
                <TableCell title={t('table.qcastTip')}>
                  {t('table.qcast')}
                </TableCell>
                <TableCell title={t('table.flatTip')}>
                  {t('table.flat')}
                </TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {sorted.map((h) => {
                const i = idx.get(h.teamCharId) ?? 0
                return (
                  <TableRow key={h.id} hover>
                    <TableCell>
                      <TextField
                        size="small"
                        type="number"
                        value={h.t}
                        slotProps={{ htmlInput: { step: 0.05 } }}
                        sx={{ width: 85, ...small }}
                        onChange={(e) =>
                          set(h.id, { t: r2(Math.max(0, +e.target.value)) })
                        }
                      />
                    </TableCell>
                    <TableCell
                      sx={{ borderInlineStart: `3px solid ${SLOT_COLORS[i]}` }}
                    >
                      {members[i] && (
                        <CharIconSide characterKey={members[i].key} />
                      )}
                    </TableCell>
                    <TableCell sx={{ minWidth: 220 }}>{nameOf(h)}</TableCell>
                    <TableCell>
                      {h.path.length === 2 && (
                        <Select
                          size="small"
                          value={h.reaction}
                          onChange={(e) =>
                            set(h.id, {
                              reaction: e.target.value as RotReaction,
                            })
                          }
                          sx={{
                            minWidth: 110,
                            '& .MuiSelect-select': { py: 0.5 },
                          }}
                        >
                          {(
                            [
                              'auto',
                              'none',
                              'vaporize',
                              'melt',
                              'spread',
                              'aggravate',
                            ] as RotReaction[]
                          ).map((r) => (
                            <MenuItem key={r} value={r}>
                              {r === 'auto' || r === 'none'
                                ? t(`reaction.${r}`)
                                : r}
                            </MenuItem>
                          ))}
                        </Select>
                      )}
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        size="small"
                        checked={h.onField}
                        onChange={(e) =>
                          set(h.id, { onField: e.target.checked })
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <TextField
                        size="small"
                        type="number"
                        value={h.gauge}
                        slotProps={{ htmlInput: { step: 0.5 } }}
                        sx={{ width: 64, ...small }}
                        onChange={(e) => set(h.id, { gauge: +e.target.value })}
                      />
                    </TableCell>
                    <TableCell>
                      <TextField
                        size="small"
                        value={h.icd}
                        sx={{ width: 90, ...small }}
                        onChange={(e) => set(h.id, { icd: e.target.value })}
                      />
                    </TableCell>
                    <TableCell>
                      <TextField
                        size="small"
                        type="number"
                        value={h.particles}
                        slotProps={{ htmlInput: { step: 0.5 } }}
                        sx={{ width: 70, ...small }}
                        onChange={(e) =>
                          set(h.id, { particles: +e.target.value })
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        size="small"
                        checked={!!h.skillCast}
                        onChange={(e) =>
                          set(h.id, { skillCast: e.target.checked })
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <Checkbox
                        size="small"
                        checked={!!h.burstCast}
                        onChange={(e) =>
                          set(h.id, { burstCast: e.target.checked })
                        }
                      />
                    </TableCell>
                    <TableCell>
                      <TextField
                        size="small"
                        type="number"
                        value={h.flatEnergy ?? 0}
                        slotProps={{ htmlInput: { step: 0.5 } }}
                        sx={{ width: 70, ...small }}
                        onChange={(e) =>
                          set(h.id, { flatEnergy: +e.target.value })
                        }
                      />
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Button
                        size="small"
                        sx={{ minWidth: 0, px: 0.5 }}
                        title={t('table.shift', { dt: '+0.1' })}
                        onClick={() => shiftFrom(h, 0.1)}
                      >
                        +.1
                      </Button>
                      <Button
                        size="small"
                        sx={{ minWidth: 0, px: 0.5 }}
                        title={t('table.shift', { dt: '-0.1' })}
                        onClick={() => shiftFrom(h, -0.1)}
                      >
                        −.1
                      </Button>
                      <IconButton
                        size="small"
                        title={t('table.duplicate')}
                        onClick={() =>
                          setHits([
                            ...doc.hits,
                            {
                              ...h,
                              id: uid(),
                              t: r2(h.t + 0.4),
                              burstCast: false,
                              skillCast: false,
                              group: undefined,
                            },
                          ])
                        }
                      >
                        <ContentCopyIcon fontSize="inherit" />
                      </IconButton>
                      <IconButton
                        size="small"
                        color="error"
                        title={t('table.delete')}
                        onClick={() =>
                          setHits(doc.hits.filter((x) => x.id !== h.id))
                        }
                      >
                        <DeleteIcon fontSize="inherit" />
                      </IconButton>
                      {h.group && (
                        <IconButton
                          size="small"
                          color="error"
                          title={t('table.deleteGroup')}
                          onClick={() =>
                            setHits(doc.hits.filter((x) => x.group !== h.group))
                          }
                        >
                          <DeleteSweepIcon fontSize="inherit" />
                        </IconButton>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </TableContainer>
      </CardContent>
    </CardThemed>
  )
}

// ---------------------------------------------------------------------------

function Results({
  result,
  members,
  names,
  conds,
}: {
  result: RotationResult
  members: Member[]
  names: string[]
  conds: CondEntry[]
}) {
  const { t } = useTranslation(NS)
  const [tab, setTab] = useState(0)
  const { gender } = useDBMeta()
  const max = Math.max(...result.perMember.map((p) => p.dmg), 1)
  const pct = (v: number, d = 1) => `${fmt(v * 100, d)}%`
  const lanes: BuffLane[] = useMemo(() => {
    const by = new Map<string, BuffLane>()
    for (const w of result.windows) {
      const id = condId(w.path)
      const lane: BuffLane = by.get(id) ?? {
        key: id,
        label: (
          <>
            <Box component="span" sx={{ opacity: 0.6, mr: 0.5 }}>
              {w.path[0]}
            </Box>
            {conds.find((c) => c.id === id)?.name ?? w.path[1]}
          </>
        ),
        spans: [],
      }
      lane.spans.push({
        start: w.start,
        end: w.end,
        auto: w.auto,
        value: w.value,
      })
      by.set(id, lane)
    }
    return [...by.values()]
  }, [result.windows, conds])

  return (
    <CardThemed bgt="light">
      <CardContent>
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
            gap: 1,
            mb: 2,
          }}
        >
          {[
            [t('results.dps'), fmt(result.dps)],
            [t('results.total'), fmt(result.total)],
            [t('results.length'), `${fmt(result.length, 2)}s`],
            [t('results.hits'), String(result.hits.length)],
            [
              t('results.warnings'),
              result.warnings.length ? `⚠ ${result.warnings.length}` : '✓ 0',
            ],
          ].map(([k, v]) => (
            <CardThemed key={k} sx={{ p: 1.5 }}>
              <Typography variant="caption" sx={{ opacity: 0.7 }}>
                {k}
              </Typography>
              <Typography variant="h5">{v}</Typography>
            </CardThemed>
          ))}
        </Box>
        {result.perMember.map((p) => (
          <Box
            key={p.member}
            sx={{
              display: 'grid',
              gridTemplateColumns: '190px 1fr 200px',
              alignItems: 'center',
              gap: 1,
              mb: 1,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center' }}>
              <CharIconSide characterKey={members[p.member].key} sideMargin />
              <CharacterName
                characterKey={members[p.member].key}
                gender={gender}
              />
            </Box>
            <Box
              sx={{
                height: 14,
                bgcolor: '#ffffff12',
                borderRadius: 1,
                overflow: 'hidden',
              }}
            >
              <Box
                sx={{
                  width: `${(p.dmg / max) * 100}%`,
                  height: '100%',
                  bgcolor: SLOT_COLORS[p.member],
                  borderRadius: 1,
                }}
              />
            </Box>
            <Typography variant="body2">
              <b>{fmt(p.dps)}</b> DPS · {pct(p.share)}
            </Typography>
          </Box>
        ))}
        {result.warnings.length > 0 && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {result.warnings.map((w) => (
              <div
                key={`${w.t}-${w.key}-${w.member}-${JSON.stringify(w.values)}`}
              >
                <b>{fmt(w.t, 2)}s</b>
                {w.member !== undefined && ` · ${names[w.member]}`} —{' '}
                {t(`warn.${w.key}`, w.values)}
              </div>
            ))}
          </Alert>
        )}
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mt: 2, mb: 1 }}>
          <Tab label={t('results.timeline')} />
          <Tab label={t('results.energy')} />
          <Tab label={t('results.log')} />
        </Tabs>
        {tab === 0 && (
          <Timeline
            result={result}
            names={names}
            colors={SLOT_COLORS}
            lanes={lanes}
            hoverHint={t('results.hover')}
            lanesTitle={t('results.buffLanes')}
          />
        )}
        {tab === 1 && <EnergyTab result={result} names={names} pct={pct} />}
        {tab === 2 && <HitLogTab result={result} names={names} />}
        <Typography
          variant="caption"
          sx={{ display: 'block', mt: 1, opacity: 0.5 }}
        >
          {t('results.states', { n: result.states })}
        </Typography>
      </CardContent>
    </CardThemed>
  )
}

function EnergyTab({
  result,
  names,
  pct,
}: {
  result: RotationResult
  names: string[]
  pct: (v: number, d?: number) => string
}) {
  const { t } = useTranslation(NS)
  return (
    <Box>
      <TableContainer>
        <Table size="small">
          <TableHead>
            <TableRow>
              {[
                'char',
                'cost',
                'start',
                'raw',
                'withEr',
                'flat',
                'total',
                'end',
                'er',
                'erNeeded',
                'status',
              ].map((k) => (
                <TableCell key={k}>{t(`energy.${k}`)}</TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {result.energy.map((e) => {
              const ok = e.bursts.length
                ? e.bursts.every((b) => b.ok)
                : e.total >= e.cost
              return (
                <TableRow key={e.member}>
                  <TableCell
                    sx={{
                      borderInlineStart: `3px solid ${SLOT_COLORS[e.member]}`,
                    }}
                  >
                    {names[e.member]}
                  </TableCell>
                  <TableCell>{e.cost}</TableCell>
                  <TableCell>{fmt(e.start, 1)}</TableCell>
                  <TableCell>{fmt(e.particleRaw, 1)}</TableCell>
                  <TableCell>{fmt(e.particleGain, 1)}</TableCell>
                  <TableCell>{fmt(e.flat, 1)}</TableCell>
                  <TableCell>
                    <b>{fmt(e.total, 1)}</b> ({pct(e.total / e.cost, 0)})
                  </TableCell>
                  <TableCell>
                    <b>{fmt(e.end, 1)}</b> / {e.cost} ({pct(e.end / e.cost, 0)})
                  </TableCell>
                  <TableCell>{pct(e.er, 0)}</TableCell>
                  <TableCell>
                    {Number.isFinite(e.erNeeded) ? pct(e.erNeeded, 0) : '—'}
                  </TableCell>
                  <TableCell sx={{ color: ok ? 'success.main' : 'error.main' }}>
                    {ok ? t('energy.ok') : t('energy.bad')}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography
        variant="caption"
        sx={{ display: 'block', my: 1, opacity: 0.7 }}
      >
        {t('energy.note')}
      </Typography>
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(230px, 1fr))',
          gap: 1,
          mb: 1,
        }}
      >
        {result.energy.map((e) => (
          <CardThemed key={e.member} sx={{ p: 1 }}>
            <Typography
              variant="subtitle2"
              sx={{ color: SLOT_COLORS[e.member] }}
            >
              {names[e.member]} — {t('energy.sources')}
            </Typography>
            {Object.entries(e.sources)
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
            {e.locked > 0.05 && (
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 12,
                  opacity: 0.6,
                }}
              >
                <span>{t('energy.locked')}</span>
                <span>{fmt(e.locked, 1)}</span>
              </Box>
            )}
            {e.wasted > 0.05 && (
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 12,
                  opacity: 0.6,
                }}
              >
                <span>{t('energy.wasted')}</span>
                <span>{fmt(e.wasted, 1)}</span>
              </Box>
            )}
          </CardThemed>
        ))}
      </Box>
      <EnergyChart result={result} names={names} colors={SLOT_COLORS} />
    </Box>
  )
}

function HitLogTab({
  result,
  names,
}: {
  result: RotationResult
  names: string[]
}) {
  const { t } = useTranslation(NS)
  return (
    <TableContainer sx={{ maxHeight: 520 }}>
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            {[
              'time',
              'char',
              'hit',
              'ele',
              'applied',
              'reaction',
              'active',
              'dmg',
            ].map((k) => (
              <TableCell key={k}>{t(`log.${k}`)}</TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {result.hits.map((h) => (
            <TableRow
              key={h.id}
              sx={h.isReaction ? { '& td': { color: '#d7c4ff' } } : undefined}
            >
              <TableCell>{fmt(h.t, 2)}</TableCell>
              <TableCell>{names[h.member]}</TableCell>
              <TableCell>
                {h.label}
                {h.auto && (
                  <Chip
                    size="small"
                    label={t('log.auto')}
                    sx={{ ml: 1, height: 18 }}
                  />
                )}
              </TableCell>
              <TableCell>
                <Box component="span" sx={{ color: ELE_COLOR[h.ele] }}>
                  ●
                </Box>{' '}
                {h.ele}
              </TableCell>
              <TableCell>{h.applied ? '✓' : ''}</TableCell>
              <TableCell>{h.reaction ?? ''}</TableCell>
              <TableCell>{names[h.active]}</TableCell>
              <TableCell>
                <b>{fmt(h.dmg)}</b>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  )
}
