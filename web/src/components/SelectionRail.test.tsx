import { useState } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { SelectionRail } from './SelectionRail'

function Picker({ name }: { name: string }) {
  const [value, setValue] = useState('今天')
  return (
    <SelectionRail
      name={name}
      value={value}
      items={['今天', '最近七天', '本周期'].map((label) => ({ value: label, label }))}
      onChange={setValue}
    />
  )
}
afterEach(cleanup)
it('场景-008-21：快速选择最后一项，两组控件保持独立选中状态', () => {
  render(
    <>
      <Picker name="用量" />
      <Picker name="审计" />
    </>,
  )
  const usage = screen.getByRole('group', { name: '用量' })
  for (const name of ['最近七天', '今天', '本周期']) fireEvent.click(within(usage).getByRole('button', { name }))
  expect(within(usage).getByRole('button', { name: '本周期' })).toHaveAttribute('aria-pressed', 'true')
  expect(within(screen.getByRole('group', { name: '审计' })).getByRole('button', { name: '今天' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(usage.querySelector('[data-glass-highlight]')).toHaveAttribute('aria-hidden', 'true')
})

const items = [{ value: 'account', label: '账号' }, { value: 'jobs', label: '任务' }]

it('场景-008-73：拖动中不切换页面，取消回原位，松开只提交一次', () => {
  const change = vi.fn()
  render(<SelectionRail name="分类" panelPrefix="test" items={items} value="account" onChange={change} />)
  const bar = screen.getByRole('tablist')
  const tab = screen.getByRole('tab', { name: '账号' })
  expect(tab).toHaveAttribute('aria-controls', 'test-panel-account')
  bar.style.padding = '4px'
  Object.defineProperty(bar, 'clientWidth', { value: 208 })
  vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 208, 44))
  bar.hasPointerCapture = () => false
  bar.setPointerCapture = vi.fn()
  const pointer = { pointerId: 2, isPrimary: true, button: 0, clientX: 151, clientY: 22 }
  for (const cancel of [true, false]) {
    fireEvent.pointerDown(tab, { ...pointer, clientX: 51 })
    fireEvent.pointerMove(bar, pointer)
    expect(bar).toHaveAttribute('data-lifted')
    expect(change).not.toHaveBeenCalled()
    if (cancel) fireEvent.pointerCancel(bar, pointer)
    else fireEvent.pointerUp(bar, pointer)
  }
  expect(change).toHaveBeenCalledExactlyOnceWith('jobs')
})

it('场景-008-74：查询历史时不高亮任一预设，仍能键盘选择', () => {
  const change = vi.fn()
  render(<SelectionRail name="范围" items={items} value={null} onChange={change} />)
  expect(screen.queryByRole('button', { pressed: true })).toBeNull()
  fireEvent.keyDown(screen.getByRole('button', { name: '账号' }), { key: 'End' })
  expect(change).toHaveBeenCalledWith('jobs')
  expect(screen.getByRole('button', { name: '任务' })).toHaveFocus()
})
