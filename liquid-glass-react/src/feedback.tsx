import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { GlassLayer, GlassSurface, type GlassProps } from './surface.js'

type Tone = 'info' | 'success' | 'warning' | 'error'
type AlertProps = GlassProps &
  Omit<ComponentProps<'div'>, 'title'> & {
    tone?: Tone
    title?: ReactNode
    onDismiss?: () => void
    closeLabel?: string
  }
export function GlassAlert({
  title,
  children,
  material,
  tone = 'info',
  className = '',
  onDismiss,
  closeLabel = '关闭提示',
  ...props
}: AlertProps) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      {...props}
      className={'lg-alert ' + className}
      data-tone={tone}
    >
      <GlassLayer material={material} />
      <div>
        {title && <strong>{title}</strong>}
        {children}
      </div>
      {onDismiss && (
        <button className="lg-clear" type="button" aria-label={closeLabel} onClick={onDismiss}>
          ×
        </button>
      )}
    </div>
  )
}
export type GlassMessage = {
  message: ReactNode
  title?: ReactNode
  tone?: Tone
  duration?: number
  closeLabel?: string
}
type Notifications = { notify: (options: GlassMessage) => number; dismiss: (id: number) => void }
const ToastContext = createContext<Notifications | null>(null)
export function useGlassToast() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('需要在 GlassToastProvider 内调用 useGlassToast')
  return context
}
export function GlassToast({
  message,
  title,
  tone,
  duration = tone === 'error' ? 0 : 5000,
  onDismiss,
  material,
  closeLabel = '关闭通知',
}: GlassMessage & GlassProps & { onDismiss: () => void }) {
  const close = useRef(onDismiss)
  close.current = onDismiss
  const [hover, pointer] = useState(false),
    [focused, focus] = useState(false)
  const paused = hover || focused
  const remaining = useRef(duration)
  useEffect(() => {
    remaining.current = duration
  }, [duration])
  useEffect(() => {
    if (paused || duration <= 0) return
    let timer: ReturnType<typeof setTimeout> | undefined,
      start = 0
    function pause() {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
        remaining.current -= performance.now() - start
      }
    }
    function sync() {
      pause()
      if (document.hidden) return
      start = performance.now()
      timer = setTimeout(() => close.current(), Math.max(0, remaining.current))
    }
    document.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      pause()
      document.removeEventListener('visibilitychange', sync)
    }
  }, [paused, duration])
  return (
    <GlassAlert
      title={title}
      tone={tone}
      onDismiss={onDismiss}
      closeLabel={closeLabel}
      material={material}
      onPointerEnter={() => pointer(true)}
      onPointerLeave={() => pointer(false)}
      onFocus={() => focus(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) focus(false)
      }}
    >
      {message}
    </GlassAlert>
  )
}
export function GlassToastProvider({
  children,
  limit = 3,
  material,
  position = 'bottom',
}: GlassProps & { children: ReactNode; limit?: number; position?: 'top' | 'bottom' }) {
  const [items, set] = useState<(GlassMessage & { id: number })[]>([])
  const id = useRef(0)
  const max = Math.max(1, Math.floor(limit) || 1)
  const context = useMemo<Notifications>(
    () => ({
      notify(options) {
        const next = ++id.current
        set((prev) => [...prev, { ...options, id: next }].slice(-max))
        return next
      },
      dismiss(key) {
        set((prev) => prev.filter((item) => item.id !== key))
      },
    }),
    [max],
  )
  return (
    <ToastContext.Provider value={context}>
      {children}
      {items.length > 0 &&
        createPortal(
          <div className="lg-notices" data-position={position}>
            {items.slice(-max).map((item) => (
              <GlassToast {...item} key={item.id} material={material} onDismiss={() => context.dismiss(item.id)} />
            ))}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  )
}
export function GlassProgress({
  label,
  value,
  max = 100,
  material,
  className = '',
}: GlassProps & { label: string; value?: number; max?: number; className?: string }) {
  return (
    <GlassSurface material={material} className={'lg-progress ' + className}>
      <progress aria-label={label} value={value} max={max} />
    </GlassSurface>
  )
}
export function GlassSpinner({ label = '加载中', className = '' }: { label?: string; className?: string }) {
  return (
    <span role="status" className={'lg-spinner ' + className}>
      <span className="lg-sr">{label}</span>
    </span>
  )
}
