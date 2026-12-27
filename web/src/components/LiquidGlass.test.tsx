import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { Button, ButtonLink, GlassInput } from './ui'
import { SelectionRail } from './SelectionRail'
import { Pagination } from './Pagination'

afterEach(cleanup)

it('场景-008-82/96：忙碌和禁用保留原生阻止提交，链接保留真实地址', () => {
  const click = vi.fn()
  render(<MemoryRouter initialEntries={['/ops/']} basename="/ops">
    <Button busy onClick={click}>保存</Button>
    <Button variant="danger" disabled onClick={click}>删除</Button>
    <ButtonLink to="/accounts">查看账号</ButtonLink>
  </MemoryRouter>)
  const save = screen.getByRole('button', { name: '保存' })
  expect(save).toHaveAttribute('aria-busy', 'true')
  for (const button of screen.getAllByRole('button')) {
    expect(button).toBeDisabled()
    fireEvent.click(button)
  }
  expect(click).not.toHaveBeenCalled()
  const link = screen.getByRole('link', { name: '查看账号' })
  expect(link).toHaveAttribute('href', '/ops/accounts')
  expect(link).toHaveAttribute('data-glass-host')
  expect(link.querySelector('canvas')).toHaveAttribute('aria-hidden', 'true')
})

it('无 WebGL 时保留只读、原生数值校验、表单字段和密码输入语义', () => {
  render(<form aria-label="凭据">
    <GlassInput aria-label="标识" name="id" readOnly value="ops" />
    <GlassInput aria-label="额度" name="amount" type="number" min={0} max={100} defaultValue={0} />
    <GlassInput aria-label="密码" type="password" autoComplete="current-password" />
  </form>)
  expect(screen.getByLabelText('标识')).toHaveAttribute('readonly')
  expect(screen.getByLabelText('密码')).toHaveAttribute('type', 'password')
  const amount = screen.getByRole('spinbutton')
  expect(amount).toHaveValue(0)
  fireEvent.change(amount, { target: { value: '101' } })
  expect(amount).toBeInvalid()
  expect(new FormData(screen.getByRole<HTMLFormElement>('form')).get('amount')).toBe('101')
})

it('场景-008-73/97：键盘切换标签移动焦点，同一组只有一个制表停靠点', () => {
  function Tabs() {
    const [value, setValue] = useState('a')
    return <SelectionRail name="内容" panelPrefix="view" value={value} onChange={setValue}
      items={[{ value: 'a', label: '账号' }, { value: 'b', label: '任务' }]} />
  }
  render(<Tabs />)
  const a = screen.getByRole('tab', { name: '账号' })
  const b = screen.getByRole('tab', { name: '任务' })
  fireEvent.keyDown(a, { key: 'End' })
  expect(b).toHaveFocus()
  expect(b).toHaveAttribute('aria-selected', 'true')
  expect(b).toHaveAttribute('aria-controls', 'view-panel-b')
  expect(a.tabIndex).toBe(-1)
  fireEvent.keyDown(b, { key: 'ArrowRight' })
  expect(a).toHaveFocus()
  expect(a.tabIndex).toBe(0)
})

it('翻页只提交有效页码，起止页禁用越界按钮', () => {
  const change = vi.fn()
  const page = (value: number) => <Pagination aria-label="活动页码" page={value} total={2} onChange={change} />
  const view = render(page(1))
  const previous = screen.getByRole('button', { name: '上一页' })
  const next = screen.getByRole('button', { name: '下一页' })
  expect(previous).toBeDisabled()
  fireEvent.click(next)
  view.rerender(page(2))
  expect(next).toBeDisabled()
  fireEvent.click(previous)
  expect(change.mock.calls).toEqual([[2], [1]])
})
