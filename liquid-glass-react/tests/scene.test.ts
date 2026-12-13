import { afterEach, expect, it, vi } from 'vitest'
import { createGlassScene } from '../src/gpu.js'
import { paintScene } from '../lab/scene.js'
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('静态流彩的初次布局不重复绘制，动态背景离屏暂停，卸载时解除取样', () => {
  const canvas = document.createElement('canvas')
  Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 360 } })
  const stroke = vi.fn()
  const context = new Proxy(
    { stroke, createLinearGradient: () => ({ addColorStop: vi.fn() }) },
    { get: (target, key) => Reflect.get(target, key) ?? vi.fn() },
  )
  vi.spyOn(canvas, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
  let resize: () => void
  let view: (visible: boolean) => void
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        resize = cb
      }
      observe() {}
      disconnect() {}
    },
  )
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: IntersectionObserverCallback) {
        view = (visible) =>
          cb([{ isIntersecting: visible } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
      }
      observe() {}
      disconnect() {}
    },
  )
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(10)
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})
  const scene = createGlassScene('backdrop')
  const dispose = paintScene(canvas, scene, '流彩', false)
  resize!()
  view!(true)
  expect(scene.revision).toBe(1)
  expect(stroke.mock.calls.length).toBeLessThanOrEqual(7)
  expect(raf).not.toHaveBeenCalled()
  dispose()
  vi.spyOn(performance, 'now').mockReturnValue(1000)
  const stop = paintScene(canvas, scene, '流彩', true)
  view!(true)
  expect(raf).toHaveBeenCalledTimes(1)
  // 120 Hz 输入时，慢速背景最多每秒提交 60 次。独立的镜片循环不受此处影响。
  const start = 1000
  const initial = scene.revision
  for (let i = 1; i <= 120; i++) raf.mock.calls.at(-1)![0](start + (i * 1000) / 120)
  expect(scene.revision - initial).toBeLessThanOrEqual(61)
  expect(scene.revision - initial).toBeGreaterThanOrEqual(59)
  view!(false)
  expect(cancel).toHaveBeenCalledWith(10)
  view!(true)
  expect(raf).toHaveBeenCalledTimes(122)
  stop()
  expect(scene.canvas).toBeNull()
  expect(cancel).toHaveBeenCalledTimes(2)
})
