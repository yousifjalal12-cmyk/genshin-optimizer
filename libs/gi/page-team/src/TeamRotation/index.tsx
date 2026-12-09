import { CardThemed } from '@genshin-optimizer/common/ui'
import type { CharacterKey } from '@genshin-optimizer/gi/consts'
import { useDatabase, useDBMeta } from '@genshin-optimizer/gi/db-ui'
import {
  CharacterName,
  CharIconSide,
  useTeamDataNoContext,
} from '@genshin-optimizer/gi/ui'
import AddIcon from '@mui/icons-material/Add'
import ContentCopyIcon from '@mui/icons-material/ContentCopy'
import DeleteIcon from '@mui/icons-material/Delete'
import {
  Alert,
  Box,
  Button,
  CardContent,
  Checkbox,
  FormControlLabel,
  IconButton,
  LinearProgress,
  ListSubheader,
  MenuItem,
  Select,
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
import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { ELE_COLOR, EnergyChart, fmt, Timeline } from './Charts'
import {
  type HitOption,
  listHitOptions,
  membersOf,
  type RotationResult,
  simulateRotation,
  TeamEvaluator,
} from './calc'
import { particlesFor } from './particles'
import {
  defaultRotation,
  type RotationDoc,
  type RotHit,
  type RotReaction,
} from './types'

const SLOT_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05']
const SECTION_LABEL: Record<string, string> = {
  normal: 'هجوم عادي',
  charged: 'هجوم مشحون',
  plunging: 'سقوط',
  skill: 'مهارة E',
  burst: 'بيرست Q',
  passive1: 'باسف 1',
  passive2: 'باسف 2',
  passive3: 'باسف 3',
  custom: 'Multi-target',
}
const sectionLabel = (s: string) =>
  SECTION_LABEL[s] ??
  (s.startsWith('constellation')
    ? `C${s.slice(-1)}`
    : s.startsWith('weapon:')
      ? `سلاح: ${s.slice(7)}`
      : s.startsWith('artifact:')
        ? `آرتيفاكت: ${s.slice(9)}`
        : s)

const uid = () => Math.random().toString(36).slice(2, 10)
const r2 = (n: number) => Math.round(n * 100) / 100
const storeKey = (teamId: string) => `go_team_rotation_${teamId}`

function useRotationDoc(teamId: string) {
  const [doc, setDoc] = useState<RotationDoc>(() => {
    try {
      const raw = localStorage.getItem(storeKey(teamId))
      if (raw) return { ...defaultRotation(), ...JSON.parse(raw) }
    } catch {
      /* ignore */
    }
    return defaultRotation()
  })
  useEffect(() => {
    try {
      localStorage.setItem(storeKey(teamId), JSON.stringify(doc))
    } catch {
      /* ignore */
    }
  }, [teamId, doc])
  return [doc, setDoc] as const
}

export default function TeamRotation({ teamId }: { teamId: string }) {
  const database = useDatabase()
  const { gender } = useDBMeta()
  const [doc, setDoc] = useRotationDoc(teamId)
  const deferredDoc = useDeferredValue(doc)
  // follows DB changes (builds, conditionals, talents...) of the whole team
  const teamData = useTeamDataNoContext(teamId, '')

  const members = useMemo(
    () => membersOf(database, teamId, gender, deferredDoc),
    [database, teamId, gender, deferredDoc, teamData] // eslint-disable-line react-hooks/exhaustive-deps
  )
  const evaluator = useMemo(
    () => new TeamEvaluator(database, teamId, gender),
    [database, teamId, gender, teamData] // eslint-disable-line react-hooks/exhaustive-deps
  )
  const options = useMemo(
    () =>
      members.map((m) => {
        const ui = teamData?.[m.key]?.target
        return ui ? listHitOptions(ui) : []
      }),
    [members, teamData]
  )
  const { result, error } = useMemo((): {
    result?: RotationResult
    error?: string
  } => {
    try {
      return { result: simulateRotation(deferredDoc, members, evaluator) }
    } catch (e) {
      return { error: String(e) }
    }
  }, [deferredDoc, members, evaluator])

  const names = members.map((m) => m.key as string)
  const update = (patch: Partial<RotationDoc>) => setDoc({ ...doc, ...patch })
  const setHits = (hits: RotHit[]) => update({ hits })

  if (!members.length)
    return <Alert severity="info">أضف شخصيات إلى الفريق أولاً.</Alert>

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {doc !== deferredDoc && <LinearProgress />}
      <SettingsCard doc={doc} update={update} members={members} />
      <AddPanel
        doc={doc}
        members={members}
        options={options}
        onAdd={(hs) => setHits([...doc.hits, ...hs])}
      />
      <RotationTable
        doc={doc}
        members={members}
        options={options}
        setHits={setHits}
      />
      {error && <Alert severity="error">{error}</Alert>}
      {result && <Results result={result} members={members} names={names} />}
    </Box>
  )
}

// ------------------------------------------------------------------

function SettingsCard({
  doc,
  update,
  members,
}: {
  doc: RotationDoc
  update: (p: Partial<RotationDoc>) => void
  members: ReturnType<typeof membersOf>
}) {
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
      slotProps={{ htmlInput: { step: step } }}
      onChange={(e) => on(+e.target.value)}
      sx={{ width: 170 }}
    />
  )
  return (
    <CardThemed bgt="light">
      <CardContent
        sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'center' }}
      >
        <Typography variant="h6" sx={{ width: '100%' }}>
          حاسبة DPS الفريق من الروتيشن
        </Typography>
        {num('مدة الروتيشن (0 = تلقائي)', doc.length, (v) =>
          update({ length: v })
        )}
        {num('كولداون التبديل', doc.swapCd, (v) => update({ swapCd: v }))}
        {num('تأخير وصول الجزيئات', doc.particleDelay, (v) =>
          update({ particleDelay: v })
        )}
        {num(
          'جزيئات الأعداء / روتيشن',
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
          label="تفاعلات تلقائية (Aura + ICD)"
        />
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', width: '100%' }}>
          {members.map((m) => (
            <TextField
              key={m.teamCharId}
              size="small"
              type="number"
              label={`تكلفة Q — ${m.key}`}
              value={m.cost}
              onChange={(e) =>
                update({
                  energyCost: {
                    ...doc.energyCost,
                    [m.teamCharId]: +e.target.value,
                  },
                })
              }
              sx={{ width: 190 }}
            />
          ))}
        </Box>
      </CardContent>
    </CardThemed>
  )
}

// ------------------------------------------------------------------

function nextTime(doc: RotationDoc, teamCharId: string, onField: boolean) {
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
  if (!onField) return last.t
  if (last.teamCharId === teamCharId) return r2(last.t + 0.4)
  return r2(Math.max(last.t + 0.3, lastSwap + doc.swapCd))
}

function AddPanel({
  doc,
  members,
  options,
  onAdd,
}: {
  doc: RotationDoc
  members: ReturnType<typeof membersOf>
  options: HitOption[][]
  onAdd: (h: RotHit[]) => void
}) {
  return (
    <CardThemed bgt="light">
      <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Typography variant="subtitle1">
          إضافة ضربات — القائمة تأتي مباشرة من حسابات Genshin Optimizer لكل
          شخصية (كل المواهب والكونستليشن والأسلحة والسِتات)
        </Typography>
        {members.map((m, i) => (
          <AddRow
            key={m.teamCharId}
            doc={doc}
            memberIdx={i}
            member={m}
            opts={options[i] ?? []}
            onAdd={onAdd}
          />
        ))}
      </CardContent>
    </CardThemed>
  )
}

function AddRow({
  doc,
  memberIdx,
  member,
  opts,
  onAdd,
}: {
  doc: RotationDoc
  memberIdx: number
  member: ReturnType<typeof membersOf>[number]
  opts: HitOption[]
  onAdd: (h: RotHit[]) => void
}) {
  const { gender } = useDBMeta()
  const [sel, setSel] = useState(0)
  const [time, setTime] = useState<number | ''>('')
  const [count, setCount] = useState(1)
  const [interval, setIntervalV] = useState(1)
  const [onField, setOnField] = useState(true)
  const [particles, setParticles] = useState<number | ''>('')
  const opt = opts[sel]
  const autoT = nextTime(doc, member.teamCharId, onField)
  const sections = [...new Set(opts.map((o) => o.section))]

  const add = () => {
    if (!opt) return
    const t0 = time === '' ? autoT : time
    const isSkill = opt.section === 'skill'
    const isBurst = opt.section === 'burst'
    // a burst hit only counts as the cast if this member hasn't cast a burst in the last 12s
    // (burst N-attacks, rain swords, Pyronado ticks… belong to the earlier cast)
    const recentBurst = doc.hits.some(
      (h) =>
        h.teamCharId === member.teamCharId &&
        h.burstCast &&
        t0 - h.t >= -0.01 &&
        t0 - h.t < 12
    )
    const p =
      particles === ''
        ? isSkill
          ? particlesFor(member.key as CharacterKey)
          : 0
        : particles
    const hits: RotHit[] = Array.from(
      { length: Math.max(1, count) },
      (_, k) => ({
        id: uid(),
        t: r2(t0 + k * interval),
        teamCharId: member.teamCharId,
        path: opt.path,
        label: `${sectionLabel(opt.section)} · ${opt.path[1]}`,
        reaction: 'auto' as RotReaction,
        onField: k === 0 ? onField : onField && interval < 1.5,
        gauge: 1,
        icd: opt.section,
        particles: p,
        burstCast: isBurst && k === 0 && !recentBurst,
      })
    )
    onAdd(hits)
    setTime('')
  }

  return (
    <Box
      sx={{
        display: 'flex',
        gap: 1,
        alignItems: 'center',
        flexWrap: 'wrap',
        borderInlineStart: `4px solid ${SLOT_COLORS[memberIdx]}`,
        pl: 1,
      }}
    >
      <Box sx={{ width: 170, display: 'flex', alignItems: 'center' }}>
        <CharIconSide characterKey={member.key} sideMargin />
        <CharacterName characterKey={member.key} gender={gender} />
      </Box>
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
              <MenuItem key={i} value={i}>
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
        label={`الوقت (تلقائي ${autoT})`}
        value={time}
        onChange={(e) => setTime(e.target.value === '' ? '' : +e.target.value)}
        sx={{ width: 130 }}
        slotProps={{ htmlInput: { step: 0.05 } }}
      />
      <TextField
        size="small"
        type="number"
        label="التكرار"
        value={count}
        onChange={(e) => setCount(+e.target.value)}
        sx={{ width: 80 }}
      />
      <TextField
        size="small"
        type="number"
        label="كل (s)"
        value={interval}
        onChange={(e) => setIntervalV(+e.target.value)}
        sx={{ width: 80 }}
        slotProps={{ htmlInput: { step: 0.1 } }}
      />
      <TextField
        size="small"
        type="number"
        label="جزيئات"
        placeholder="auto"
        value={particles}
        onChange={(e) =>
          setParticles(e.target.value === '' ? '' : +e.target.value)
        }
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
        label="داخل الساحة"
      />
      <Button
        startIcon={<AddIcon />}
        variant="contained"
        size="small"
        onClick={add}
        disabled={!opt}
      >
        إضافة
      </Button>
    </Box>
  )
}

// ------------------------------------------------------------------

function RotationTable({
  doc,
  members,
  options,
  setHits,
}: {
  doc: RotationDoc
  members: ReturnType<typeof membersOf>
  options: HitOption[][]
  setHits: (h: RotHit[]) => void
}) {
  const sorted = [...doc.hits].sort((a, b) => a.t - b.t)
  const idx = new Map(members.map((m, i) => [m.teamCharId, i]))
  const set = (id: string, p: Partial<RotHit>) =>
    setHits(doc.hits.map((h) => (h.id === id ? { ...h, ...p } : h)))
  const nameOf = (h: RotHit) => {
    const i = idx.get(h.teamCharId)
    if (i === undefined || h.path.length !== 2) return h.label
    const o = options[i]?.find(
      (o) => o.path[0] === h.path[0] && o.path[1] === h.path[1]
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
            الروتيشن ({doc.hits.length} ضربة)
          </Typography>
          <Button
            size="small"
            color="error"
            onClick={() => setHits([])}
            disabled={!doc.hits.length}
          >
            مسح الكل
          </Button>
        </Box>
        <TableContainer sx={{ maxHeight: 520 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell>الوقت</TableCell>
                <TableCell>الشخصية</TableCell>
                <TableCell>الضربة</TableCell>
                <TableCell>تفاعل</TableCell>
                <TableCell title="أداء الضربة يجعل الشخصية نشطة">
                  ساحة
                </TableCell>
                <TableCell>Gauge</TableCell>
                <TableCell>ICD</TableCell>
                <TableCell>جزيئات</TableCell>
                <TableCell title="لحظة إطلاق البيرست: تُصرف الطاقة هنا">
                  Q cast
                </TableCell>
                <TableCell title="طاقة ثابتة لكل الفريق">طاقة ثابتة</TableCell>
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
                      <CharIconSide
                        characterKey={
                          members[i]?.key ?? ('Bennett' as CharacterKey)
                        }
                      />
                    </TableCell>
                    <TableCell sx={{ minWidth: 220 }}>{nameOf(h)}</TableCell>
                    <TableCell>
                      <Select
                        size="small"
                        value={h.reaction}
                        onChange={(e) =>
                          set(h.id, { reaction: e.target.value as RotReaction })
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
                            {r === 'auto'
                              ? 'تلقائي'
                              : r === 'none'
                                ? 'بدون'
                                : r}
                          </MenuItem>
                        ))}
                      </Select>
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
                      <IconButton
                        size="small"
                        title="تكرار"
                        onClick={() =>
                          setHits([
                            ...doc.hits,
                            {
                              ...h,
                              id: uid(),
                              t: r2(h.t + 0.4),
                              burstCast: false,
                            },
                          ])
                        }
                      >
                        <ContentCopyIcon fontSize="inherit" />
                      </IconButton>
                      <IconButton
                        size="small"
                        color="error"
                        title="حذف"
                        onClick={() =>
                          setHits(doc.hits.filter((x) => x.id !== h.id))
                        }
                      >
                        <DeleteIcon fontSize="inherit" />
                      </IconButton>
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

// ------------------------------------------------------------------

function Results({
  result,
  members,
  names,
}: {
  result: RotationResult
  members: ReturnType<typeof membersOf>
  names: string[]
}) {
  const [tab, setTab] = useState(0)
  const { gender } = useDBMeta()
  const max = Math.max(...result.perMember.map((p) => p.dmg), 1)
  const pct = (v: number, d = 1) => `${fmt(v * 100, d)}%`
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
            ['DPS الفريق', fmt(result.dps)],
            ['إجمالي الضرر', fmt(result.total)],
            ['مدة الروتيشن', `${fmt(result.length, 2)}s`],
            ['عدد الضربات', String(result.hits.length)],
            [
              'تحذيرات',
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
            {result.warnings.map((w, i) => (
              <div key={i}>
                <b>{fmt(w.t, 2)}s</b>
                {w.member !== undefined && ` · ${names[w.member]}`} — {w.msg}
              </div>
            ))}
          </Alert>
        )}
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mt: 2, mb: 1 }}>
          <Tab label="الخط الزمني" />
          <Tab label="الطاقة" />
          <Tab label="سجل الضربات" />
        </Tabs>
        {tab === 0 && (
          <Timeline result={result} names={names} colors={SLOT_COLORS} />
        )}
        {tab === 1 && (
          <Box>
            <TableContainer>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    {[
                      'الشخصية',
                      'تكلفة Q',
                      'طاقة البداية',
                      'جزيئات (خام)',
                      'جزيئات × ER',
                      'ثابتة',
                      'المجموع',
                      'عند النهاية',
                      'ER',
                      'ER المطلوب≈',
                      'الحالة',
                    ].map((h) => (
                      <TableCell key={h}>{h}</TableCell>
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
                          <b>{fmt(e.end, 1)}</b> / {e.cost} (
                          {pct(e.end / e.cost, 0)})
                        </TableCell>
                        <TableCell>{pct(e.er, 0)}</TableCell>
                        <TableCell>
                          {Number.isFinite(e.erNeeded)
                            ? pct(e.erNeeded, 0)
                            : '—'}
                        </TableCell>
                        <TableCell
                          sx={{ color: ok ? 'success.main' : 'error.main' }}
                        >
                          {ok ? '✓ كافٍ' : '✗ ناقص'}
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
              الروتيشن يُحسب مرتين (حالة الثبات): الطاقة المكتسبة بعد البيرست
              تنتقل للروتيشن التالي. ER مأخوذ من حسابات GO لكل شخصية. الجزيئات:
              نفس العنصر 3، محايدة 2، مختلف 1، وخارج الساحة ×0.6.
            </Typography>
            <EnergyChart result={result} names={names} colors={SLOT_COLORS} />
          </Box>
        )}
        {tab === 2 && (
          <TableContainer sx={{ maxHeight: 520 }}>
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  {[
                    'الوقت',
                    'الشخصية',
                    'الضربة',
                    'العنصر',
                    'تطبيق',
                    'تفاعل',
                    'النشطة',
                    'الضرر (متوسط)',
                  ].map((h) => (
                    <TableCell key={h}>{h}</TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {result.hits.map((h, i) => (
                  <TableRow
                    key={i}
                    sx={
                      h.isReaction
                        ? { '& td': { color: '#d7c4ff' } }
                        : undefined
                    }
                  >
                    <TableCell>{fmt(h.t, 2)}</TableCell>
                    <TableCell>{names[h.member]}</TableCell>
                    <TableCell>{h.label}</TableCell>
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
        )}
        <Typography
          variant="caption"
          sx={{ display: 'block', mt: 1, opacity: 0.5 }}
        >
          حالات حساب GO المستخدمة: {result.states}
        </Typography>
      </CardContent>
    </CardThemed>
  )
}
