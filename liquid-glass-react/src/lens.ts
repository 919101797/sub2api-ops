import { observations } from './observe.js'
import { useLayoutEffect, useRef } from 'react'
import { advance, clamp, railArc, railOutline, shape } from './optics.js'
import { paintLens, releaseLens, warmRenderer } from './gpu.js'
import { createField } from './field.js'
import { useGlass, type GlassProps } from './surface.js'

export interface GlassHandle {
  /** 连续位置，单位为选项序号。null 结束外部预览。 */
  preview(index: number | null): void
}

export type LensMotion = 'press' | 'track'

export function useLens(index: number, count: number, material?: GlassProps['material'], knob = false) {
  const rail = useRef<HTMLDivElement>(null)
  const { material: m, scene } = useGlass(material)
  const control = useRef({
    move: (_x: number, _y = 0.5, _motion: LensMotion = 'track') => {},
    rest: () => {},
    select: (_x: number) => {},
  })
  const current = useRef(index)
  const interrupt = useRef<(() => void) | null>(null)
  useLayoutEffect(() => {
    const bar = rail.current!
    const lens = bar.querySelector<HTMLElement>('.lg-tab-lens')!
    const plane = bar.querySelector<HTMLElement>('.lg-plane')!
    const { reduce, watch } = observations()
    let motion: LensMotion | undefined
    let visible = true,
      held = false,
      completingLift = false,
      frame = 0,
      time = 0
    let width = 0,
      height = 0,
      w = 0,
      h = 0,
      step = 0,
      start = 0
    const slider = bar.classList.contains('lg-slider')
    const strip = slider ? plane.querySelector<HTMLElement>('.lg-tab-bar-glass') : null
    let track = { x: 0, y: 0, width: 0, height: 0 }
    let goal = Math.max(0, current.current),
      pointerY = 0.5
    const pos = { x: goal, v: 0 },
      press = { x: 0, v: 0 }
    let amplitude = 0,
      previous = 0
    let field: ReturnType<typeof createField> | undefined
    let base: ReturnType<typeof createField> | undefined

    function stop() {
      if (frame) cancelAnimationFrame(frame)
      frame = time = 0
    }
    function drop() {
      releaseLens(lens)
      plane.style.removeProperty('filter')
      lens.style.removeProperty('--lg-bend')
      bar.style.removeProperty('--lg-contour')
      bar.removeAttribute('data-refracting')
    }
    function suspend() {
      interrupt.current?.()
      interrupt.current = null
      sync()
    }
    function position() {
      // 轨道与原生 range 同样在两端预留半个滑块。进度取本帧的弹簧位置。
      const x = slider ? clamp(pos.x) : pos.x
      if (slider) bar.style.setProperty('--lg-progress', x * 100 + '%')
      return start + x * step
    }
    function sync() {
      stop()
      drop()
      goal = pos.x = Math.max(0, current.current)
      motion = undefined
      held = completingLift = false
      pos.v = press.x = press.v = previous = amplitude = 0
      bar.removeAttribute('data-lifted')
      if (w) lens.style.transform = 'translate3d(' + (position() - w / 2) + 'px,-50%,0)'
      lens.style.setProperty('--lg-lift', '0')
    }
    function measure() {
      const widthNow = bar.clientWidth,
        heightNow = bar.clientHeight
      const wNow = lens.offsetWidth,
        hNow = lens.offsetHeight
      if (!widthNow || !heightNow || !wNow || !hNow) return
      if (widthNow === width && heightNow === height && wNow === w && hNow === h) return
      width = widthNow
      height = heightNow
      w = wNow
      h = hNow
      track = {
        x: width / 2,
        y: height / 2,
        width: strip?.offsetWidth ?? width,
        height: strip?.offsetHeight ?? height,
      }
      start = parseFloat(getComputedStyle(bar).getPropertyValue('--lg-pad')) + w / 2
      if (!Number.isFinite(start)) start = 4 + w / 2
      step = knob ? width - 2 * start : (width - 2 * (start - w / 2)) / Math.max(1, count)
      field?.dispose()
      base?.dispose()
      field = base = undefined
      if (!held) sync()
      else {
        drop()
        queue()
      }
    }
    function prepare() {
      if (reduce.matches || document.hidden || !visible) return
      if (!w || !h) measure()
      if (!w || !h || field || !window.CanvasRenderingContext2D) return
      const full = shape(w, h, 1, 0, 0, slider)
      const r = Math.min(full.width, full.height) / 2
      field = createField(full.width, full.height, r, m, true, true)
      base = createField(w, h, Math.min(w, h) / 2, m, true)
      warmRenderer()
    }
    function update(now: number) {
      frame = 0
      if (!visible || document.hidden || reduce.matches) {
        suspend()
        return
      }
      const dt = time ? clamp((now - time) / 1000, 0.001, 0.045) : 1 / 90
      time = now
      // 轻点从现有位置和速度起步。只有越过拖动阈值才用快速跟手弹簧。
      const gliding = motion === 'press' || (!knob && motion !== 'track')
      if (gliding) advance(pos, goal, dt, m.tension * (knob ? 0.88 : 0.7), 0.85)
      else advance(pos, goal, dt, held ? 106 : m.tension, held ? 0.98 : 0.82)
      advance(press, held || completingLift ? 1 : 0, dt, m.tension * 1.34, 0.75)
      // 跨多格时，在进入目标槽位后才收拢镜片。
      if (press.x >= 0.9 && (!gliding || Math.abs(goal - pos.x) < 0.42)) completingLift = false
      const velocity = pos.v * step,
        accel = (velocity - previous) / dt
      previous = velocity
      amplitude += (Math.tanh(accel / 30000) - amplitude) * (1 - Math.exp(-26 * dt))
      const lift = clamp(press.x, 0, 1.05)
      const geometry = shape(w, h, lift, velocity, amplitude * 30000, slider)
      const center = position()
      lens.style.transform =
        'translate3d(' +
        (center - w / 2) +
        'px,-50%,0) scale(' +
        geometry.width / w +
        ',' +
        geometry.height / h +
        ')'
      lens.style.setProperty('--lg-lift', String(lift))
      if (lift > 0.002 && w > 0 && h > 0) {
        prepare()
        if (!bar.hasAttribute('data-refracting')) bar.setAttribute('data-refracting', '')
        if (field && base) {
          const strength = lift * geometry.curve
          field.place(center, height / 2, geometry.width, geometry.height, strength, width, height)
          if (!plane.style.filter) plane.style.filter = field.url
          if (!lens.hasAttribute('data-lg-backdrop')) {
            base.place(0, 0, w, h, strength, width, height)
            lens.style.setProperty('--lg-bend', base.url)
          }
        }
        const arc = knob ? undefined : railArc(width, height, center, geometry.width, lift, m)
        if (arc) bar.style.setProperty('--lg-contour', railOutline(width, height, arc))
        paintLens({
          arc,
          rail: bar,
          lens,
          x: center,
          y: height / 2,
          ...geometry,
          lift: clamp(lift),
          track,
          radius: Math.min(geometry.height, geometry.width) / 2,
          lightX: clamp(0.5 + ((goal - pos.x) * step) / w),
          lightY: pointerY,
          material: m,
          scene,
        })
      } else drop()
      if (pos.x !== goal || press.x !== (held ? 1 : 0) || Math.abs(amplitude) > 0.001) queue()
      else {
        time = 0
        if (!held) motion = undefined
      }
    }
    function queue() {
      if (!visible || document.hidden || reduce.matches || !w) return
      if (!frame) frame = requestAnimationFrame(update)
    }
    function move(x: number, y = 0.5, nextMotion: LensMotion = 'track') {
      if (!held) {
        if (!visible || document.hidden) return
        measure()
        completingLift = false
        held = true
        if (!frame) time = 0
        if (!reduce.matches) bar.setAttribute('data-lifted', '')
      }
      motion = nextMotion
      if (motion === 'track') completingLift = false
      const next = clamp(x, 0, knob ? 1 : count - 1)
      if (press.x === 1 && pos.x === next && goal === next && pointerY === clamp(y)) return
      goal = next
      pointerY = clamp(y)
      queue()
    }
    function rest() {
      if (!held && goal === Math.max(0, current.current)) return
      held = false
      bar.removeAttribute('data-lifted')
      goal = Math.max(0, current.current)
      if (reduce.matches || document.hidden || !visible) sync()
      else queue()
    }
    control.current = {
      move,
      rest,
      select: (x) => {
        // 轻点可能在首帧前已松开。选中立即生效，沿当前弹簧继续浮起再落下。
        const tapped = motion === 'press' && (slider || !held)
        const selectedTab = !knob && !held && (motion !== 'track' || press.x < 0.9)
        completingLift = current.current >= 0 && x >= 0 && (tapped || selectedTab)
        current.current = x
        if (!held || reduce.matches) rest()
      },
    }
    measure()
    const unwatch = watch(bar, [bar, lens], {
      resize: measure,
      view(inView) {
        visible = inView
        if (visible) measure()
        else {
          suspend()
          field?.dispose()
          base?.dispose()
          field = base = undefined
        }
      },
      blur: suspend,
      reset: suspend,
    })
    bar.addEventListener('pointerenter', prepare, { passive: true })
    return () => {
      stop()
      drop()
      field?.dispose()
      base?.dispose()
      unwatch()
      bar.removeEventListener('pointerenter', prepare)
    }
  }, [m, scene, count, knob])
  useLayoutEffect(() => {
    if (index !== current.current) control.current.select(index)
  }, [index])
  return { rail, control, interrupt }
}
