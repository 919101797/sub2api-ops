import { SCENE_TOGGLE_EVENT } from './scenes/sceneInteraction'
import { isLegend, type LegendStyle } from './scenes/legendStory'
import { isCosmicStyle } from './scenes/cosmicMotion'
import { Button } from './ui'
import { GlassProvider, GlassPopover, createGlassScene, type GlassScene } from '@liquid-glass/react'
import { SelectionRail } from './SelectionRail'
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { Check, X } from 'lucide-react'
export type ThemeMode = 'system' | 'light' | 'dark'
export type VisualStyle =
  | 'orbital'
  | 'quantum'
  | 'aurora'
  | LegendStyle
  | 'moon'
  | 'galaxy'
  | 'nebula'
type Background = VisualStyle | 'plain'
const Canvas = lazy(() => import('./VisualHero').then((module) => ({ default: module.VisualHero })))
const CosmicPreview = lazy(() => import('./CosmicPreview').then((module) => ({ default: module.CosmicPreview })))
export const skinOptions = [
  { value: 'orbital', label: '日蚀' },
  { value: 'quantum', label: '流光' },
  { value: 'aurora', label: '极光' },
  { value: 'moon', label: '奔月' },
  { value: 'galaxy', label: '星河爆炸' },
  { value: 'nebula', label: '星云潮生' },
  { value: 'kunpeng', label: '鲲鹏化翼' },
  { value: 'kuafu', label: '夸父逐日' },
  { value: 'qixi', label: '鹊桥相会' },
] satisfies Array<{ value: VisualStyle; label: string }>
interface AppearancePreference {
  theme: ThemeMode
  style: Background
}
interface AppearanceContextValue extends AppearancePreference {
  glassScene: GlassScene
  resolvedTheme: 'light' | 'dark'
  setTheme: (theme: ThemeMode) => void
  setStyle: (style: Background) => void
}
const STORAGE_KEY = 'sub2api-ops-appearance-v1'
const AppearanceContext = createContext<AppearanceContextValue | null>(null)
const themeOptions = [
  { value: 'light', label: '明亮' },
  { value: 'dark', label: '深色' },
  { value: 'system', label: '跟随系统' },
] satisfies Array<{ value: ThemeMode; label: string }>
function resolveTheme(theme: ThemeMode): 'light' | 'dark' {
  return theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : theme
}
function applyTheme(theme: ThemeMode, style: Background) {
  const resolved = resolveTheme(theme)
  document.documentElement.dataset.theme = resolved
  document.documentElement.dataset.style = style
  document.documentElement.style.colorScheme = resolved
  return resolved
}
export function initializeAppearance(): AppearancePreference {
  let theme: ThemeMode = 'light'
  let style: Background = 'plain'
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as AppearancePreference | null
    if (saved && themeOptions.some((option) => option.value === saved.theme)) theme = saved.theme
    if (saved && skinOptions.some((option) => option.value === saved.style)) style = saved.style
  } catch {
    /* Browser storage can be unavailable. */
  }
  applyTheme(theme, style)
  return { theme, style }
}
export function AppearanceProvider({
  initialPreference,
  children,
}: {
  initialPreference: AppearancePreference
  children: ReactNode
}) {
  const [glassScene] = useState(() => createGlassScene('environment'))
  const [theme, setTheme] = useState(initialPreference.theme)
  const [style, updateStyle] = useState(initialPreference.style)
  const setStyle = useCallback(
    (next: Background) => {
      if (next === style && next !== 'plain') window.dispatchEvent(new CustomEvent(SCENE_TOGGLE_EVENT))
      else updateStyle(next)
    },
    [style],
  )
  const [resolvedTheme, setResolvedTheme] = useState(() => resolveTheme(theme))
  useLayoutEffect(() => {
    setResolvedTheme(applyTheme(theme, style))
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme, style }))
    } catch {
      /* Keep the session preference. */
    }
  }, [theme, style])
  useEffect(() => {
    if (theme !== 'system') return
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const update = () => setResolvedTheme(applyTheme(theme, style))
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [theme, style])
  return (
    <AppearanceContext.Provider value={{ glassScene, theme, style, resolvedTheme, setTheme, setStyle }}>
      <GlassProvider theme={resolvedTheme} scene={glassScene}>{children}</GlassProvider>
    </AppearanceContext.Provider>
  )
}
export function useAppearance() {
  const context = useContext(AppearanceContext)
  if (!context) throw new Error('useAppearance 必须在 AppearanceProvider 内使用')
  return context
}
export function SceneBackdrop() {
  const { style } = useAppearance()
  return style === 'plain' ? null : (
    <Suspense fallback={null}>
      <Canvas />
    </Suspense>
  )
}

export function AppearanceControl() {
  const { theme, style, setTheme, setStyle } = useAppearance()
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<CSSProperties>({ visibility: 'hidden' })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const close = useCallback(() => {
    setOpen(false)
    triggerRef.current?.focus()
  }, [])
  const clearScene = () => {
    popoverRef.current?.querySelector<HTMLButtonElement>('.appearance-skin-options [aria-pressed="true"]')?.focus()
    setStyle('plain')
  }
  const place = useCallback(() => {
    const trigger = triggerRef.current?.getBoundingClientRect()
    const popover = popoverRef.current?.getBoundingClientRect()
    if (!trigger || !popover) return
    const width = document.documentElement.clientWidth
    const height = document.documentElement.clientHeight
    const maxHeight = Math.max(0, height - 24)
    const left = trigger.right - popover.width
    const top = trigger.bottom + 10
    setPosition({
      left: Math.max(12, Math.min(left, width - popover.width - 12)),
      top: Math.max(12, Math.min(top, height - Math.min(popover.height, maxHeight) - 12)),
      maxHeight,
    })
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    place()
    popoverRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
  }, [open, place])
  useEffect(() => {
    if (!open) return
    const outside = (event: MouseEvent) => {
      if (!popoverRef.current?.contains(event.target as Node) && !triggerRef.current?.contains(event.target as Node))
        setOpen(false)
    }
    const keyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('mousedown', outside)
    window.addEventListener('keydown', keyboard)
    return () => {
      document.removeEventListener('mousedown', outside)
      window.removeEventListener('keydown', keyboard)
    }
  }, [open, close])
  return (
    <div className="appearance-control">
      <button
        ref={triggerRef}
        type="button"
        className="appearance-trigger"
        title="外观设置"
        aria-label="外观设置"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        外观
      </button>
      {open &&
        createPortal(
          <GlassPopover
            ref={popoverRef}
            onDismiss={close}
            className="appearance-popover"
            aria-label="外观设置"
            style={position}
          >
            <header>
              <strong>外观设置</strong>
              {style !== 'plain' && (
                <Button variant="quiet" onClick={clearScene}>关闭场景</Button>
              )}
              <Button variant="quiet" className="appearance-close" aria-label="关闭外观设置" onClick={close}>
                <X size={16} />
              </Button>
            </header>
            <SelectionRail
              name="明暗模式"
              items={themeOptions}
              value={theme}
              onChange={setTheme}
            />
            <SceneSwitcher />
          </GlassPopover>,
          document.body,
        )}
    </div>
  )
}

export function SceneSwitcher() {
  const { style, setStyle } = useAppearance()
  return (
    <div className="appearance-skin-options" aria-label="主题皮肤">
      {skinOptions.map(({ value, label }) => (
        <button
          type="button"
          key={value}
          aria-label={`选择${label}皮肤`}
          aria-pressed={style === value}
          onClick={() => setStyle(value)}
        >
          <span className={`skin-preview skin-preview--${value}`} aria-hidden="true">
            {isCosmicStyle(value) || isLegend(value) ? (
              <Suspense fallback={null}>
                <CosmicPreview style={value} />
              </Suspense>
            ) : (
              <>
                <i />
                <i />
                <i />
              </>
            )}
          </span>
          <span className="skin-choice-label">
            <strong>{label}</strong>
            {style === value && <Check size={13} />}
          </span>
        </button>
      ))}
    </div>
  )
}
