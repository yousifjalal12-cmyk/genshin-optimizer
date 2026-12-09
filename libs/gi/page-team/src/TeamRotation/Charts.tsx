import { Box, Typography } from '@mui/material'
import { type ReactNode, useState } from 'react'
import type { Ele } from './aura'
import type { RotationResult } from './calc'

export const ELE_COLOR: Record<Ele, string> = {
  pyro: '#ff8a5c',
  hydro: '#5cc8ff',
  electro: '#c79bff',
  cryo: '#a5f0ff',
  anemo: '#6ee7b7',
  geo: '#f5c542',
  dendro: '#a3e635',
  physical: '#cfcfcf',
}

const fmt = (n: number, d = 0) =>
  Number.isFinite(n)
    ? n.toLocaleString('en-US', {
        maximumFractionDigits: d,
        minimumFractionDigits: d,
      })
    : '∞'

interface Props {
  result: RotationResult
  names: string[]
  colors: string[]
}

export interface BuffLane {
  key: string
  label: ReactNode
  spans: { start: number; end: number; auto: boolean; value: string }[]
}

export function Timeline({
  result,
  names,
  colors,
  lanes = [],
  hoverHint,
  lanesTitle,
}: Props & { lanes?: BuffLane[]; hoverHint: string; lanesTitle: string }) {
  const [hover, setHover] = useState<string>('')
  const W = 1000
  const padL = 110
  const padR = 16
  const L = Math.max(result.length, ...result.hits.map((h) => h.t)) + 0.3
  const x = (t: number) => padL + (t / L) * (W - padL - padR)
  const laneH = 44
  const H = names.length * laneH + 28
  const maxHit = Math.max(...result.hits.map((h) => h.dmg), 1)
  // on-field segments from swaps
  const segs: { from: number; to: number; m: number }[] = []
  result.swaps.forEach((s, i) => {
    const next = result.swaps[i + 1]?.t ?? L
    segs.push({ from: s.t, to: next, m: s.to })
  })
  return (
    <Box>
      <Typography variant="caption" sx={{ minHeight: 20, display: 'block' }}>
        {hover || hoverHint}
      </Typography>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block' }}>
        {Array.from({ length: Math.floor(L) + 1 }, (_, t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={0} y2={H - 18} stroke="#ffffff14" />
            {t % 2 === 0 && (
              <text
                x={x(t)}
                y={H - 4}
                fill="#999"
                fontSize={11}
                textAnchor="middle"
              >
                {t}s
              </text>
            )}
          </g>
        ))}
        <line
          x1={x(result.length)}
          x2={x(result.length)}
          y1={0}
          y2={H - 18}
          stroke="#f0b429"
          strokeDasharray="4 4"
        />
        {names.map((nm, i) => (
          <g key={i} transform={`translate(0, ${i * laneH})`}>
            <text
              x={6}
              y={laneH / 2}
              fill="#eee"
              fontSize={13}
              fontWeight={600}
              dominantBaseline="middle"
            >
              {nm}
            </text>
            <line
              x1={padL}
              x2={W - padR}
              y1={laneH - 2}
              y2={laneH - 2}
              stroke="#ffffff22"
            />
            {segs
              .filter((s) => s.m === i)
              .map((s, k) => (
                <rect
                  key={k}
                  x={x(s.from)}
                  y={2}
                  width={Math.max(1, x(s.to) - x(s.from))}
                  height={laneH - 6}
                  fill={colors[i]}
                  opacity={0.12}
                />
              ))}
            {result.hits
              .filter((h) => h.member === i)
              .map((h, k) => {
                const hh = 5 + (h.dmg / maxHit) * (laneH - 12)
                return (
                  // biome-ignore lint/a11y/noStaticElementInteractions: hover only updates the caption above the chart
                  <rect
                    key={k}
                    x={x(h.t) - 1.5}
                    y={laneH - 4 - hh}
                    width={3}
                    height={hh}
                    fill={h.isReaction ? '#ffffff' : ELE_COLOR[h.ele]}
                    onMouseEnter={() =>
                      setHover(
                        `${fmt(h.t, 2)}s · ${nm} · ${h.label} · ${fmt(h.dmg)}${h.reaction ? ` (${h.reaction})` : ''}`
                      )
                    }
                  />
                )
              })}
          </g>
        ))}
      </svg>
      {lanes.length > 0 && (
        <Box sx={{ mt: 1 }}>
          <Typography variant="caption" sx={{ opacity: 0.7 }}>
            {lanesTitle}
          </Typography>
          {lanes.map((lane) => (
            <Box
              key={lane.key}
              sx={{
                display: 'flex',
                alignItems: 'center',
                height: 18,
                fontSize: 11,
              }}
            >
              <Box
                sx={{
                  width: `${(padL / W) * 100}%`,
                  pr: 1,
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  textOverflow: 'ellipsis',
                  opacity: 0.8,
                }}
              >
                {lane.label}
              </Box>
              <Box
                sx={{
                  position: 'relative',
                  width: `${((W - padL - padR) / W) * 100}%`,
                  height: 12,
                }}
              >
                {lane.spans.map((sp, k) => (
                  <Box
                    // biome-ignore lint/suspicious/noArrayIndexKey: spans have no id
                    key={k}
                    title={`${fmt(sp.start, 2)}s – ${fmt(sp.end, 2)}s · ${sp.value}`}
                    onMouseEnter={() =>
                      setHover(
                        `${fmt(sp.start, 2)}s – ${fmt(sp.end, 2)}s · ${sp.value}`
                      )
                    }
                    sx={{
                      position: 'absolute',
                      left: `${(Math.max(0, sp.start) / L) * 100}%`,
                      width: `${(Math.max(0.05, Math.min(sp.end, L) - Math.max(0, sp.start)) / L) * 100}%`,
                      height: '100%',
                      borderRadius: 1,
                      bgcolor: sp.auto
                        ? 'rgba(51,140,237,0.55)'
                        : 'rgba(210,142,5,0.6)',
                    }}
                  />
                ))}
              </Box>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  )
}

export function EnergyChart({ result, names, colors }: Props) {
  const [ht, setHt] = useState<number | null>(null)
  const W = 1000
  const H = 240
  const padL = 46
  const padR = 110
  const padT = 12
  const padB = 24
  const L = Math.max(
    result.length,
    ...result.energy.flatMap((e) => e.series.map((p) => p.t))
  )
  const x = (t: number) => padL + (t / L) * (W - padL - padR)
  const y = (f: number) => padT + (1 - Math.min(1, f)) * (H - padT - padB)
  // cheap to recompute: no memo needed
  const paths = result.energy.map((e) => {
    let d = ''
    let prev: number | null = null
    for (const p of e.series) {
      const f = p.e / e.cost
      d +=
        prev === null
          ? `M${x(p.t)},${y(f)}`
          : ` L${x(p.t)},${y(prev)} L${x(p.t)},${y(f)}`
      prev = f
    }
    if (prev !== null) d += ` L${x(L)},${y(prev)}`
    return d
  })
  const valueAt = (s: { t: number; e: number }[], t: number) => {
    let v = s[0]?.e ?? 0
    for (const p of s) {
      if (p.t <= t) v = p.e
      else break
    }
    return v
  }
  const labels = result.energy
    .map((e) => {
      const f = (e.series[e.series.length - 1]?.e ?? 0) / e.cost
      return { m: e.member, f, yy: y(f) }
    })
    .sort((a, b) => a.yy - b.yy)
  for (let i = 1; i < labels.length; i++)
    labels[i].yy = Math.max(labels[i].yy, labels[i - 1].yy + 14)
  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          gap: 2,
          flexWrap: 'wrap',
          fontSize: 12,
          mb: 0.5,
        }}
      >
        {names.map((nm, i) => (
          <span key={i}>
            <span
              style={{
                display: 'inline-block',
                width: 12,
                height: 3,
                background: colors[i],
                marginInlineEnd: 4,
                verticalAlign: 'middle',
              }}
            />
            {nm}
          </span>
        ))}
        {ht !== null && (
          <span style={{ opacity: 0.7 }}>
            @ {fmt(ht, 2)}s:{' '}
            {result.energy
              .map((e) => `${names[e.member]} ${fmt(valueAt(e.series, ht), 1)}`)
              .join(' · ')}
          </span>
        )}
      </Box>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        style={{ display: 'block' }}
        onMouseMove={(ev) => {
          const r = ev.currentTarget.getBoundingClientRect()
          const px = ((ev.clientX - r.left) / r.width) * W
          const t = ((px - padL) / (W - padL - padR)) * L
          setHt(t >= 0 && t <= L ? t : null)
        }}
        onMouseLeave={() => setHt(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line
              x1={padL}
              x2={W - padR}
              y1={y(f)}
              y2={y(f)}
              stroke="#ffffff14"
            />
            <text
              x={padL - 6}
              y={y(f)}
              fill="#999"
              fontSize={11}
              textAnchor="end"
              dominantBaseline="middle"
            >
              {f * 100}%
            </text>
          </g>
        ))}
        {Array.from({ length: Math.floor(L / 2) + 1 }, (_, i) => i * 2).map(
          (t) => (
            <text
              key={t}
              x={x(t)}
              y={H - 6}
              fill="#999"
              fontSize={11}
              textAnchor="middle"
            >
              {t}s
            </text>
          )
        )}
        {paths.map((d, i) => (
          <path key={i} d={d} fill="none" stroke={colors[i]} strokeWidth={2} />
        ))}
        {labels.map(({ m, f, yy }) => (
          <text
            key={m}
            x={W - padR + 6}
            y={yy}
            fill="#eee"
            fontSize={11}
            dominantBaseline="middle"
          >
            {names[m]} {fmt(f * 100)}%
          </text>
        ))}
        {result.energy.flatMap((e) =>
          e.bursts.map((b, k) => (
            <circle
              key={`${e.member}-${k}`}
              cx={x(b.t)}
              cy={y(b.energy / e.cost)}
              r={4.5}
              fill={colors[e.member]}
              stroke="#111"
              strokeWidth={2}
            >
              <title>{`${names[e.member]} Q @ ${fmt(b.t, 2)}s — ${fmt(b.energy, 1)}/${e.cost}`}</title>
            </circle>
          ))
        )}
        {ht !== null && (
          <line
            x1={x(ht)}
            x2={x(ht)}
            y1={padT}
            y2={H - padB}
            stroke="#777"
            strokeDasharray="3 3"
          />
        )}
      </svg>
    </Box>
  )
}

export { fmt }
