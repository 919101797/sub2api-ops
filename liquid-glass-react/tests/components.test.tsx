import { createRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import '../style.css'
import {
  type GlassHandle,
  GlassProvider,
  GlassSegmentedControl,
  GlassTabBar,
  GlassButton,
  GlassSwitch,
  GlassSlider,
  GlassDialog,
  GlassSelect,
  GlassInput,
  GlassToolbar,
  GlassPopover,
} from '../src/index.js'

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('LG-03c 单指拖动归轨道，双指缩放归浏览器', () => {
  const items = ['一', '二'].map((label) => ({ value: label, label }))
  const { container } = render(
    <>
      <GlassTabBar items={items} value="一" onChange={vi.fn()} />
      <GlassSegmentedControl items={items} value="一" onChange={vi.fn()} />
      <GlassSwitch checked onCheckedChange={vi.fn()} />
      <GlassSlider value={50} onValueChange={vi.fn()} />
    </>,
  )
  const targets = container.querySelectorAll('.lg-tab-bar, .lg-knob, button, input')
  expect(targets).toHaveLength(10)
  for (const target of targets) {
    expect(getComputedStyle(target).getPropertyValue('touch-action')).toBe('pinch-zoom')
  }
})
it.each([
  { name: '主导航', Rail: GlassTabBar },
  { name: '文字 Tab', Rail: GlassSegmentedControl },
])('LG-03a $name 在首帧前完成切换仍折射并落稳，取消手势无额外动画', ({ Rail }) => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  const items = ['一', '二'].map((label) => ({ value: label, label }))
  const change = vi.fn()
  const renderRail = (value: string) => <Rail items={items} value={value} onChange={change} />
  const app = render(renderRail('一'))
  const bar = app.container.querySelector<HTMLElement>('.lg-tab-bar')!
  const lens = bar.querySelector<HTMLElement>('.lg-tab-lens')!
  const target = screen.getByRole('button', { name: '二' })
  Object.defineProperties(bar, { clientWidth: { value: 188 }, clientHeight: { value: 44 } })
  Object.defineProperties(lens, { offsetWidth: { value: 90 }, offsetHeight: { value: 38 } })
  vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 188, 44))
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 139, clientY: 22 }
  fireEvent.pointerDown(target, pointer)
  expect(bar.hasAttribute('data-lifted')).toBe(true)
  fireEvent.pointerCancel(target, pointer)
  vi.advanceTimersByTime(100)
  expect(bar.hasAttribute('data-refracting')).toBe(false)
  expect(change).not.toHaveBeenCalled()
  fireEvent.pointerDown(target, pointer)
  fireEvent.pointerUp(target, pointer)
  fireEvent.click(target)
  expect(change).toHaveBeenCalledExactlyOnceWith('二')
  app.rerender(renderRail('二'))
  expect(target.getAttribute('aria-pressed')).toBe('true')
  vi.advanceTimersByTime(96)
  expect(bar.hasAttribute('data-refracting')).toBe(true)
  expect(Number(lens.style.getPropertyValue('--lg-lift'))).toBeGreaterThan(0.75)
  expect(bar.style.getPropertyValue('--lg-contour')).toMatch(/^path\(evenodd,/u)
  vi.advanceTimersByTime(900)
  expect(bar.hasAttribute('data-refracting')).toBe(false)
  expect(lens.style.getPropertyValue('--lg-lift')).toBe('0')
  expect(bar.style.getPropertyValue('--lg-contour')).toBe('')
  expect(vi.getTimerCount()).toBe(0)
})
it.each([
  { name: '主导航', Rail: GlassTabBar },
  { name: '文字 Tab', Rail: GlassSegmentedControl },
])('LG-03d $name 轻点跨槽时先浮起再靠近，连续选择沿途折返，拖动仍跟手', ({ Rail }) => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  const items = ['一', '二', '三', '四'].map((label) => ({ value: label, label }))
  const change = vi.fn()
  const view = (value: string) => <Rail items={items} value={value} onChange={change} />
  const app = render(view('一'))
  const bar = app.container.querySelector<HTMLElement>('.lg-tab-bar')!
  const lens = bar.querySelector<HTMLElement>('.lg-tab-lens')!
  const first = screen.getByRole('button', { name: '一' })
  const last = screen.getByRole('button', { name: '四' })
  Object.defineProperties(bar, { clientWidth: { value: 408 }, clientHeight: { value: 44 } })
  Object.defineProperties(lens, { offsetWidth: { value: 100 }, offsetHeight: { value: 38 } })
  vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 408, 44))
  const pointer = { pointerId: 1, isPrimary: true, button: 0, clientX: 354, clientY: 22 }
  const x = () => parseFloat(lens.style.transform.split('(')[1]!) - 4
  const lift = () => Number(lens.style.getPropertyValue('--lg-lift'))
  fireEvent.pointerDown(last, pointer)
  vi.advanceTimersByTime(16)
  expect(x()).toBeGreaterThan(0)
  expect(x()).toBeLessThan(16)
  fireEvent.pointerMove(last, { ...pointer, clientX: 352 })
  vi.advanceTimersByTime(48)
  expect(x()).toBeGreaterThan(25)
  expect(x()).toBeLessThan(135)
  expect(change).not.toHaveBeenCalled()
  const beforeRelease = x()
  fireEvent.pointerUp(last, pointer)
  fireEvent.click(last)
  app.rerender(view('四'))
  expect(change).toHaveBeenCalledExactlyOnceWith('四')
  expect(x()).toBe(beforeRelease)
  vi.advanceTimersByTime(64)
  expect(x()).toBeGreaterThan(beforeRelease)
  expect(x()).toBeLessThan(255)
  expect(lift()).toBeGreaterThan(0.78)
  const turning = x()
  const back = { ...pointer, clientX: 54 }
  fireEvent.pointerDown(first, back)
  vi.advanceTimersByTime(16)
  expect(Math.abs(x() - turning)).toBeLessThan(34)
  fireEvent.pointerUp(first, back)
  fireEvent.click(first)
  app.rerender(view('一'))
  vi.advanceTimersByTime(800)
  expect(x()).toBeCloseTo(0)
  expect(lift()).toBe(0)
  expect(vi.getTimerCount()).toBe(0)
  fireEvent.pointerDown(first, back)
  fireEvent.pointerMove(first, pointer)
  vi.advanceTimersByTime(64)
  expect(x()).toBeGreaterThan(280)
  fireEvent.pointerCancel(first, pointer)
  vi.advanceTimersByTime(800)
  expect(change).toHaveBeenCalledTimes(2)
  expect(x()).toBeCloseTo(0)
  expect(vi.getTimerCount()).toBe(0)
})
it('滑动预览、反向和取消均不提交，松手只选择一次', () => {
  const choose = vi.fn()
  render(
    <GlassProvider theme="dark">
      <GlassTabBar
        aria-label="导航"
        value="A"
        items={['A', 'B', 'C'].map((value) => ({ value, label: value }))}
        onChange={choose}
      />
    </GlassProvider>,
  )
  const bar = screen.getByRole('navigation')
  const first = screen.getByRole('button', { name: 'A' })
  vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 308, 62))
  const touch = { pointerId: 4, button: 0, isPrimary: true, clientY: 30 }
  for (const cancel of [true, false]) {
    fireEvent.pointerDown(first, { ...touch, clientX: 54 })
    fireEvent.pointerMove(bar, { ...touch, clientX: 254 })
    expect(screen.getByRole('button', { name: 'C' }).hasAttribute('data-preview')).toBe(true)
    fireEvent.pointerMove(bar, { ...touch, clientX: 144 })
    expect(choose).not.toHaveBeenCalled()
    if (cancel) fireEvent.pointerCancel(bar, touch)
    else fireEvent.pointerUp(bar, { ...touch, clientX: 144 })
  }
  expect(choose).toHaveBeenCalledExactlyOnceWith('B')
  expect(bar.querySelector('[data-preview]')).toBeNull()
})
it.each([false, true])('LG-04a 进度与镜片共用有效行程，减少动态 %s', (reduce) => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  vi.stubGlobal('matchMedia', () => ({ matches: reduce, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const slider = (value: number) => <GlassSlider min={10} max={60} value={value} onValueChange={vi.fn()} />
  const app = render(slider(10))
  const input = screen.getByRole('slider')
  const bar = app.container.querySelector<HTMLElement>('.lg-slider')!
  const lens = bar.querySelector<HTMLElement>('.lg-tab-lens')!
  bar.style.setProperty('--lg-pad', '0px')
  Object.defineProperties(bar, { clientWidth: { value: 346 }, clientHeight: { value: 44 } })
  Object.defineProperties(lens, { offsetWidth: { value: 46 }, offsetHeight: { value: 34 } })
  const progress = () => parseFloat(bar.style.getPropertyValue('--lg-progress'))
  const center = () => parseFloat(lens.style.transform.split('(')[1]!) + 23
  fireEvent.pointerDown(input, { button: 0, pointerId: 1 })
  expect(center()).toBe(23)
  fireEvent.change(input, { target: { value: 20 } })
  app.rerender(slider(20))
  vi.advanceTimersByTime(16)
  expect(center()).toBeCloseTo(23 + 3 * progress())
  if (reduce) expect(center()).toBe(83)
  else expect(center()).toBeLessThan(83)
  vi.advanceTimersByTime(450)
  expect(center()).toBeCloseTo(83)
  fireEvent.pointerUp(input, { pointerId: 1 })
  for (const value of [60, 10]) {
    app.rerender(slider(value))
    vi.advanceTimersByTime(1000)
    expect(progress()).toBe(value === 60 ? 100 : 0)
    expect(center()).toBe(value === 60 ? 323 : 23)
  }
  expect(vi.getTimerCount()).toBe(0)
})
it.each(['开关', '滑块'])('LG-04b 轻点%s有完整的浮起和收拢，数值先于动画生效', (name) => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  const slider = name === '滑块'
  const change = vi.fn()
  const view = (on: boolean) => slider
    ? <GlassSlider value={on ? 100 : 0} onValueChange={change} />
    : <GlassSwitch checked={on} onCheckedChange={change} />
  const app = render(view(false))
  const bar = app.container.querySelector<HTMLElement>('.lg-knob')!
  const lens = bar.querySelector<HTMLElement>('.lg-tab-lens')!
  const input = screen.getByRole(slider ? 'slider' : 'switch')
  const pad = slider ? 0 : 3
  const travel = slider ? 300 : 24
  bar.style.setProperty('--lg-pad', pad + 'px')
  Object.defineProperties(bar, { clientWidth: { value: slider ? 346 : 56 }, clientHeight: { value: 44 } })
  Object.defineProperties(lens, { offsetWidth: { value: slider ? 46 : 26 }, offsetHeight: { value: 26 } })
  const progress = () => (parseFloat(lens.style.transform.split('(')[1]!) - pad) / travel
  const pointer = { pointerId: 3, isPrimary: true, button: 0, clientX: travel }
  fireEvent.pointerDown(input, pointer)
  if (slider) {
    fireEvent.change(input, { target: { value: 100 } })
    app.rerender(view(true))
    vi.advanceTimersByTime(32)
    expect(progress()).toBeLessThan(0.25)
  }
  fireEvent.pointerUp(input, pointer)
  if (!slider) {
    fireEvent.click(input)
    app.rerender(view(true))
  }
  expect(change).toHaveBeenCalledExactlyOnceWith(slider ? 100 : true)
  vi.advanceTimersByTime(64)
  expect(progress()).toBeGreaterThan(0)
  expect(progress()).toBeLessThan(0.85)
  expect(Number(lens.style.getPropertyValue('--lg-lift'))).toBeGreaterThan(0.5)
  vi.advanceTimersByTime(800)
  expect(progress()).toBeCloseTo(1)
  expect(lens.style.getPropertyValue('--lg-lift')).toBe('0')
  expect(vi.getTimerCount()).toBe(0)
})
it('开关可取消拖动，滑块保留原生步长，忙碌按钮不能触发', () => {
  const change = vi.fn(),
    slide = vi.fn(),
    click = vi.fn()
  render(
    <GlassToolbar aria-label="设置">
      <GlassSwitch aria-label="切换" checked={false} onCheckedChange={change} />
      <GlassSlider aria-label="亮度" value={20} step={5} onValueChange={slide} />
      <GlassButton disabled onClick={click}>
        保存
      </GlassButton>
    </GlassToolbar>,
  )
  const toggle = screen.getByRole('switch')
  const touch = { isPrimary: true, pointerId: 1, clientX: 12, button: 0 }
  fireEvent.pointerDown(toggle, touch)
  fireEvent.pointerMove(toggle, { ...touch, clientX: 43 })
  fireEvent.pointerCancel(toggle, touch)
  expect(change).not.toHaveBeenCalled()
  fireEvent.click(toggle)
  expect(change).toHaveBeenCalledExactlyOnceWith(true)
  fireEvent.change(screen.getByRole('slider'), { target: { value: 45 } })
  expect(slide).toHaveBeenCalledWith(45)
  fireEvent.click(screen.getByText('保存'))
  expect(click).not.toHaveBeenCalled()
})
it('弹层在正文之外，键盘焦点返回，选择框和输入框保持名称', () => {
  const close = vi.fn()
  const { unmount } = render(
    <GlassDialog title="调整" onClose={close}>
      <GlassInput data-autofocus aria-label="查找" />
      <GlassSelect aria-label="字体" options={[{ label: '字体', value: 'one' }]} />
    </GlassDialog>,
  )
  expect(screen.getByRole('textbox', { name: '查找' })).toBe(document.activeElement)
  expect(screen.getByRole('combobox', { name: '字体' })).toBeTruthy()
  unmount()
  expect(document.body.style.overflow).toBe('')
  render(
    <GlassPopover aria-label="详情" onDismiss={close}>
      <GlassButton>完成</GlassButton>
    </GlassPopover>,
  )
  fireEvent.keyDown(screen.getByRole('button'), { key: 'Escape' })
  expect(close).toHaveBeenCalledOnce()
})

it('键盘切换保持关联和焦点，减少动态时不启动镜片或 GPU', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  const change = vi.fn()
  const frames = vi.spyOn(window, 'requestAnimationFrame')
  render(
    <GlassProvider theme="dark">
      <GlassSegmentedControl
        aria-label="视图"
        panelPrefix="view"
        items={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ]}
        value="a"
        onChange={change}
      />
    </GlassProvider>,
  )
  const a = screen.getByRole('tab', { name: 'A' }),
    b = screen.getByRole('tab', { name: 'B' })
  const group = screen.getByRole('tablist')
  expect(b.getAttribute('aria-controls')).toBe('view-panel-b')
  expect(group.dataset.lgTheme).toBe('dark')
  a.focus()
  fireEvent.keyDown(a, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(b)
  expect(change).toHaveBeenCalledExactlyOnceWith('b')
  vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 208, 44))
  fireEvent.pointerDown(b, { isPrimary: true, pointerId: 5, clientX: 150, clientY: 20, button: 0 })
  expect(group.hasAttribute('data-lifted')).toBe(false)
  expect(frames).not.toHaveBeenCalled()
  frames.mockRestore()
})

it('内联材质不打断预览，关闭浮窗后焦点返回触发器', () => {
  const trigger = document.createElement('button')
  document.body.appendChild(trigger)
  trigger.focus()
  const popup = render(
    <GlassPopover aria-label="详情">
      <GlassButton data-autofocus>完成</GlassButton>
    </GlassPopover>,
  )
  expect(document.activeElement).toBe(screen.getByRole('button', { name: '完成' }))
  popup.unmount()
  expect(document.activeElement).toBe(trigger)
  trigger.remove()
  const view = () => (
    <GlassTabBar
      material={{ ior: 1.3 }}
      items={[
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ]}
      value="a"
    />
  )
  const app = render(view())
  const group = screen.getByRole('navigation')
  vi.spyOn(group, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 208, 44))
  fireEvent.pointerDown(screen.getByRole('button', { name: 'A' }), {
    isPrimary: true,
    pointerId: 2,
    clientX: 10,
    clientY: 20,
    button: 0,
  })
  expect(group.hasAttribute('data-lifted')).toBe(true)
  app.rerender(view())
  expect(group.hasAttribute('data-lifted')).toBe(true)
  fireEvent.blur(window)
  expect(group.hasAttribute('data-lifted')).toBe(false)
  expect(group.querySelector('[data-preview]')).toBeNull()
})

it('连续回放经过离屏和重新进入时采用最新的可见状态', () => {
  const listeners: ((events: { isIntersecting: boolean }[]) => void)[] = []
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (events: { isIntersecting: boolean }[]) => void) {
        listeners.push((entries) =>
          callback(entries.map((entry) => ({ ...entry, target: screen.getByRole('navigation') }))),
        )
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  const ref = createRef<GlassHandle>()
  render(
    <GlassTabBar
      ref={ref}
      value="a"
      items={[
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ]}
    />,
  )
  const rail = screen.getByRole('navigation')
  ref.current!.preview(0.5)
  expect(rail.hasAttribute('data-lifted')).toBe(true)
  ref.current!.preview(null)
  for (const notify of listeners) notify([{ isIntersecting: false }, { isIntersecting: true }])
  ref.current!.preview(0.7)
  expect(rail.hasAttribute('data-lifted')).toBe(true)
  for (const notify of listeners) notify([{ isIntersecting: true }, { isIntersecting: false }])
  expect(rail.hasAttribute('data-lifted')).toBe(false)
  ref.current!.preview(0.6)
  expect(rail.hasAttribute('data-lifted')).toBe(false)
  ref.current!.preview(null)
  for (const notify of listeners) notify([{ isIntersecting: true }])
  ref.current!.preview(0.4)
  expect(rail.hasAttribute('data-lifted')).toBe(true)
  ref.current!.preview(null)
})
