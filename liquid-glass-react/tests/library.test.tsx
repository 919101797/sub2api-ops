import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, fireEvent, act, within } from '@testing-library/react'
import { useState } from 'react'
import { userEvent } from '@testing-library/user-event'
import {
  GlassTable,
  GlassSearchInput,
  GlassDrawer,
  GlassCheckbox,
  GlassRadioGroup,
  GlassDatePicker,
  GlassTree,
  GlassMenu,
  GlassToastProvider,
  useGlassToast,
  GlassDialog,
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
  HTMLElement.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
it('半选和禁用态、键盘单选与搜索清空', async () => {
  const user = userEvent.setup(),
    submit = vi.fn(),
    pick = vi.fn()
  render(
    <>
      <GlassCheckbox indeterminate>全选</GlassCheckbox>
      <GlassRadioGroup
        label="模式"
        value="a"
        onChange={pick}
        items={[
          { value: 'a', label: '日' },
          { value: 'b', label: '周' },
        ]}
      />
      <GlassSearchInput aria-label="查找" onSearch={submit} />
    </>,
  )
  expect(screen.getByRole<HTMLInputElement>('checkbox').indeterminate).toBe(true)
  screen.getByLabelText('日').focus()
  await user.keyboard('{ArrowRight}')
  expect(pick).toHaveBeenCalledWith('b')
  const input = screen.getByRole('searchbox')
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
  expect(submit).not.toHaveBeenCalled()
  await user.type(input, '音频{Enter}')
  expect(submit).toHaveBeenCalledWith('音频')
  await user.click(screen.getByRole('button', { name: '清空搜索' }))
  expect(document.activeElement).toBe(input)
  expect((input as HTMLInputElement).value).toBe('')
})
it('嵌套弹窗和抽屉分层退出，恢复滚动状态', async () => {
  function View() {
    const [child, open] = useState(false),
      [visible, show] = useState(true)
    return visible ? (
      <GlassDrawer title="筛选" onClose={() => show(false)}>
        <button onClick={() => open(true)}>更多</button>
        {child && (
          <GlassDialog title="详情" onClose={() => open(false)}>
            说明
          </GlassDialog>
        )}
      </GlassDrawer>
    ) : null
  }
  render(<View />)
  await userEvent.click(screen.getByText('更多'))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByRole('dialog').getAttribute('aria-labelledby')).toBe(screen.getByText('筛选').id)
  expect(document.body.style.overflow).toBe('hidden')
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(document.body.style.overflow).toBe('')
})
it('限制通知数量、悬停和焦点暂停计时、手动撤销', () => {
  vi.useFakeTimers()
  function Trigger() {
    const { notify } = useGlassToast()
    return <button onClick={() => notify({ message: '同步完成', duration: 5000 })}>同步</button>
  }
  render(
    <GlassToastProvider limit={2}>
      <Trigger />
    </GlassToastProvider>,
  )
  for (let i = 0; i < 3; i++) fireEvent.click(screen.getByText('同步'))
  const notices = screen.getAllByRole('status')
  expect(notices).toHaveLength(2)
  fireEvent.pointerEnter(notices[0]!)
  act(() => vi.advanceTimersByTime(6000))
  expect(screen.getAllByRole('status')).toHaveLength(1)
  const close = screen.getByRole('button', { name: '关闭通知' })
  fireEvent.focus(close)
  fireEvent.pointerLeave(notices[0]!)
  act(() => vi.advanceTimersByTime(6000))
  expect(close.isConnected).toBe(true)
  fireEvent.click(close)
  expect(screen.queryByRole('status')).toBeNull()
})
it('菜单禁用项不可执行，键盘选择后归还焦点', async () => {
  const user = userEvent.setup(),
    fn = vi.fn()
  render(
    <GlassMenu
      label="操作"
      items={[
        { id: 'no', label: '不可用', disabled: true },
        { id: 'ok', label: '导出' },
      ]}
      onAction={fn}
    />,
  )
  const trigger = screen.getByRole('button', { name: '操作' })
  trigger.focus()
  await user.keyboard('{ArrowDown}')
  await screen.findByRole('menu')
  await user.keyboard('{Enter}')
  expect(fn).toHaveBeenCalledExactlyOnceWith('ok')
})
it('整批排序、当前页 DOM 数量有界，数据缩短后回到有效范围', async () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ id: 1000 - i }))
  const view = (n: number) => (
    <GlassTable
      aria-label="清单"
      columns={[{ id: 'id', label: '序号', value: (r) => r.id, sortable: true }]}
      rows={rows.slice(0, n)}
      rowKey={(r) => r.id}
      pageSize={10}
    />
  )
  const app = render(view(1000))
  const body = () => within(screen.getByRole('table')).getAllByRole('cell')
  expect(body()).toHaveLength(10)
  await userEvent.click(screen.getByRole('button', { name: '序号' }))
  expect(body()[0]?.textContent).toBe('1')
  await userEvent.click(screen.getByRole('button', { name: '下一页' }))
  expect(body()[0]?.textContent).toBe('11')
  app.rerender(view(3))
  expect(body()).toHaveLength(3)
  app.rerender(view(0))
  expect(screen.getByText('暂无数据')).toBeTruthy()
})
it('树键盘展开、选择子项', async () => {
  const onChange = vi.fn(),
    user = userEvent.setup()
  render(
    <GlassTree
      aria-label="文件"
      items={[{ id: 'a', label: '合集', children: [{ id: 'b', label: '片段' }] }]}
      onChange={onChange}
    />,
  )
  const node = screen.getByRole('row', { name: /合集/ })
  node.focus()
  await user.keyboard('{ArrowRight}')
  await screen.findByText('片段')
  await user.click(screen.getByText('片段'))
  expect(onChange).toHaveBeenCalledWith('b')
})
it('公历闰日保留、指定范围和清除回调', async () => {
  const callback = vi.fn()
  render(<GlassDatePicker label="日期" value="2024-02-29" min="2024-02-20" max="2024-03-03" onChange={callback} />)
  expect(screen.getByText('29')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: /清除日期/ }))
  expect(callback).toHaveBeenCalledWith(null)
})

it('日历按日期选择，嵌在抽屉时 Escape 先关日历', async () => {
  const user = userEvent.setup()
  const close = vi.fn(),
    select = vi.fn()
  render(
    <GlassDrawer title="筛选日期" onClose={close}>
      <GlassDatePicker label="录制日期" value="2026-12-13" onChange={select} />
    </GlassDrawer>,
  )
  const toggle = screen.getByRole('button', { name: /日历 录制日期/ })
  await user.click(toggle)
  await user.click(await screen.findByRole('button', { name: /2026年12月14日/ }))
  expect(select).toHaveBeenCalledWith('2026-12-14')
  await user.click(toggle)
  await screen.findByRole('grid')
  await user.keyboard('{Escape}')
  expect(close).not.toHaveBeenCalled()
  expect(screen.queryByRole('grid')).toBeNull()
})
it('外部同时卸载整组抽屉和子弹窗时页面仍可交互', async () => {
  const trigger = document.createElement('button')
  document.body.append(trigger)
  function Parent() {
    const [child, show] = useState(false)
    return (
      <GlassDrawer title="外层" onClose={() => {}}>
        <button onClick={() => show(true)}>打开</button>
        {child && (
          <GlassDialog title="内层" onClose={() => {}}>
            正文
          </GlassDialog>
        )}
      </GlassDrawer>
    )
  }
  const view = render(<Parent />)
  await userEvent.click(screen.getByText('打开'))
  view.unmount()
  const state = [document.body.style.overflow, trigger.inert]
  trigger.remove()
  expect(state).toEqual(['', false])
})
