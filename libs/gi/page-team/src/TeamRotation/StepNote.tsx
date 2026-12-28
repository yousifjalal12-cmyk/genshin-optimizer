/** The line under a step of the list: what the step really did in the sample run. */
import { Box } from '@mui/material'
import { Fragment, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ELE_COLOR, fmt, sec } from './Charts'
import { isPlunge } from './gcsim/kit'
import { type RefusedStep, refusalOf } from './gcsim/sampleRun'
import { buttonKind, type HitKind, type StepNote } from './gcsim/stepNotes'
import type { RotStep } from './types'

const NS = 'page_team_rotation'
const MAX_HITS = 3
/** shorter waits are normal between two actions (frames) */
const LONG_WAIT = 30

/** notes of the last sample run by step id: steps can move before the next run is done */
export interface SampleNotes {
  notes: Map<string, StepNote>
  refused?: RefusedStep & { id: string }
}

/** 3 or 2.5 */
const count = (n: number) => fmt(n, Math.abs(n - Math.round(n)) < 0.05 ? 0 : 1)

/** why gcsim refuses the action, in plain words, and its own message */
export function RefusalText({ message }: { message: string }) {
  const { t } = useTranslation(NS)
  return (
    <>
      {t(`refusal.${refusalOf(message)}`)}
      <Box component="bdi" dir="ltr" sx={{ display: 'block', opacity: 0.7 }}>
        {message}
      </Box>
    </>
  )
}

export function StepNoteLine({
  step,
  sample,
}: {
  step: RotStep
  sample: SampleNotes
}) {
  const { t } = useTranslation(NS)
  const note = sample.notes.get(step.id)
  const refused = sample.refused?.id === step.id ? sample.refused : undefined
  const parts: { key: string; node: ReactNode; color?: string }[] = []

  if (note) {
    const own = buttonKind(step.action)
    const kinds = new Map<HitKind, typeof note.hits>()
    for (const h of note.hits.slice(0, MAX_HITS))
      kinds.set(h.kind, [...(kinds.get(h.kind) ?? []), h])
    for (const [kind, hits] of kinds)
      parts.push({
        key: kind,
        node: (
          <>
            {kind !== own && (
              <Box component="b" sx={{ color: 'info.light' }}>
                <bdi>
                  {t('note.countsAs', { kind: t(`kind.${kind}`) })}
                </bdi>{' '}
              </Box>
            )}
            <bdi dir="ltr">
              {hits.map((h, i) => (
                <Fragment key={h.abil}>
                  {i > 0 && ' + '}
                  <span style={{ color: ELE_COLOR[h.ele] }}>{h.abil}</span>
                  {h.count !== note.loops && ` ×${count(h.count / note.loops)}`}
                </Fragment>
              ))}
            </bdi>
          </>
        ),
      })
    if (note.hits.length > MAX_HITS)
      parts.push({ key: 'more', node: `+${note.hits.length - MAX_HITS}` })
    const never = note.asked > 0 && note.skipped >= note.asked
    if (note.damage > 0)
      parts.push({
        key: 'dmg',
        node: <bdi dir="ltr">≈{fmt(note.damage)}</bdi>,
      })
    else if (own && !never && !refused)
      parts.push({ key: 'none', node: t('note.noDamage') })
    if (own && !never && note.frames > 0)
      parts.push({
        key: 'time',
        node: t('note.seconds', { s: fmt(sec(note.frames), 2) }),
      })
    if (note.waited >= LONG_WAIT && note.waitFor)
      parts.push({
        key: 'wait',
        color: 'warning.main',
        node: t('note.waits', {
          s: fmt(sec(note.waited), 1),
          why: t(`waitFor.${note.waitFor}`),
        }),
      })
    if (note.skipped > 0 && !refused)
      parts.push({
        key: 'skipped',
        color: 'warning.main',
        node: t(isPlunge(step.action) ? 'note.notInAir' : 'note.skipped', {
          k: note.skipped,
          n: note.asked,
        }),
      })
  }
  if (!parts.length && !refused) return null
  return (
    <Box
      dir="auto"
      sx={{
        flexBasis: '100%',
        fontSize: 12,
        pl: 4,
        lineHeight: 1.5,
        // the row itself is laid out from left to right in every language
        textAlign: 'left',
      }}
    >
      {parts.map((p, i) => (
        <Fragment key={p.key}>
          {i > 0 && <span style={{ opacity: 0.5 }}> · </span>}
          <Box component="span" sx={{ color: p.color, opacity: 0.9 }}>
            {p.node}
          </Box>
        </Fragment>
      ))}
      {refused && (
        <Box sx={{ color: 'error.main' }}>
          <b>{t('note.refused')}</b> <RefusalText message={refused.message} />
        </Box>
      )}
    </Box>
  )
}
