import {
  useId,
  useRef,
  useState,
  useLayoutEffect,
  useImperativeHandle,
  type ReactNode,
  type ComponentProps,
} from 'react'
import { GlassLayer, type GlassProps } from './surface.js'

export function GlassCheckbox({
  children,
  material,
  indeterminate = false,
  className = '',
  ref,
  ...input
}: Omit<ComponentProps<'input'>, 'type'> & GlassProps & { indeterminate?: boolean }) {
  const el = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => el.current!, [])
  useLayoutEffect(() => {
    el.current!.indeterminate = indeterminate
  })
  return (
    <label className={'lg-choice ' + className}>
      <input {...input} type="checkbox" ref={el} />
      <span className="lg-check-mark">
        <GlassLayer material={material} />
      </span>
      {children}
    </label>
  )
}

export type GlassOption<T extends string = string> = { value: T; label: ReactNode; disabled?: boolean }
export function GlassRadioGroup<T extends string>({
  label,
  items,
  name,
  value,
  onChange,
  material,
  disabled,
  className = '',
}: GlassProps & {
  label: string
  items: readonly GlassOption<T>[]
  name?: string
  value: T
  onChange: (value: T) => void
  disabled?: boolean
  className?: string
}) {
  const id = useId()
  return (
    <fieldset className={'lg-radios ' + className} disabled={disabled}>
      <legend>{label}</legend>
      {items.map((item) => (
        <label key={item.value} className="lg-choice">
          <input
            type="radio"
            name={name ?? id}
            value={item.value}
            checked={item.value === value}
            disabled={item.disabled}
            onChange={() => onChange(item.value)}
          />
          <span className="lg-check-mark">
            <GlassLayer material={material} />
          </span>
          {item.label}
        </label>
      ))}
    </fieldset>
  )
}

type SearchProps = Omit<
  ComponentProps<'input'>,
  'type' | 'onChange' | 'value' | 'defaultValue' | 'onSearch' | 'ref'
> &
  GlassProps & {
    value?: string
    defaultValue?: string
    onValueChange?: (value: string) => void
    onSearch?: (value: string) => void
    clearLabel?: string
  }
export function GlassSearchInput({
  value,
  defaultValue = '',
  onSearch,
  onValueChange,
  material,
  className = '',
  clearLabel = '清空搜索',
  onKeyDown,
  ...input
}: SearchProps) {
  const [text, setText] = useState(defaultValue)
  const ref = useRef<HTMLInputElement>(null)
  const current = value ?? text
  const change = (next: string) => {
    if (value === undefined) setText(next)
    onValueChange?.(next)
  }
  return (
    <div className={'lg-input lg-search ' + className} aria-disabled={input.disabled}>
      <GlassLayer material={material} />
      <span className="lg-magnifier" aria-hidden="true" />
      <input
        {...input}
        type="search"
        ref={ref}
        value={current}
        onChange={(e) => change(e.currentTarget.value)}
        onKeyDown={(e) => {
          onKeyDown?.(e)
          if (onSearch && !e.defaultPrevented && e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            onSearch(e.currentTarget.value)
          }
        }}
      />
      {current && !input.readOnly && (
        <button
          className="lg-clear"
          type="button"
          aria-label={clearLabel}
          disabled={input.disabled}
          onClick={() => {
            change('')
            ref.current?.focus()
          }}
        >
          ×
        </button>
      )}
    </div>
  )
}
export function GlassTextarea({ material, className = '', ...props }: ComponentProps<'textarea'> & GlassProps) {
  return (
    <div className={'lg-input lg-textarea ' + className} aria-disabled={props.disabled}>
      <GlassLayer material={material} />
      <textarea rows={3} {...props} />
    </div>
  )
}
