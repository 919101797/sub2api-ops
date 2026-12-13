import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { Button, ButtonLink, GlassInput } from './ui'
import { OpsSelect } from './OpsSelect'
import { createRef } from 'react'
import { GlassLayer, GlassTabBar, type GlassHandle } from '@liquid-glass/react'
import { SelectionRail } from './SelectionRail'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('场景-008-68：页内切换条只给背景添加玻璃，标签和键盘焦点在独立层', () => {
  const { container } = render(<SelectionRail name="任务" value="账号" onChange={vi.fn()} items={[
    { value: '账号', label: '账号额度' }, { value: '同步', label: '同步任务' },
  ]} />)
  const glass = container.querySelector('.lg-glass')!
  expect(glass).toHaveAttribute('aria-hidden', 'true')
  expect(glass.childElementCount).toBe(0)
  const button = screen.getByRole('button', { name: '同步任务' })
  expect(button.closest('.lg-tab-bar')).toBe(glass.parentElement)
  button.focus()
  expect(button).toHaveFocus()
})

it('场景-008-69：高光跟随指针并复位，减少动态时不跟随', () => {
  const show = () => render(<SelectionRail name="页面" value="总览" onChange={vi.fn()} items={[{ value: '总览', label: '总览' }]} />)
  show()
  const glass = screen.getByRole('group')
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  const measure = vi.spyOn(glass, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 200, 44))
  fireEvent.pointerMove(glass, { clientX: 30, clientY: 32 })
  fireEvent.pointerMove(glass, { clientX: 55, clientY: 32 })
  expect(measure).not.toHaveBeenCalled()
  expect(frame).toHaveBeenCalledTimes(1)
  frame.mock.calls[0]![0](16)
  expect(glass.style.getPropertyValue('--light-x')).toBe('45px')
  const shift = () => Number.parseFloat(glass.style.getPropertyValue('--reflection-x'))
  expect(shift()).toBeGreaterThan(30)
  const verticalShift = () => Number.parseFloat(glass.style.getPropertyValue('--reflection-y'))
  expect(verticalShift()).toBe(0)
  fireEvent.pointerDown(glass, { clientX: 155, clientY: 16 })
  frame.mock.calls[1]![0](32)
  expect(shift()).toBeLessThan(-25)
  expect(verticalShift()).toBeGreaterThan(0)
  fireEvent.pointerMove(glass, { clientX: 155, clientY: 49 })
  frame.mock.calls[2]![0](48)
  expect(verticalShift()).toBeLessThan(0)
  fireEvent.pointerLeave(glass)
  expect(glass.style.getPropertyValue('--light-x')).toBe('')
  expect(glass.style.getPropertyValue('--reflection-x')).toBe('')
  expect(glass.style.getPropertyValue('--reflection-y')).toBe('')
  cleanup()
  const original = window.matchMedia
  vi.stubGlobal('matchMedia', (query: string) => ({ ...original(query), matches: query.includes('reduced-motion') }))
  show()
  const still = screen.getByRole('group')
  frame.mockClear()
  fireEvent.pointerMove(still, { clientX: 17, clientY: 14 })
  expect(frame).not.toHaveBeenCalled()
  expect(still.style.getPropertyValue('--light-x')).toBe('')
})

it('场景-008-81：按下偏离中心时仍按拖动距离预览整项，取消时清理待绘制帧', () => {
  render(<SelectionRail name="页面" value="总览" onChange={vi.fn()} items={[
    { value: '总览', label: '总览' }, { value: '账号', label: '账号' },
  ]} />)
  const bar = screen.getByRole('group')
  const first = screen.getByRole('button', { name: '总览' })
  const second = screen.getByRole('button', { name: '账号' })
  bar.style.padding = '4px'
  Object.defineProperty(bar, 'clientWidth', { value: 208 })
  Object.defineProperty(first, 'offsetWidth', { value: 100 })
  vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 208, 44))
  bar.hasPointerCapture = () => false
  bar.setPointerCapture = vi.fn()
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(42)
  const cancel = vi.spyOn(window, 'cancelAnimationFrame')
  const pointer = { isPrimary: true, pointerId: 3, button: 0, clientY: 22 }
  fireEvent.pointerDown(first, { ...pointer, clientX: 14 })
  fireEvent.pointerMove(bar, { ...pointer, clientX: 86 })
  for (const [paint] of frame.mock.calls.slice()) paint(performance.now())
  expect(second).toHaveAttribute('data-preview')
  expect(first).toHaveAttribute('aria-pressed', 'true')
  fireEvent.pointerMove(bar, { ...pointer, clientX: 15 })
  fireEvent.pointerCancel(bar, pointer)
  expect(cancel).toHaveBeenCalledWith(42)
  expect(second).not.toHaveAttribute('data-preview')
  expect(bar.style.getPropertyValue('--light-x')).toBe('')
})

it('场景-008-82：各级操作共用液态玻璃，保留按钮禁用状态和链接语义', () => {
  const click = vi.fn()
  render(<MemoryRouter>
    <Button type="submit">保存</Button>
    <Button variant="secondary">刷新</Button>
    <Button variant="quiet" busy onClick={click}>重试</Button>
    <Button variant="danger">删除</Button>
    <ButtonLink to="/settings">去设置</ButtonLink>
  </MemoryRouter>)
  for (const action of screen.getAllByRole('button')) {
    expect(action.querySelector('.lg-glass')).toHaveAttribute('aria-hidden', 'true')
    expect(action).not.toHaveAttribute('data-variant', 'filled')
  }
  expect(screen.getByRole('button', { name: '保存' })).toHaveAttribute('type', 'submit')
  expect(screen.getByRole('button', { name: '删除' })).toHaveAttribute('data-destructive')
  const busy = screen.getByRole('button', { name: '重试' })
  expect(busy).toBeDisabled()
  fireEvent.click(busy)
  expect(click).not.toHaveBeenCalled()
  const link = screen.getByRole('link', { name: '去设置' })
  expect(link).toHaveAttribute('href', '/settings')
  expect(link.querySelector('.lg-glass')).toHaveAttribute('aria-hidden', 'true')
})

it('场景-008-85：按钮和链接沿用导航跟手反光，移出后复位', () => {
  render(<MemoryRouter><Button>查询</Button><ButtonLink to="/settings">配置账号</ButtonLink></MemoryRouter>)
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  for (const control of [screen.getByRole('button'), screen.getByRole('link')]) {
    vi.spyOn(control, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 10, 100, 44))
    fireEvent.pointerMove(control, { clientX: 30, clientY: 32 })
    frame.mock.calls.at(-1)?.[0](16)
    expect(control).toHaveAttribute('data-lit')
    expect(control.style.getPropertyValue('--light-x')).toBe('20px')
    expect(control.style.getPropertyValue('--reflection-x')).not.toBe('')
    fireEvent.pointerLeave(control)
    expect(control.style.getPropertyValue('--light-x')).toBe('')
    expect(control).not.toHaveAttribute('data-lit')
  }
})

it('场景-008-85a：搜索与自定义类名前缀的下拉共享组件库焦点边光', () => {
  render(<>
    <GlassInput search aria-label="搜索" defaultValue="额度" />
    <OpsSelect aria-label="账号" options={[]} />
  </>)
  const input = screen.getByRole('textbox')
  const select = screen.getByRole('combobox')
  input.focus()
  expect(input).toHaveFocus()
  expect(input.closest('.glass-input')).toHaveClass('lg-input')
  expect(select.closest('.ops-select__control')).toHaveClass('lg-select-field')
  select.focus()
  expect(select).toHaveFocus()
  expect(input).not.toHaveFocus()
})

it('场景-008-87：拖出窄轨道时高光留在弧面上，取消后复位', () => {
  render(<SelectionRail name="时间" value="日" items={[{ value: '日', label: '当天' }]} onChange={vi.fn()} />)
  const rail = screen.getByRole('group')
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(50, 80, 130, 44))
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  fireEvent.pointerMove(rail, { clientX: 230, clientY: 62 })
  frame.mock.calls.at(-1)?.[0](16)
  expect(rail.style.getPropertyValue('--light-x')).toBe('130px')
  expect(rail.style.getPropertyValue('--light-y')).toBe('0px')
  fireEvent.pointerMove(rail, { clientX: 18, clientY: 135 })
  frame.mock.calls.at(-1)?.[0](32)
  expect(rail.style.getPropertyValue('--light-x')).toBe('0px')
  expect(rail.style.getPropertyValue('--light-y')).toBe('44px')
  fireEvent.pointerCancel(rail)
  expect(rail.style.getPropertyValue('--light-x')).toBe('')
  expect(rail.style.getPropertyValue('--reflection-x')).toBe('')
})

it('场景-008-88：菜单弹出层独立跟随指针，移出清除反光并保留选中项', () => {
  const option = { value: 'all', label: '全部类别' }
  render(<OpsSelect aria-label="类别" options={[option]} value={option} />)
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' })
  const menu = screen.getByRole('listbox').parentElement!
  vi.spyOn(menu, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 40, 165, 72))
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  fireEvent.pointerMove(screen.getByRole('option'), { clientX: 82, clientY: 52 })
  frame.mock.calls.at(-1)?.[0](16)
  expect(menu.style.getPropertyValue('--light-x')).toBe('62px')
  fireEvent.pointerLeave(menu)
  expect(menu.style.getPropertyValue('--light-x')).toBe('')
  expect(screen.getByRole('option', { selected: true })).toHaveTextContent('全部类别')
})

it('场景-008-87a：拖动时弧形边线独立于标签，取消后清理', () => {
  const ref = createRef<GlassHandle>()
  render(<GlassTabBar ref={ref} value="a" items={[{ label: '总览', value: 'a' }, { label: '账号', value: 'b' }]} />)
  const bar = screen.getByRole('navigation')
  const lens = bar.querySelector('.lg-tab-lens')!
  Object.defineProperties(bar, { clientWidth: { value: 188 }, clientHeight: { value: 62 } })
  Object.defineProperties(lens, { offsetWidth: { value: 90 }, offsetHeight: { value: 54 } })
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  ref.current!.preview(.5)
  frame.mock.calls.at(-1)?.[0](16)
  expect(bar.style.getPropertyValue('--lg-contour')).toContain('path(evenodd,')
  expect(screen.getAllByRole('button')).toHaveLength(2)
  fireEvent.blur(window)
  expect(bar.style.getPropertyValue('--lg-contour')).toBe('')
})

it('场景-008-93：正文横滑通过共享镜片预览，不产生副本或提前导航', () => {
  const ref = createRef<GlassHandle>()
  const change = vi.fn()
  render(<GlassTabBar ref={ref} value="home" onChange={change} items={[
    { label: '总览', value: 'home', href: '/' }, { label: '账号', value: 'accounts', href: '/accounts' },
  ]} />)
  ref.current!.preview(.8)
  const bar = screen.getByRole('navigation')
  expect(bar).toHaveAttribute('data-lifted')
  expect(bar.querySelectorAll('.lg-tab-lens')).toHaveLength(1)
  expect(screen.getByRole('link', { name: '账号' })).toHaveAttribute('data-preview')
  expect(screen.getByRole('link', { name: '总览' })).toHaveAttribute('aria-current', 'page')
  ref.current!.preview(null)
  expect(bar).not.toHaveAttribute('data-lifted')
  expect(bar.querySelector('[data-preview]')).toBeNull()
  expect(change).not.toHaveBeenCalled()
})

it('场景-008-88：只在面板的玻璃上沿响应指针，不把光照传入正文和嵌套按钮', () => {
  const { container } = render(<div className="workspace-sheet"><GlassLayer edge /><Button>查询</Button></div>)
  const panel = container.firstElementChild!
  const rim = panel.firstElementChild as HTMLElement
  vi.spyOn(rim, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 40, 640, 138))
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  const move = (clientY: number) => {
    fireEvent.pointerMove(panel, { clientX: 100, clientY })
    frame.mock.calls.at(-1)?.[0](16)
  }
  move(52)
  expect(rim.style.getPropertyValue('--light-x')).toBe('80px')
  expect(rim.style.getPropertyValue('--light-y')).toBe('12px')
  expect((panel as HTMLElement).style.getPropertyValue('--light-x')).toBe('')
  move(420)
  expect(rim.style.getPropertyValue('--light-x')).toBe('')
})

it('场景-008-88：禁用和忙碌按钮不触发跟手反射', () => {
  render(<><Button disabled>查询</Button><Button busy>保存</Button></>)
  const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(1)
  for (const button of screen.getAllByRole('button')) {
    fireEvent.pointerMove(button, { clientX: 48, clientY: 12 })
    expect(button).not.toHaveAttribute('data-lit')
  }
  expect(frame).not.toHaveBeenCalled()
})
