import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import {
  GlassButton,
  GlassInput,
  GlassDialog,
  GlassDrawer,
  GlassSwitch,
  GlassPopover,
  GlassTooltip,
  GlassMenu,
  GlassToastProvider,
  useGlassToast,
  GlassAlert,
  GlassProgress,
  GlassSpinner,
} from '../src/index.js'

export default {
  id: 'feedback',
  title: '浮层与反馈',
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'GlassMenu 用 onAction 接收操作 id。GlassDialog 和 GlassDrawer 通过挂载打开，onClose 卸载。GlassToastProvider 在页面层挂载一次，子组件调用 useGlassToast().notify。',
      },
    },
  },
} satisfies Meta
export const Menu: StoryObj = {
  name: '菜单',
  render: function Collection() {
    const [result, set] = useState('')
    return (
      <div className="gl-line gl-narrow">
        <GlassMenu
          label="更多操作"
          items={[
            { id: 'favorite', label: '加入收藏' },
            { id: 'export', label: '导出', disabled: true },
            { id: 'remove', label: '移出列表', destructive: true },
          ]}
          onAction={(id) => set(id === 'favorite' ? '已收藏' : '已移出')}
        />
        <output>{result}</output>
      </div>
    )
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('button', { name: '更多操作' }))
    await userEvent.click(await page.findByRole('menuitem', { name: '加入收藏' }))
    await expect(canvas.getByText('已收藏')).toBeVisible()
  },
}
export const Dialog: StoryObj = {
  name: '弹窗',
  render: function Confirm() {
    const [open, show] = useState(false)
    return (
      <div className="gl-narrow">
        <GlassButton onClick={() => show(true)}>新建收藏夹</GlassButton>
        {open && (
          <GlassDialog title="新建收藏夹" onClose={() => show(false)}>
            <div style={{ display: 'grid', gap: 16 }}>
              <GlassInput aria-label="收藏夹名称" placeholder="收藏夹名称" data-autofocus />
              <GlassButton onClick={() => show(false)}>完成</GlassButton>
            </div>
          </GlassDialog>
        )}
      </div>
    )
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('button', { name: '新建收藏夹' }))
    await expect(await page.findByRole('dialog')).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect(page.queryByRole('dialog')).toBeNull()
  },
}
export const Drawer: StoryObj<{ side: 'left' | 'right' | 'bottom' | 'top' }> = {
  name: '抽屉与嵌套弹窗',
  args: { side: 'right' },
  argTypes: { side: { control: 'select', options: ['right', 'bottom', 'left', 'top'] } },
  render: function Filters({ side }) {
    const [open, show] = useState(false),
      [dialog, confirm] = useState(false),
      [favorite, toggle] = useState(false)
    return (
      <div className="gl-narrow">
        <GlassButton onClick={() => show(true)}>筛选录音</GlassButton>
        {open && (
          <GlassDrawer side={side} title="筛选录音" onClose={() => show(false)}>
            <div style={{ display: 'grid', gap: 28 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                只看收藏
                <GlassSwitch aria-label="只看收藏" checked={favorite} onCheckedChange={toggle} />
              </div>
              <GlassButton onClick={() => confirm(true)}>重置筛选</GlassButton>
            </div>
            {dialog && (
              <GlassDialog title="清除筛选条件？" onClose={() => confirm(false)}>
                <GlassButton
                  onClick={() => {
                    toggle(false)
                    confirm(false)
                  }}
                >
                  确认
                </GlassButton>
              </GlassDialog>
            )}
          </GlassDrawer>
        )}
      </div>
    )
  },
}
export const Popover: StoryObj = {
  name: '气泡与文字提示',
  render: function Details() {
    const [open, show] = useState(false)
    return (
      <div className="gl-line gl-narrow">
        <div className="gl-tools">
          <GlassButton aria-expanded={open} onClick={() => show(!open)}>
            录音信息
          </GlassButton>
          {open && (
            <GlassPopover aria-label="录音信息" onDismiss={() => show(false)}>
              潮汐 · 3:45 <GlassButton onClick={() => show(false)}>关闭</GlassButton>
            </GlassPopover>
          )}
        </div>
        <GlassTooltip content="下载原始录音">
          <GlassButton>导出</GlassButton>
        </GlassTooltip>
      </div>
    )
  },
}
function Notifications() {
  const { notify } = useGlassToast()
  return (
    <div className="gl-line gl-narrow">
      <GlassButton onClick={() => notify({ message: '已加入收藏', tone: 'success' })}>收藏</GlassButton>
      <GlassButton onClick={() => notify({ title: '导出失败', message: '请检查可用空间', tone: 'error' })}>
        模拟失败
      </GlassButton>
    </div>
  )
}
export const Toast: StoryObj = {
  name: '消息通知',
  render: () => (
    <GlassToastProvider>
      <Notifications />
    </GlassToastProvider>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('button', { name: '模拟失败' }))
    await expect(await page.findByRole('alert')).toHaveTextContent('导出失败')
    await userEvent.click(page.getByRole('button', { name: '关闭通知' }))
    await expect(page.queryByRole('alert')).toBeNull()
  },
}
export const Status: StoryObj<{ progress: number }> = {
  name: '提示、进度与加载',
  args: { progress: 68 },
  argTypes: { progress: { control: { type: 'range', min: 0, max: 100 } } },
  render: ({ progress }) => (
    <div className="gl-stack gl-narrow">
      <GlassAlert tone="warning">存储空间不足</GlassAlert>
      <div className="gl-split">
        <div className="gl-line">
          <GlassSpinner label="导出中" />
          导出录音
        </div>
        <output>{progress}%</output>
      </div>
      <GlassProgress label="导出录音" value={progress} />
    </div>
  ),
}
