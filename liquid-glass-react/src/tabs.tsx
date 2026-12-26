import {
  useImperativeHandle,
  useRef,
  type ComponentProps,
  type ComponentType,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  type Ref,
} from 'react'
import { GlassLayer, type GlassProps } from './surface.js'
import { useLens, type GlassHandle, type LensMotion } from './lens.js'
import { clamp } from './optics.js'

type LinkProps = Omit<ComponentProps<'a'>, 'ref'> & { href: string }
type Item<T> = { value: T; label: ReactNode; icon?: ReactNode; href?: string }
type Props<T extends string> = Omit<ComponentProps<'div'>, 'onChange' | 'ref'> &
  GlassProps & {
    items: ReadonlyArray<Item<T>>
    value: T | null
    onChange?: (value: T) => void
    link?: ComponentType<LinkProps> | 'a'
    panelPrefix?: string
    ref?: Ref<GlassHandle>
  }
function Rail<T extends string>({
  value,
  items,
  material,
  ref,
  link: Link = 'a',
  panelPrefix,
  onChange,
  nav,
  className = '',
  style,
  role,
  ...props
}: Props<T> & { nav: boolean }) {
  const index = items.findIndex((item) => item.value === value)
  const { rail, control, interrupt } = useLens(index, items.length, material)
  const drag = useRef<{
    id: number
    from: number
    x: number
    width: number
    top: number
    height: number
    moved: boolean
  } | null>(null)
  const previewed = useRef<HTMLElement | null>(null)
  const skipClick = useRef(0)
  const tab = (i: number) => rail.current?.querySelectorAll<HTMLElement>('.lg-tab')[i]
  function preview(x: number | null, y?: number, motion: LensMotion = 'track') {
    const target = x === null ? null : (tab(Math.round(x)) ?? null)
    if (previewed.current !== target) {
      previewed.current?.removeAttribute('data-preview')
      target?.setAttribute('data-preview', '')
      previewed.current = target
    }
    if (x === null) control.current.rest()
    else control.current.move(x, y, motion)
  }
  useImperativeHandle(ref, () => ({ preview }))
  function down(e: PointerEvent<HTMLDivElement>) {
    if (
      e.button !== 0 ||
      e.isPrimary === false ||
      e.metaKey ||
      e.altKey ||
      e.ctrlKey ||
      e.shiftKey ||
      drag.current
    )
      return
    const button = (e.target as Element).closest<HTMLElement>('.lg-tab')
    if (!button) return
    const bar = e.currentTarget
    const rect = bar.getBoundingClientRect()
    const width = button.getBoundingClientRect().width || (rect.width - 8) / items.length
    const from = Number(button.dataset.index)
    if (width <= 0) return
    drag.current = { id: e.pointerId, x: e.clientX, from, width, top: rect.top, height: rect.height, moved: false }
    skipClick.current = 0
    interrupt.current = () => {
      drag.current = null
      previewed.current?.removeAttribute('data-preview')
      previewed.current = null
      skipClick.current = performance.now() + 460
    }
    button.setPointerCapture?.(e.pointerId)
    preview(from, (e.clientY - rect.top) / rect.height, 'press')
  }
  function track(e: PointerEvent<HTMLDivElement>) {
    const state = drag.current
    if (!state || e.pointerId !== state.id) return
    const dx = e.clientX - state.x
    if (!state.moved && Math.abs(dx) <= 4) return state.from
    state.moved = true
    const x = clamp(state.from + dx / state.width, 0, items.length - 1)
    preview(x, (e.clientY - state.top) / state.height)
    return Math.round(x)
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    const state = drag.current
    if (!state || e.pointerId !== state.id) return
    const dest = e.type === 'pointerup' ? track(e) : undefined
    drag.current = null
    interrupt.current = null
    preview(null)
    if (state.moved && dest !== undefined) {
      // 由真实链接处理路由与 basename。吞掉随后由原控制产生的兼容 click。
      skipClick.current = performance.now() + 460
      tab(dest)?.click()
    }
  }
  const panels = Boolean(panelPrefix)
  return (
    <div
      {...props}
      role={role ?? (nav ? 'navigation' : panels ? 'tablist' : 'group')}
      ref={rail}
      className={'lg-tab-bar ' + className}
      data-icons={items.some((i) => i.icon) ? '' : undefined}
      data-empty={index < 0 ? '' : undefined}
      style={{ '--lg-tabs': items.length || 1, '--lg-index': Math.max(0, index), ...style } as CSSProperties}
      onPointerDown={down}
      onPointerMove={track}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onClickCapture={(e) => {
        if (e.detail > 0 && performance.now() < skipClick.current) {
          e.preventDefault()
          e.stopPropagation()
          skipClick.current = 0
        }
      }}
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
        const i = Number((e.target as HTMLElement).closest<HTMLElement>('.lg-tab')?.dataset.index)
        const to = (
          {
            ArrowRight: (i + 1) % items.length,
            ArrowLeft: (i + items.length - 1) % items.length,
            Home: 0,
            End: items.length - 1,
          } as Record<string, number>
        )[e.key]
        if (to === undefined) return
        e.preventDefault()
        tab(to)?.focus()
        if (!nav) tab(to)?.click()
      }}
    >
      <GlassLayer rail material={material} />
      <span className="lg-tab-lens" aria-hidden="true" />
      <div className="lg-plane">
        {items.map(({ value: key, href, icon, label }, i) => {
          const selected = key === value
          const common = { className: 'lg-tab', 'data-index': i, 'data-selected': selected ? '' : undefined }
          const face = (
            <span className="lg-tab-face">
              {icon && (
                <span className="lg-tab-icon" aria-hidden="true">
                  {icon}
                </span>
              )}
              <span>{label}</span>
            </span>
          )
          const choose = () => onChange?.(key)
          return nav && href ? (
            <Link
              {...common}
              key={key}
              href={href}
              draggable={false}
              aria-current={selected ? 'page' : undefined}
              onClick={choose}
            >
              {face}
            </Link>
          ) : (
            <button
              type="button"
              {...common}
              key={key}
              aria-pressed={panels ? undefined : selected}
              role={panels ? 'tab' : undefined}
              aria-selected={panels ? selected : undefined}
              tabIndex={panels && !selected && !(i === 0 && index < 0) ? -1 : 0}
              id={panels ? panelPrefix + '-tab-' + key : undefined}
              aria-controls={panels ? panelPrefix + '-panel-' + key : undefined}
              onClick={choose}
            >
              {face}
            </button>
          )
        })}
      </div>
    </div>
  )
}
export function GlassTabBar<T extends string>(props: Props<T>) {
  return <Rail {...props} nav />
}
export function GlassSegmentedControl<T extends string>(props: Props<T>) {
  return <Rail {...props} nav={false} />
}
