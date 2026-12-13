import { GlassSelect } from '@liquid-glass/react'
import type { Props } from 'react-select'

export function OpsSelect<Option, Multi extends boolean = false>(props: Props<Option, Multi>) {
  return (
    <GlassSelect<Option, Multi>
      classNamePrefix="ops-select"
      menuPortalTarget={document.body}
      {...props}
    />
  )
}

interface Choice<T> {
  value: T
  label: string
}

export function ChoiceMenu<T extends string | number>({
  name, className, options, value, onChange, display, placeholder,
}: {
  name: string
  className: string
  options: Choice<T>[]
  value: T | null
  onChange: (value: T) => void
  display?: string
  placeholder?: string
}) {
  return (
    <OpsSelect<Choice<T>>
      className={className}
      aria-label={name}
      classNames={{ menu: () => className + '-options' }}
      options={options}
      value={options.find(option => option.value === value) ?? null}
      formatOptionLabel={(option, meta) => meta.context === 'value' ? display ?? option.label : option.label}
      onChange={option => { if (option) onChange(option.value) }}
      placeholder={placeholder}
      isSearchable={false}
    />
  )
}
