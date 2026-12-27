import { GlassLayer, GlassLens } from '@ops/liquid-glass-ui'
import type { ReactNode } from 'react'
import { useRailGesture } from './railGesture'

interface SelectionRailProps<T extends string> {
  className?: string
  name: string
  panelPrefix?: string
  items: ReadonlyArray<{ value: T; label: ReactNode }>
  value: T | null
  onChange: (value: T) => void
}

export function SelectionRail<T extends string>({
  className = '', name, panelPrefix, items, value, onChange,
}: SelectionRailProps<T>) {
  const gesture = useRailGesture()
  const active = Math.max(0, items.findIndex(option => option.value === value))
  return (
    <div className={`selection-rail ${className}`} data-no-swipe>
      <div className="glass-rail" data-glass-host="" role={panelPrefix ? 'tablist' : 'group'}
        aria-label={name} {...gesture}>
        <GlassLayer swell={false} />
        <GlassLens value={value} orientation="horizontal" />
        {items.map((option, i) => {
          const selected = option.value === value
          return (
            <button type="button" key={option.value} data-glass-option=""
              {...(panelPrefix ? {
                id: `${panelPrefix}-tab-${option.value}`, role: 'tab',
                'aria-controls': `${panelPrefix}-panel-${option.value}`, 'aria-selected': selected,
              } : { 'aria-pressed': selected })}
              tabIndex={active === i ? 0 : -1}
              onClick={() => { if (!selected) onChange(option.value) }}
              onKeyDown={event => {
                const next = { Home: 0, End: items.length - 1, ArrowLeft: i - 1, ArrowRight: i + 1 }[event.key]
                if (next === undefined) return
                event.preventDefault()
                const at = (next + items.length) % items.length
                event.currentTarget.parentElement?.querySelectorAll('button')[at]?.focus()
                if (items[at]!.value !== value) onChange(items[at]!.value)
              }}>
              {selected && <span data-glass-highlight="" aria-hidden />}
              <span className="rail-label">{option.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
