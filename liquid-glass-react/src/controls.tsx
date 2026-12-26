import { useRef, type ComponentProps, type PointerEvent, type ReactNode } from 'react'
import { GlassLayer, type GlassProps } from './surface.js'
import { useLens } from './lens.js'
import { clamp } from './optics.js'

export function GlassButton({
  material,
  destructive,
  className = '',
  type = 'button',
  children,
  ...props
}: ComponentProps<'button'> & GlassProps & { destructive?: boolean }) {
  return (
    <button
      {...props}
      type={type}
      data-destructive={destructive ? '' : undefined}
      className={'lg-button ' + className}
    >
      <GlassLayer material={material} />
      {children}
    </button>
  )
}
export function GlassToolbar({
  material,
  className = '',
  children,
  ...props
}: ComponentProps<'div'> & GlassProps) {
  return (
    <div role="group" {...props} className={'lg-toolbar ' + className}>
      <GlassLayer material={material} />
      {children}
    </div>
  )
}
export function GlassInput({
  material,
  leading,
  className = '',
  ...props
}: ComponentProps<'input'> & GlassProps & { leading?: ReactNode }) {
  const Tag = leading ? 'label' : 'div'
  return (
    <Tag className={'lg-input ' + className} aria-disabled={props.disabled}>
      <GlassLayer material={material} />
      {leading}
      <input {...props} />
    </Tag>
  )
}

export function GlassSwitch({
  checked,
  onCheckedChange,
  disabled,
  className = '',
  material,
  ...props
}: Omit<ComponentProps<'button'>, 'onChange'> &
  GlassProps & { checked: boolean; onCheckedChange: (checked: boolean) => void }) {
  const { rail, control, interrupt } = useLens(Number(checked), 2, material, true)
  const gesture = useRef<{ x: number; id: number; travel: number; from: number; moved: boolean } | null>(null)
  const ignore = useRef(false)
  function move(e: PointerEvent<HTMLButtonElement>) {
    const active = gesture.current
    if (!active || active.id !== e.pointerId) return
    const dx = e.clientX - active.x
    if (!active.moved && Math.abs(dx) <= 3) return
    active.moved = true
    const pos = clamp(active.from + dx / active.travel)
    control.current.move(pos)
    return pos >= 0.5
  }
  function finish(e: PointerEvent<HTMLButtonElement>) {
    const active = gesture.current
    if (!active || e.pointerId !== active.id) return
    const next = e.type === 'pointerup' ? move(e) : undefined
    gesture.current = null
    interrupt.current = null
    control.current.rest()
    if (next !== undefined && active.moved) {
      ignore.current = true
      if (next !== checked && !disabled) onCheckedChange(next)
    }
  }
  return (
    <div ref={rail} className="lg-knob lg-switch" data-on={checked ? '' : undefined} aria-disabled={disabled}>
      <GlassLayer rail material={material} />
      <span aria-hidden="true" className="lg-tab-lens" />
      <button
        {...props}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        className={'lg-plane ' + className}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0 || e.isPrimary === false || gesture.current) return
          ignore.current = false
          const thumb = rail.current!.querySelector<HTMLElement>('.lg-tab-lens')!
          gesture.current = {
            id: e.pointerId,
            x: e.clientX,
            travel: Math.max(1, e.currentTarget.clientWidth - thumb.offsetWidth - 6),
            from: Number(checked),
            moved: false,
          }
          interrupt.current = () => {
            gesture.current = null
            ignore.current = true
          }
          e.currentTarget.setPointerCapture?.(e.pointerId)
          control.current.move(Number(checked), 0.5, 'press')
        }}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onClick={(e) => {
          if (ignore.current && e.detail > 0) {
            ignore.current = false
            return
          }
          onCheckedChange(!checked)
        }}
      />
    </div>
  )
}

type SliderProps = Omit<ComponentProps<'input'>, 'type' | 'value' | 'min' | 'step' | 'max' | 'onChange'> &
  GlassProps & {
    min?: number
    max?: number
    step?: number
    value: number
    onValueChange: (value: number) => void
  }
export function GlassSlider({
  value,
  min = 0,
  max = 100,
  step = 1,
  onValueChange,
  material,
  disabled,
  className = '',
  ...props
}: SliderProps) {
  const pos = (n: number) => clamp((n - min) / (max - min || 1))
  const { rail, control, interrupt } = useLens(pos(value), 2, material, true)
  const down = useRef<{ x: number; id: number; moved: boolean } | null>(null)
  function end() {
    down.current = null
    interrupt.current = null
    control.current.rest()
  }
  return (
    <div ref={rail} className={'lg-knob lg-slider ' + className} aria-disabled={disabled}>
      <span aria-hidden="true" className="lg-tab-lens" />
      <div className="lg-plane" aria-disabled={disabled}>
        <GlassLayer rail material={material} />
        <input
          {...props}
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(event) => {
            const n = event.currentTarget.valueAsNumber
            if (down.current) control.current.move(pos(n), 0.5, down.current.moved ? 'track' : 'press')
            onValueChange(n)
          }}
          onPointerDown={(event) => {
            if (disabled || event.button !== 0 || down.current) return
            event.currentTarget.setPointerCapture?.(event.pointerId)
            down.current = { x: event.clientX, id: event.pointerId, moved: false }
            interrupt.current = () => {
              down.current = null
            }
            control.current.move(pos(value), 0.5, 'press')
          }}
          onPointerMove={(event) => {
            const active = down.current
            if (active && active.id === event.pointerId && Math.abs(event.clientX - active.x) > 4)
              active.moved = true
            props.onPointerMove?.(event)
          }}
          onPointerUp={end}
          onLostPointerCapture={end}
          onPointerCancel={end}
          onBlur={end}
        />
      </div>
    </div>
  )
}
