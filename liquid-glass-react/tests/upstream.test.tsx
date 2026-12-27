import { expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { GlassButton, GlassInput, Switch } from '../src'

it('使用上游按钮、输入和开关，禁用时不能重复提交', () => {
  const press = vi.fn()
  const change = vi.fn()
  const toggle = vi.fn()
  render(<><GlassButton onClick={press}>查询</GlassButton><GlassButton disabled onClick={press}>提交</GlassButton>
    <GlassInput aria-label="筛选" onChange={change} /><Switch label="同步" checked={false} onChange={toggle} /></>)
  fireEvent.click(screen.getByText('查询'))
  fireEvent.click(screen.getByText('提交'))
  fireEvent.change(screen.getByLabelText('筛选'), { target: { value: 'a' } })
  fireEvent.click(screen.getByRole('switch'))
  expect(press).toHaveBeenCalledTimes(1)
  expect(change).toHaveBeenCalledTimes(1)
  expect(toggle).toHaveBeenCalledWith(true)
})
