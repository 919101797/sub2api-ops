import { GlassSegmentedControl } from '@liquid-glass/react'
import type { ReactNode } from 'react'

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
  return (
    <div className={`selection-rail ${className}`} data-no-swipe>
      <GlassSegmentedControl
        className="glass-rail"
        aria-label={name}
        items={items}
        value={value}
        onChange={onChange}
        {...(panelPrefix ? { panelPrefix } : {})}
      />
    </div>
  )
}
