import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { GlassLayer, type GlassProps } from './surface.js'
import { GlassButton } from './controls.js'

const stack: HTMLElement[] = []
const inerted = new Set<HTMLElement>()
let initialOverflow = ''
let origin: HTMLElement | null = null
// 路由离开时可能先卸载最外层。只在最后一个浮层关闭后恢复页面。
function enterModal(current: HTMLElement) {
  const trigger = document.activeElement as HTMLElement | null
  if (!stack.length) {
    origin = trigger
    initialOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
  }
  for (const el of document.body.children) {
    if (!(el instanceof HTMLElement) || el === current || el.inert || el.matches('script,style,link')) continue
    el.inert = true
    inerted.add(el)
  }
  stack.push(current)
  return () => {
    const top = stack.at(-1) === current
    stack.splice(stack.indexOf(current), 1)
    inerted.delete(current)
    const next = stack.at(-1)
    if (next) {
      if (inerted.delete(next)) next.inert = false
      if (top && trigger?.isConnected && next.contains(trigger)) trigger.focus()
      return
    }
    for (const el of inerted) el.inert = false
    inerted.clear()
    document.body.style.overflow = initialOverflow
    if (origin?.isConnected) origin.focus()
    origin = null
  }
}
function containFocus(panel: HTMLElement, event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.defaultPrevented) return
  const controls = Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button:enabled,a[href],input:enabled,select:enabled,textarea:enabled,[tabindex="0"]',
    ),
  ).filter((e) => !e.closest('[hidden],[inert]') && e.tabIndex >= 0)
  const first = controls[0],
    last = controls.at(-1)
  const active = document.activeElement
  if (
    !first ||
    !panel.contains(active) ||
    active === panel ||
    (event.shiftKey ? active === first : active === last)
  ) {
    event.preventDefault()
    ;((event.shiftKey ? last : first) ?? panel).focus()
  }
}

interface DialogProps extends GlassProps {
  title: string
  onClose: () => void
  children: ReactNode | ((close: () => void) => ReactNode)
  busy?: boolean
  className?: string
  layerClassName?: string
  closeDelay?: number
  renderHeader?: (id: string, close: () => void) => ReactNode
}

export function GlassDialog({
  title,
  onClose,
  material,
  children,
  className = '',
  layerClassName = '',
  renderHeader,
  busy = false,
  closeDelay = 0,
}: DialogProps) {
  const id = useId()
  const layer = useRef<HTMLDivElement>(null)
  const panel = useRef<HTMLElement>(null)
  const callback = useRef(onClose)
  const pending = useRef(busy)
  callback.current = onClose
  pending.current = busy
  const [closing, setClosing] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const close = useCallback(() => {
    if (pending.current || timer.current) return
    if (!closeDelay || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      callback.current()
      return
    }
    setClosing(true)
    timer.current = setTimeout(() => callback.current(), closeDelay)
  }, [closeDelay])
  useEffect(() => {
    const current = layer.current!,
      box = panel.current!
    const leave = enterModal(current)
    const focus = box.querySelector<HTMLElement>('[data-autofocus]') ?? box
    focus.focus()
    const key = (e: KeyboardEvent) => {
      if (stack.at(-1) !== current || e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.preventDefault()
        close()
      } else containFocus(box, e)
    }
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('keydown', key)
      if (timer.current) clearTimeout(timer.current)
      leave()
    }
  }, [close])
  return createPortal(
    <div
      ref={layer}
      data-modal-layer=""
      className={'lg-modal ' + layerClassName + (closing ? ' is-closing' : '')}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <section
        className={'lg-panel ' + className}
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={id}
        tabIndex={-1}
      >
        <GlassLayer edge material={material} />
        {renderHeader ? (
          renderHeader(id, close)
        ) : (
          <header className="lg-heading">
            <h2 id={id}>{title}</h2>
            <GlassButton disabled={busy} onClick={close} aria-label={'关闭' + title}>
              ×
            </GlassButton>
          </header>
        )}
        {typeof children === 'function' ? children(close) : children}
      </section>
    </div>,
    document.body,
  )
}

export function GlassPopover({
  ref,
  onDismiss,
  material,
  children,
  className = '',
  onKeyDown,
  ...props
}: ComponentProps<'div'> & GlassProps & { onDismiss?: () => void }) {
  const box = useRef<HTMLDivElement>(null)
  useImperativeHandle(ref, () => box.current!, [])
  useLayoutEffect(() => {
    const el = box.current!
    const origin = document.activeElement
    const initial = el.querySelector<HTMLElement>('[data-autofocus]') ?? el
    initial.focus({ preventScroll: true })
    return () => {
      if (origin instanceof HTMLElement && origin.isConnected && el.contains(document.activeElement)) {
        origin.focus({ preventScroll: true })
      }
    }
  }, [])
  return (
    <div
      ref={box}
      role="dialog"
      tabIndex={-1}
      {...props}
      className={'lg-panel lg-popover ' + className}
      onKeyDown={(e) => {
        onKeyDown?.(e)
        if (e.defaultPrevented) return
        if (onDismiss && e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          onDismiss()
        } else if (e.key === 'Tab') containFocus(e.currentTarget, e.nativeEvent)
      }}
    >
      <GlassLayer edge material={material} />
      {children}
    </div>
  )
}

export function GlassDrawer({
  side = 'right',
  className = '',
  layerClassName = '',
  ...props
}: DialogProps & { side?: 'left' | 'right' | 'top' | 'bottom' }) {
  return (
    <GlassDialog
      {...props}
      layerClassName={'lg-drawer-layer lg-drawer-' + side + ' ' + layerClassName}
      className={'lg-drawer ' + className}
    />
  )
}
