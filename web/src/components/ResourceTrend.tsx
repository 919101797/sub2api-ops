import { useId, useMemo, useState, type PointerEvent, type ReactNode } from 'react'
import type { ResourcePoint } from '@shared/resources'
import { dateTime } from '@/lib/format'

interface Props {
  title: string
  control?: ReactNode
  minimum?: boolean
  points: ResourcePoint[]
  value: (point: ResourcePoint) => number | null
  format: (n: number) => string
}

function plot(points: ResourcePoint[], value: Props['value']) {
  const readings = points.map(value)
  const numbers = readings.filter((reading) => reading !== null)
  const ceiling = Math.max(1, ...numbers)
  const start = Date.parse(points[0]!.at)
  const span = Math.max(1, Date.parse(points.at(-1)!.at) - start)
  const samples = points.map((point, i) => {
    const reading = readings[i] ?? null
    const x = points.length === 1 ? 360 : 12 + ((Date.parse(point.at) - start) / span) * 696
    const y = reading === null ? null : 150 - (reading / ceiling) * 125
    const move = i === 0 || point.gap || readings[i - 1] === null
    return { x, y, move, reading, at: point.at }
  })
  // 每个连续区间单独闭合，断档处留白，孤立采样点只画标记。
  let path = ''
  let area = ''
  let segment = ''
  let firstX = ''
  samples.forEach((point, index) => {
    if (point.y === null) return
    const x = point.x.toFixed(2)
    if (point.move) {
      firstX = x
      segment = ''
    }
    segment += (point.move ? 'M' : 'L') + x + ',' + point.y.toFixed(2)
    const next = samples[index + 1]
    if (next && !next.move && next.y !== null) return
    path += segment
    if (!point.move) area += `${segment}L${x},150L${firstX},150Z`
  })
  const isolated = samples.filter(
    (p, i) =>
      p.y !== null && p.move && (i === samples.length - 1 || samples[i + 1]!.move || samples[i + 1]!.y === null),
  )
  return { samples, path, area, isolated, numbers }
}

export function ResourceTrend({ title, points, value, format, control, minimum }: Props) {
  const gradient = useId()
  const [selected, select] = useState<string | null>(null)
  const chart = useMemo(() => (points.length ? plot(points, value) : null), [points, value])
  const index = chart?.samples.findIndex((sample) => sample.at === selected) ?? -1
  const active = index >= 0 ? index : points.length - 1
  const sample = chart?.samples[active]
  const reading = sample?.reading == null ? '无数据' : format(sample.reading)
  const extreme = chart?.numbers.length ? format((minimum ? Math.min : Math.max)(...chart.numbers)) : '—'
  const inspect = (event: PointerEvent<HTMLDivElement>) => {
    if (!chart) return
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const x = ((event.clientX - left) * 720) / width
    const closest = chart.samples.reduce((a, b) => (Math.abs(a.x - x) < Math.abs(b.x - x) ? a : b))
    select(closest.at)
  }
  return (
    <section className="resource-chart" aria-label={title}>
      <header>
        {control ?? <h2>{title}</h2>}
        <span>
          {minimum ? '区间最低' : '区间最高'} {extreme}
        </span>
      </header>
      {chart && sample ? (
        <>
          <div
            className="resource-plot"
            data-no-swipe
            role="slider"
            tabIndex={0}
            aria-label={title}
            aria-valuemin={1}
            aria-valuemax={points.length}
            aria-valuenow={active + 1}
            aria-valuetext={dateTime(sample.at) + ' · ' + reading}
            onPointerDown={inspect}
            onPointerMove={inspect}
            onPointerLeave={(event) => {
              if (event.pointerType === 'mouse' && !event.currentTarget.matches(':focus-visible')) select(null)
            }}
            onFocus={(event) => {
              if (event.currentTarget.matches(':focus-visible')) select(sample.at)
            }}
            onBlur={() => select(null)}
            onKeyDown={(event) => {
              const next = {
                ArrowLeft: active - 1,
                ArrowDown: active - 1,
                ArrowRight: active + 1,
                ArrowUp: active + 1,
                Home: 0,
                End: points.length - 1,
              }[event.key]
              if (next === undefined) return
              event.preventDefault()
              select(points[Math.max(0, Math.min(next, points.length - 1))]!.at)
            }}
          >
            <svg viewBox="0 0 720 170" aria-hidden="true">
              {[25, 87, 150].map((y) => (
                <line key={y} x1="12" x2="708" y1={y} y2={y} className="resource-chart__grid" />
              ))}
              <defs>
                <linearGradient id={gradient} x2="0" y2="1">
                  <stop stopColor="currentColor" stopOpacity=".19" />
                  <stop offset="1" stopColor="currentColor" stopOpacity=".01" />
                </linearGradient>
              </defs>
              <path d={chart.area} fill={`url(#${gradient})`} className="resource-chart__area" />
              <path d={chart.path} className="resource-chart__line" />
              {chart.isolated.map((p) => (
                <circle key={p.at} cx={p.x} cy={p.y!} r="4" className="resource-chart__point" />
              ))}
              {index >= 0 && (
                <>
                  <line x1={sample.x} x2={sample.x} y1="10" y2="160" className="resource-chart__cursor" />
                  {sample.y !== null && <circle cx={sample.x} cy={sample.y} r="7" className="resource-chart__marker" />}
                </>
              )}
            </svg>
          </div>
          {index >= 0 ? (
            <footer>
              <span>{dateTime(sample.at)}</span>
              <strong>{reading}</strong>
            </footer>
          ) : (
            <footer>
              <span>{dateTime(points[0]!.at)}</span>
              <span>{dateTime(points.at(-1)!.lastAt)}</span>
            </footer>
          )}
        </>
      ) : (
        <div className="resource-empty">暂无采样</div>
      )}
    </section>
  )
}
