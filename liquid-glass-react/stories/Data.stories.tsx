import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import { GlassTable, GlassPagination, GlassTree } from '../src/index.js'
import { folders, sounds, columns } from './audio.js'
export default {
  id: 'data',
  title: '数据',
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'GlassTree 的 id 需在整棵树唯一。GlassTable 的 value 提供排序原值，render 负责显示格式，rowKey 返回稳定标识。客户端先全量排序再分页，独立分页器的 total 是页数。',
      },
    },
  },
} satisfies Meta
export const Tree: StoryObj = {
  name: '树形选择',
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('row', { name: '海岸' }))
    await expect(canvas.getByRole('row', { name: '海岸' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(canvas.getByRole('row', { name: '全部声音' }))
  },
  render: function Folders() {
    const [folder, set] = useState('all')
    return (
      <div className="gl-narrow">
        <GlassTree aria-label="资料库" items={folders} value={folder} onChange={set} defaultExpanded={['all']} />
      </div>
    )
  },
}
export const Table: StoryObj<{ pageSize: number; empty: boolean }> = {
  name: '表格排序与分页',
  args: { pageSize: 3, empty: false },
  argTypes: { pageSize: { control: { type: 'range', min: 1, max: 6 } } },
  render: ({ pageSize, empty }) => (
    <GlassTable
      aria-label="录音"
      rows={empty ? [] : sounds}
      columns={columns}
      rowKey={(r) => r.name}
      pageSize={pageSize}
    />
  ),
  play: async ({ canvas, userEvent, args }) => {
    if (args.empty) return
    await userEvent.click(canvas.getByRole('button', { name: '时长' }))
    await expect(canvas.getAllByRole('cell')[0]).toHaveTextContent('末班车')
  },
}
export const Pagination: StoryObj = {
  name: '分页器',
  render: function Pages() {
    const [page, set] = useState(1)
    return <GlassPagination page={page} total={10} onChange={set} />
  },
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByRole('button', { name: '上一页' })).toBeDisabled()
    await userEvent.click(canvas.getByRole('button', { name: '下一页' }))
    await expect(canvas.getByText('2 / 10')).toBeVisible()
  },
}
