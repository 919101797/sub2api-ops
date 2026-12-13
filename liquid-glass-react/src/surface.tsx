import { observations } from './observe.js'
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentProps,
  type ReactNode,
} from 'react'
import { staticField } from './field.js'
import { clamp, material, resolveMaterial, type Material } from './optics.js'
import { paintLens, releaseLens, retainRenderer, type GlassScene } from './gpu.js'

export interface GlassProps {
  material?: Partial<Material>
}
type Config = { material: Material; theme: 'dark' | 'light' | 'auto'; scene?: GlassScene }
const Context = createContext<Config>({ material, theme: 'auto' })
export function GlassProvider({
  children,
  material,
  theme = 'auto',
  scene,
}: GlassProps & {
  children: ReactNode
  theme?: Config['theme']
  scene?: GlassScene
}) {
  const resolved = useMaterial(material)
  const options = useMemo(() => ({ material: resolved, theme, scene }), [resolved, theme, scene])
  return <Context.Provider value={options}>{children}</Context.Provider>
}
// 内联参数的数值未变时保持引用稳定，受控控件更新不会中断正在进行的手势。
function useMaterial(overrides?: Partial<Material>, base = material) {
  const { ior, thickness, curvature, dispersion, reflection, tension } = resolveMaterial({ ...base, ...overrides })
  return useMemo(
    () => ({ ior, thickness, curvature, dispersion, reflection, tension }),
    [ior, thickness, curvature, dispersion, reflection, tension],
  )
}
export function useGlass(overrides?: Partial<Material>) {
  const config = useContext(Context)
  const resolved = useMaterial(overrides, config.material)
  return useMemo(() => ({ ...config, material: resolved }), [resolved, config])
}
const hosts = new WeakSet<Element>()
// 在原生控件内作为首个子元素使用，图文、光照和命中区域相互独立。
export function GlassLayer({
  material,
  edge = false,
  rail = false,
}: GlassProps & { edge?: boolean; rail?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  const { theme, material: m, scene } = useGlass(material)
  useLayoutEffect(() => {
    const host = ref.current!.parentElement!
    host.dataset.lgTheme = theme
    return () => {
      delete host.dataset.lgTheme
    }
  }, [theme])
  useLayoutEffect(() => {
    const layer = ref.current!,
      host = layer.parentElement!
    hosts.add(host)
    const target = edge ? layer : host
    const release = retainRenderer()
    const { reduce, solid, watch } = observations()
    let visible = typeof IntersectionObserver === 'undefined',
      frame = 0,
      x = 0,
      y = 0,
      pressed = false
    let field: ReturnType<typeof staticField> | undefined
    let key = ''
    const clear = () => {
      if (!frame && !pressed && !target.hasAttribute('data-lit')) return
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      pressed = false
      target.removeAttribute('data-lit')
      for (const prop of ['--light-x', '--light-y', '--reflection-x', '--reflection-y'])
        target.style.removeProperty(prop)
      releaseLens(layer)
    }
    function paint() {
      frame = 0
      if (document.hidden || !visible) return
      const rect = target.getBoundingClientRect()
      if (edge && (y < rect.top || y > rect.bottom)) return clear()
      const u = clamp(x - rect.left, 0, rect.width),
        v = clamp(y - rect.top, 0, rect.height)
      target.style.setProperty('--light-x', u + 'px')
      target.style.setProperty('--light-y', v + 'px')
      target.style.setProperty('--reflection-x', (rect.width / 2 - u) * 0.82 + 'px')
      target.style.setProperty('--reflection-y', (rect.height / 2 - v) * 0.82 + 'px')
      target.setAttribute('data-lit', '')
      if (!rail && !edge && rect.width && rect.height && rect.width < 650 && rect.height < 150) {
        paintLens({
          lens: layer,
          rail: host,
          material: m,
          scene,
          x: rect.width / 2,
          y: rect.height / 2,
          width: rect.width,
          height: rect.height,
          radius: Math.min(rect.width / 2, rect.height / 2, parseFloat(getComputedStyle(host).borderRadius) || 22),
          lift: pressed ? 0.95 : 0.57,
          tilt: 0,
          lightX: u / rect.width,
          lightY: v / rect.height,
          curve: pressed ? 1.09 : 1,
        })
      }
    }
    function move(e: PointerEvent) {
      if (
        !visible ||
        reduce.matches ||
        document.hidden ||
        host.matches(':disabled,[aria-disabled=true]') ||
        host.closest('[inert]')
      )
        return
      // 嵌套的输入框或按钮独占本次反射，避免外层工具栏来回抢占共享画布。
      for (let el = e.target as Element | null; el && el !== host; el = el.parentElement) {
        if (hosts.has(el)) {
          if (frame || target.hasAttribute('data-lit')) clear()
          return
        }
      }
      if (e.type === 'pointerdown') pressed = true
      x = e.clientX
      y = e.clientY
      if (!frame) frame = requestAnimationFrame(paint)
    }
    function resize() {
      if (!visible || solid.matches || document.hidden || !window.CanvasRenderingContext2D) return
      const w = layer.offsetWidth,
        h = layer.offsetHeight
      if (!w || !h) return
      const radius = Math.min(w / 2, h / 2, parseFloat(getComputedStyle(host).borderTopLeftRadius) || h / 2)
      const next = [w, h, radius].join(':')
      if (key === next) return
      return () => {
        key = next
        field?.dispose()
        field = staticField(w, h, radius, edge ? { ...m, thickness: m.thickness * 0.38 } : m)
        layer.style.setProperty('--lg-field', field.url)
      }
    }
    function reset() {
      clear()
      if (solid.matches || !visible)
        return () => {
          field?.dispose()
          field = undefined
          key = ''
          layer.style.removeProperty('--lg-field')
        }
      return resize()
    }
    const unwatch = watch(host, [layer], {
      resize,
      view(inView) {
        visible = inView
        return visible ? resize() : reset()
      },
      blur: clear,
      reset,
    })
    host.addEventListener('pointermove', move, { passive: true })
    host.addEventListener('pointerdown', move, { passive: true })
    const ends = ['pointerup', 'pointercancel', 'pointerleave', 'lostpointercapture']
    for (const end of ends) host.addEventListener(end, clear)
    return () => {
      hosts.delete(host)
      clear()
      unwatch()
      host.removeEventListener('pointermove', move)
      host.removeEventListener('pointerdown', move)
      for (const end of ends) host.removeEventListener(end, clear)
      layer.style.removeProperty('--lg-field')
      field?.dispose()
      release()
    }
  }, [edge, rail, m, scene])
  return (
    <span
      ref={ref}
      data-lg-theme={theme}
      className={'lg-glass' + (edge ? ' lg-edge' : '') + (rail ? ' lg-tab-bar-glass' : '')}
      style={{ '--lg-reflection': m.reflection } as React.CSSProperties}
      aria-hidden="true"
    />
  )
}

export function GlassSurface({
  material,
  edge,
  className = '',
  children,
  ...rest
}: ComponentProps<'div'> & GlassProps & { edge?: boolean }) {
  return (
    <div {...rest} className={'lg-surface ' + className}>
      <GlassLayer edge={edge} material={material} />
      {children}
    </div>
  )
}
