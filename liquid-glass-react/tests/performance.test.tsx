import { cleanup, render } from '@testing-library/react'
import { expect, it, vi, afterEach } from 'vitest'
import { GlassButton, glassStats } from '../src/index.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('100 个按钮共享观察器、静态滤镜与页面事件，离屏和卸载释放资源', () => {
  const callbacks: IntersectionObserverCallback[] = []
  const layout = vi.fn()
  const disconnect = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor() {
        layout()
      }
      observe() {}
      unobserve() {}
      disconnect = disconnect
    },
  )
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(cb: IntersectionObserverCallback) {
        callbacks.push(cb)
      }
      observe() {}
      unobserve() {}
      disconnect = disconnect
    },
  )
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal('CanvasRenderingContext2D', class {})
  const widths = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(92)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(40)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
  const listeners = vi.spyOn(document, 'addEventListener')
  const remove = vi.spyOn(document, 'removeEventListener')
  const view = render(
    <>
      {Array.from({ length: 100 }, (_, i) => (
        <GlassButton key={i}>{i}</GlassButton>
      ))}
    </>,
  )
  const changes = listeners.mock.calls.filter(([type]) => type === 'visibilitychange')
  expect([layout.mock.calls.length, callbacks.length, changes.length]).toEqual([1, 1, 1])
  const targets = Array.from(view.container.querySelectorAll('button'))
  function viewChange(isIntersecting: boolean) {
    callbacks[0]!(
      targets.map((target) => ({ isIntersecting, target }) as unknown as IntersectionObserverEntry),
      {} as IntersectionObserver,
    )
  }
  viewChange(true)
  // 可见性批次先完成测量，再写 SVG，避免每个按钮都强制触发一次布局。
  expect(widths.mock.invocationCallOrder.at(-1)).toBeLessThan(encode.mock.invocationCallOrder[0]!)
  expect(document.querySelectorAll('filter')).toHaveLength(1)
  viewChange(false)
  expect(document.querySelectorAll('filter')).toHaveLength(0)
  viewChange(true)
  view.unmount()
  expect(document.querySelectorAll('filter')).toHaveLength(0)
  expect(disconnect).toHaveBeenCalledTimes(2)
  expect(remove).toHaveBeenCalledWith('visibilitychange', changes[0]![1])
  expect(glassStats.contexts).toBe(0)
})
