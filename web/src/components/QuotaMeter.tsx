import { percent } from '@/lib/format'

export function QuotaMeter({ label, used }: { label: string; used: number }) {
  const progress = Math.min(100, Math.max(0, used))
  const tone = used >= 85 ? 'danger' : used >= 70 ? 'warning' : 'normal'
  return (
    <span
      className={`quota-meter quota-meter--${tone}`}
      role="meter"
      aria-label={label + ' 周限使用率'}
      aria-valuenow={progress}
      aria-valuetext={percent(used)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <i style={{ transform: `scaleX(${progress / 100})` }} />
    </span>
  )
}
