import { Box, Typography } from '@mui/material'
import { useState } from 'react'
import type { ParsedSample } from './gcsim/sample'

export const ELE_COLOR: Record<string, string> = {
  pyro: '#ff8a5c',
  hydro: '#5cc8ff',
  electro: '#c79bff',
  cryo: '#a5f0ff',
  anemo: '#6ee7b7',
  geo: '#f5c542',
  dendro: '#a3e635',
  physical: '#cfcfcf',
}
export const SLOT_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05']

export const fmt = (n: number, d = 0) =>
  Number.isFinite(n)
    ? n.toLocaleString('en-US', {
        maximumFractionDigits: d,
        minimumFractionDigits: d,
      })
    : '∞'
/** gcsim runs at 60 frames per second */
export const sec = (f: number) => f / 60

const ACTION_COLOR: Record<string, string> = {
  skill: '#2e7d32',
  burst: '#b7791f',
  attack: '#3b4a63',
  charge: '#2b6cb0',
  aim: '#2b6cb0',
  high_plunge: '#553c9a',
  low_plunge: '#553c9a',
  dash: '#4a5568',
  jump: '#4a5568',
  walk: '#4a5568',
}

interface Props {
  s: ParsedSample
  /** [from, to] frames to show */
  range: [number, number]
  hoverHint: string
  buffTitle: string
}

export function Timeline({ s, range, hoverHint, buffTitle }: Props) {
  const [hover, setHover] = useState('')
  const [f0, f1] = range
  const W = 1000
  const padL = 120
  const padR = 12
  const span = Math.max(1, f1 - f0)
  const x = (f: number) =>
    padL + ((Math.min(Math.max(f, f0), f1) - f0) / span) * (W - padL - padR)
  const laneH = 46
  const H = s.team.length * laneH + 24
  const inRange = <T extends { frame: number }>(a: T[]) =>
    a.filter((e) => e.frame >= f0 && e.frame <= f1)
  const hits = inRange(s.hits)
  const maxHit = Math.max(...hits.map((h) => h.damage), 1)
  // on-field stints from swaps
  const stints: { from: number; to: number; m: number }[] = []
  const firstActor = s.actions[0]?.member ?? 0
  let cur = firstActor
  let from = 0
  for (const sw of s.swaps) {
    stints.push({ from, to: sw.frame, m: cur })
    cur = sw.to
    from = sw.frame
  }
  stints.push({ from, to: s.endFrame, m: cur })
  const stepSec = span / 60 > 40 ? 5 : span / 60 > 15 ? 2 : 1
  const ticks: number[] = []
  for (
    let t = Math.ceil(sec(f0) / stepSec) * stepSec;
    t <= sec(f1);
    t += stepSec
  )
    ticks.push(t)

  // buff lanes
  const buffs = s.statuses.filter((b) => b.end >= f0 && b.start <= f1)
  const laneKeys = [...new Set(buffs.map((b) => `${b.member}|${b.key}`))]

  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Box sx={{ minWidth: 820 }}>
        <Typography variant="caption" sx={{ minHeight: 20, display: 'block' }}>
          {hover || hoverHint}
        </Typography>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          style={{ display: 'block' }}
        >
          <title>timeline</title>
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={x(t * 60)}
                x2={x(t * 60)}
                y1={0}
                y2={H - 18}
                stroke="#ffffff14"
              />
              <text
                x={x(t * 60)}
                y={H - 4}
                fill="#999"
                fontSize={11}
                textAnchor="middle"
              >
                {t}s
              </text>
            </g>
          ))}
          {s.loops
            .filter((f) => f >= f0 && f <= f1)
            .map((f) => (
              <line
                key={`loop${f}`}
                x1={x(f)}
                x2={x(f)}
                y1={0}
                y2={H - 18}
                stroke="#f0b429"
                strokeDasharray="4 4"
              />
            ))}
          {s.team.map((_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lanes are team slots
            <g key={i} transform={`translate(0, ${i * laneH})`}>
              <text
                x={6}
                y={laneH / 2}
                fill="#eee"
                fontSize={13}
                fontWeight={600}
                dominantBaseline="middle"
              >
                {s.team[i]}
              </text>
              <line
                x1={padL}
                x2={W - padR}
                y1={laneH - 2}
                y2={laneH - 2}
                stroke="#ffffff22"
              />
              {stints
                .filter((st) => st.m === i && st.to >= f0 && st.from <= f1)
                .map((st) => (
                  <rect
                    key={`st${st.from}`}
                    x={x(st.from)}
                    y={2}
                    width={Math.max(1, x(st.to) - x(st.from))}
                    height={laneH - 6}
                    fill={SLOT_COLORS[i]}
                    opacity={0.12}
                  />
                ))}
              {s.actions
                .filter((a) => a.member === i && a.end >= f0 && a.start <= f1)
                .map((a) => (
                  // biome-ignore lint/a11y/noStaticElementInteractions: hover only updates the caption above the chart
                  <rect
                    key={`a${a.start}`}
                    x={x(a.start)}
                    y={4}
                    width={Math.max(1.5, x(a.end) - x(a.start) - 0.5)}
                    height={12}
                    rx={2}
                    fill={ACTION_COLOR[a.action] ?? '#4a5568'}
                    onMouseEnter={() =>
                      setHover(
                        `${fmt(sec(a.start), 2)}s → ${fmt(sec(a.end), 2)}s · ${s.team[i]} ${a.label} · ${a.end - a.start}f`
                      )
                    }
                  />
                ))}
              {hits
                .filter((h) => h.member === i)
                .map((h, k) => {
                  const hh = 4 + (h.damage / maxHit) * (laneH - 24)
                  return (
                    // biome-ignore lint/a11y/noStaticElementInteractions: hover only updates the caption above the chart
                    <rect
                      // biome-ignore lint/suspicious/noArrayIndexKey: several hits can share a frame
                      key={`h${h.frame}-${k}`}
                      x={x(h.frame) - 1}
                      y={laneH - 4 - hh}
                      width={2.5}
                      height={hh}
                      fill={ELE_COLOR[h.ele] ?? '#fff'}
                      onMouseEnter={() =>
                        setHover(
                          `${fmt(sec(h.frame), 2)}s · ${s.team[i]} · ${h.abil} · ${fmt(h.damage)}${h.crit ? ' (crit)' : ''}${h.amp ? ` · ${h.amp}` : ''}${h.cata ? ` · ${h.cata}` : ''}`
                        )
                      }
                    />
                  )
                })}
              {s.notReady
                .filter((r) => r.member === i && r.frame >= f0 && r.frame <= f1)
                .map((r) => (
                  // biome-ignore lint/a11y/noStaticElementInteractions: hover only updates the caption above the chart
                  <circle
                    key={`nr${r.frame}`}
                    cx={x(r.frame)}
                    cy={laneH - 8}
                    r={3}
                    fill="#ff6b6b"
                    onMouseEnter={() =>
                      setHover(`${fmt(sec(r.frame), 2)}s · ${r.msg}`)
                    }
                  />
                ))}
            </g>
          ))}
        </svg>
        {laneKeys.length > 0 && (
          <Box sx={{ mt: 1 }}>
            <Typography variant="caption" sx={{ opacity: 0.7 }}>
              {buffTitle}
            </Typography>
            {laneKeys.map((lk) => {
              const [m, key] = lk.split('|')
              const mi = +m
              return (
                <Box
                  key={lk}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    height: 16,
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
                      opacity: 0.85,
                    }}
                    title={key}
                  >
                    {mi >= 0 ? `${s.team[mi]} · ` : ''}
                    {key}
                  </Box>
                  <Box
                    sx={{
                      position: 'relative',
                      width: `${((W - padL - padR) / W) * 100}%`,
                      height: 11,
                    }}
                  >
                    {buffs
                      .filter((b) => `${b.member}|${b.key}` === lk)
                      .map((b) => (
                        <Box
                          key={`${b.start}`}
                          onMouseEnter={() =>
                            setHover(
                              `${key} · ${fmt(sec(b.start), 2)}s → ${fmt(sec(b.end), 2)}s (${fmt(sec(b.end - b.start), 2)}s)${b.refreshed ? ` · refreshed ×${b.refreshed}` : ''}`
                            )
                          }
                          sx={{
                            position: 'absolute',
                            left: `${((Math.max(b.start, f0) - f0) / span) * 100}%`,
                            width: `${(Math.max(1, Math.min(b.end, f1) - Math.max(b.start, f0)) / span) * 100}%`,
                            height: '100%',
                            borderRadius: 1,
                            bgcolor: mi >= 0 ? SLOT_COLORS[mi] : '#9e9e9e',
                            opacity: 0.6,
                          }}
                        />
                      ))}
                  </Box>
                </Box>
              )
            })}
          </Box>
        )}
      </Box>
    </Box>
  )
}

export function EnergyChart({
  s,
  range,
}: {
  s: ParsedSample
  range: [number, number]
}) {
  const [hf, setHf] = useState<number | null>(null)
  const [f0, f1] = range
  const W = 1000
  const H = 230
  const padL = 46
  const padR = 110
  const padT = 12
  const padB = 24
  const span = Math.max(1, f1 - f0)
  const x = (f: number) =>
    padL + ((Math.min(Math.max(f, f0), f1) - f0) / span) * (W - padL - padR)
  const y = (v: number) =>
    padT + (1 - Math.min(1, Math.max(0, v))) * (H - padT - padB)
  const frac = (i: number, e: number) =>
    s.maxEnergy[i] ? e / s.maxEnergy[i] : 0
  const valueAt = (i: number, f: number) => {
    let v = 0
    for (const p of s.energy[i]) {
      if (p.frame <= f) v = p.energy
      else break
    }
    return v
  }
  const path = (i: number) => {
    let d = `M${x(f0)},${y(frac(i, valueAt(i, f0)))}`
    let prev = frac(i, valueAt(i, f0))
    for (const p of s.energy[i]) {
      if (p.frame < f0 || p.frame > f1) continue
      const v = frac(i, p.energy)
      d += ` L${x(p.frame)},${y(prev)} L${x(p.frame)},${y(v)}`
      prev = v
    }
    return `${d} L${x(f1)},${y(prev)}`
  }
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Box sx={{ minWidth: 820 }}>
        <Box
          sx={{
            display: 'flex',
            gap: 2,
            flexWrap: 'wrap',
            fontSize: 12,
            mb: 0.5,
          }}
        >
          {s.team.map((nm, i) => (
            <span key={nm}>
              <span
                style={{
                  display: 'inline-block',
                  width: 12,
                  height: 3,
                  background: SLOT_COLORS[i],
                  marginInlineEnd: 4,
                  verticalAlign: 'middle',
                }}
              />
              {nm}
            </span>
          ))}
          {hf !== null && (
            <span style={{ opacity: 0.7 }}>
              @ {fmt(sec(hf), 2)}s:{' '}
              {s.team
                .map(
                  (nm, i) => `${nm} ${fmt(valueAt(i, hf), 1)}/${s.maxEnergy[i]}`
                )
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
            const f = f0 + ((px - padL) / (W - padL - padR)) * span
            setHf(f >= f0 && f <= f1 ? f : null)
          }}
          onMouseLeave={() => setHf(null)}
        >
          <title>energy</title>
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <g key={v}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y(v)}
                y2={y(v)}
                stroke="#ffffff14"
              />
              <text
                x={padL - 6}
                y={y(v)}
                fill="#999"
                fontSize={11}
                textAnchor="end"
                dominantBaseline="middle"
              >
                {v * 100}%
              </text>
            </g>
          ))}
          {s.team.map((nm, i) => (
            <path
              key={nm}
              d={path(i)}
              fill="none"
              stroke={SLOT_COLORS[i]}
              strokeWidth={2}
            />
          ))}
          {s.bursts
            .filter((b) => b.frame >= f0 && b.frame <= f1)
            .map((b) => (
              <circle
                key={`${b.member}-${b.frame}`}
                cx={x(b.frame)}
                cy={y(b.max ? b.energy / b.max : 0)}
                r={4.5}
                fill={SLOT_COLORS[b.member]}
                stroke="#111"
                strokeWidth={2}
              >
                <title>{`${s.team[b.member]} Q @ ${fmt(sec(b.frame), 2)}s — ${fmt(b.energy, 1)}/${b.max}`}</title>
              </circle>
            ))}
          {(() => {
            const items = s.team
              .map((nm, i) => ({ nm, i, v: frac(i, valueAt(i, f1)) }))
              .map((o) => ({ ...o, yy: y(o.v) }))
              .sort((a, b) => a.yy - b.yy)
            for (let k = 1; k < items.length; k++)
              items[k].yy = Math.max(items[k].yy, items[k - 1].yy + 14)
            return items.map((o) => (
              <text
                key={o.nm}
                x={W - padR + 6}
                y={o.yy}
                fill="#eee"
                fontSize={11}
                dominantBaseline="middle"
              >
                {o.nm} {fmt(o.v * 100)}%
              </text>
            ))
          })()}
          {hf !== null && (
            <line
              x1={x(hf)}
              x2={x(hf)}
              y1={padT}
              y2={H - padB}
              stroke="#777"
              strokeDasharray="3 3"
            />
          )}
        </svg>
      </Box>
    </Box>
  )
}

/** enemy aura durability over time (gcsim gauge units: 25 = 1U); decay between hits is linear in gcsim */
export function AuraChart({
  s,
  range,
}: {
  s: ParsedSample
  range: [number, number]
}) {
  const [f0, f1] = range
  const W = 1000
  const H = 200
  const padL = 46
  const padR = 90
  const padT = 10
  const padB = 24
  const span = Math.max(1, f1 - f0)
  const apps = s.applications.filter((a) => a.frame >= f0 && a.frame <= f1)
  const keys = [
    ...new Set(
      apps.flatMap((a) => [...Object.keys(a.before), ...Object.keys(a.after)])
    ),
  ]
  const maxU = Math.max(
    1,
    ...apps
      .flatMap((a) => [...Object.values(a.before), ...Object.values(a.after)])
      .map((v) => v / 25)
  )
  const x = (f: number) => padL + ((f - f0) / span) * (W - padL - padR)
  const y = (u: number) => padT + (1 - u / maxU) * (H - padT - padB)
  const color = (k: string) =>
    ELE_COLOR[k] ??
    (k === 'quicken'
      ? '#4ade80'
      : k === 'frozen'
        ? '#bfe8ff'
        : k.startsWith('burning')
          ? '#ff5a36'
          : '#bbb')
  const path = (k: string) => {
    let d = ''
    for (const a of apps) {
      const b = (a.before[k] ?? 0) / 25
      const af = (a.after[k] ?? 0) / 25
      d += `${d ? ' L' : 'M'}${x(a.frame)},${y(b)} L${x(a.frame)},${y(af)}`
    }
    return d
  }
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Box sx={{ minWidth: 820 }}>
        <Box
          sx={{
            display: 'flex',
            gap: 2,
            flexWrap: 'wrap',
            fontSize: 12,
            mb: 0.5,
          }}
        >
          {keys.map((k) => (
            <span key={k}>
              <span
                style={{
                  display: 'inline-block',
                  width: 12,
                  height: 3,
                  background: color(k),
                  marginInlineEnd: 4,
                  verticalAlign: 'middle',
                }}
              />
              {k}
            </span>
          ))}
        </Box>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          style={{ display: 'block' }}
        >
          <title>aura</title>
          {[0, 0.5, 1].map((v) => (
            <g key={v}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y(v * maxU)}
                y2={y(v * maxU)}
                stroke="#ffffff14"
              />
              <text
                x={padL - 6}
                y={y(v * maxU)}
                fill="#999"
                fontSize={11}
                textAnchor="end"
                dominantBaseline="middle"
              >
                {fmt(v * maxU, 1)}U
              </text>
            </g>
          ))}
          {keys.map((k) => (
            <path
              key={k}
              d={path(k)}
              fill="none"
              stroke={color(k)}
              strokeWidth={2}
            />
          ))}
          {apps.map((a, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: several applications can share a frame
            <circle
              key={`${a.frame}-${i}`}
              cx={x(a.frame)}
              cy={H - padB + 6}
              r={2.5}
              fill={color(a.ele)}
            >
              <title>{`${fmt(sec(a.frame), 2)}s ${s.team[a.member] ?? ''} ${a.abil}: ${a.ele} ${fmt(a.dur / 25, 2)}U`}</title>
            </circle>
          ))}
        </svg>
      </Box>
    </Box>
  )
}
