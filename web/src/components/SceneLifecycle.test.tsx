import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AppearanceProvider, useAppearance, type VisualStyle } from './Appearance'
import { VisualHero } from './VisualHero'
import { SCENE_TOGGLE_EVENT } from './scenes/sceneInteraction'

vi.mock('./scenes/cosmicTextures', async (load) => ({
  ...await load<typeof import('./scenes/cosmicTextures')>(),
  prepareCosmicTextures: vi.fn(async () => []),
}))
const draw = vi.hoisted(() => vi.fn())
vi.mock('./scenes/legends', () => ({ legendScenes: { kunpeng: draw, kuafu: draw, qixi: draw } }))
let time = 1000, id = 0
const frames = new Map<number, FrameRequestCallback>()
const image = vi.fn()
const mask = vi.fn()
const advance = (count: number, hz = 60) => act(() => {
  for (let i = 0; i < count; i++) {
    time += 1000 / hz
    const callbacks = [...frames.values()]
    frames.clear()
    callbacks.forEach((callback) => callback(time))
  }
})
function Switch() {
  const { setTheme, setStyle } = useAppearance()
  return <><button onClick={() => setTheme('light')}>明亮</button><button onClick={() => setStyle('qixi')}>鹊桥</button></>
}
function scene(style: VisualStyle) {
  return render(<AppearanceProvider initialPreference={{ theme: 'dark', style }}>
    <VisualHero /><Switch />
  </AppearanceProvider>)
}
beforeEach(() => {
  time = 1000
  frames.clear()
  vi.clearAllMocks()
  vi.spyOn(performance, 'now').mockImplementation(() => time)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.set(++id, callback); return id })
  vi.stubGlobal('cancelAnimationFrame', (key: number) => frames.delete(key))
  vi.stubGlobal('CanvasRenderingContext2D', class {})
  const ctx = { setTransform() {}, save() {}, restore() {}, clearRect() {}, fillRect: mask, drawImage: image }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 2560, height: 1440 } as DOMRect)
})
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it.each(['kunpeng', 'kuafu', 'qixi'] as const)('场景-008-18/27/92：%s 单循环响应每帧、隐藏停帧、明暗切换保留进度', async (style) => {
  const view = scene(style)
  await act(async () => {})
  const hero = view.container.querySelector<HTMLElement>('.visual-hero')!
  const canvas = hero.querySelector('canvas')!
  expect(canvas.width * canvas.height).toBeLessThanOrEqual(2_400_000)
  expect(frames.size).toBe(0)
  draw.mockClear()
  act(() => window.dispatchEvent(new CustomEvent(SCENE_TOGGLE_EVENT)))
  expect(frames.size).toBe(1)
  advance(90)
  expect(draw).toHaveBeenCalledTimes(90)
  const progress = Number(hero.dataset.sceneProgress)
  expect(progress).toBeGreaterThan(0.1)
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  act(() => document.dispatchEvent(new Event('visibilitychange')))
  expect(frames.size).toBe(0)
  time += 60_000
  visibility.mockReturnValue('visible')
  act(() => document.dispatchEvent(new Event('visibilitychange')))
  expect(frames.size).toBe(1)
  advance(1)
  expect(Number(hero.dataset.sceneProgress) - progress).toBeLessThan(0.006)
  await act(async () => view.getByText('明亮').click())
  expect(Number(hero.dataset.sceneProgress)).toBeCloseTo(progress, 1)
  advance(750)
  expect(hero.dataset.sceneProgress).toBe('1.000')
  expect(frames.size).toBe(0)
  act(() => window.dispatchEvent(new CustomEvent(SCENE_TOGGLE_EVENT)))
  advance(750)
  expect(hero.dataset.sceneProgress).toBe('0.000')
  expect(frames.size).toBe(0)
  view.unmount()
  expect(document.documentElement.style.getPropertyValue('--cosmic-light')).toBe('')
})
it('场景-008-92：换景只使用上一帧交接。交接后即使指针不动也不继续绘制', async () => {
  const view = scene('kuafu')
  await act(async () => {})
  const before = view.container.querySelector('canvas')
  await act(async () => view.getByText('鹊桥').click())
  expect(view.container.querySelectorAll('canvas')).toHaveLength(1)
  expect(frames.size).toBe(1)
  advance(10)
  expect(mask).toHaveBeenCalled()
  expect(image.mock.calls.some(([source]) => source === before)).toBe(true)
  advance(40)
  expect(frames.size).toBe(0)
})
it('场景-008-19/92：减少动态时直接显示完成构图，切换不补间', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduced-motion'), addEventListener() {}, removeEventListener() {} }))
  const view = scene('kunpeng')
  await act(async () => view.getByText('鹊桥').click())
  expect(view.container.querySelector<HTMLElement>('.visual-hero')?.dataset.sceneProgress).toBe('1.000')
  expect(frames.size).toBe(0)
  expect(image).not.toHaveBeenCalled()
})

it.each([60, 120, 144])('场景-008-92：%d Hz 下不积累舍入误差，动画按实际经过的时间前进', async (hz) => {
  const view = scene('kunpeng')
  await act(async () => {})
  draw.mockClear()
  act(() => window.dispatchEvent(new CustomEvent(SCENE_TOGGLE_EVENT)))
  advance(hz * 2, hz)
  expect(draw).toHaveBeenCalledTimes(120)
  const progress = Number(view.container.querySelector<HTMLElement>('.visual-hero')!.dataset.sceneProgress)
  expect(progress).toBeCloseTo(0.22, 2)
})
