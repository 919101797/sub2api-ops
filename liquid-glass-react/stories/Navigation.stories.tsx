import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import {
  GlassLayer,
  GlassButton,
  GlassSurface,
  GlassToolbar,
  GlassSegmentedControl,
  material,
  type Material,
} from '../src/index.js'
import { SoundBar } from './audio.js'

export default {
  id: 'navigation',
  title: '导航与材质',
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          'GlassProvider 统一主题和材质。GlassTabBar 与 GlassSegmentedControl 用 value 和 onChange 受控，支持方向键与指针拖动。通过 Controls 比较折射、色散与回弹，静态背景只在参数变化时重绘。',
      },
    },
  },
} satisfies Meta
const slider = (min: number, max: number, step = 0.01) => ({ control: { type: 'range' as const, min, max, step } })
const periods = ['今天', '本周', '本月', '全年'].map((label) => ({ label, value: label }))
export const Tabs: StoryObj<Material & { background: string; moving: boolean }> = {
  name: '菜单栏与 Tab · 光学调试',
  args: { ...material, background: '流彩', moving: false },
  argTypes: {
    background: { control: 'select', options: ['流彩', '网格', '文字', '纯色', '色块', '山海'] },
    moving: { control: 'boolean' },
    ior: slider(1, 2),
    thickness: slider(0, 1.2),
    curvature: slider(0.2, 1),
    dispersion: slider(0, 0.1, 0.001),
    reflection: slider(0, 1),
    tension: slider(12, 40, 1),
  },
  render: function Compare({ background, moving, ...params }) {
    const [period, choose] = useState('本周')
    return (
      <SoundBar material={params} background={background} moving={moving}>
        <GlassSegmentedControl aria-label="播放时段" items={periods} value={period} onChange={choose} />
      </SoundBar>
    )
  },
}
const seasons = [
  { value: 'spring', label: '春' },
  { value: 'summer', label: '夏' },
  { value: 'autumn', label: '秋' },
  { value: 'winter', label: '冬' },
]
export const Segments: StoryObj = {
  name: '分段选择',
  render: function Seasons() {
    const [season, pick] = useState('spring')
    return (
      <div className="gl-narrow">
        <GlassSegmentedControl aria-label="季节" items={seasons} value={season} onChange={pick} />
      </div>
    )
  },
  play: async ({ canvas, userEvent }) => {
    const summer = canvas.getByRole('button', { name: '夏' })
    // LG-03b：仅浏览器能做真实命中测试。检查相邻圆角和上下留白。
    const doc = summer.ownerDocument
    if (doc.elementFromPoint) {
      const { left, right, top, bottom } = summer.getBoundingClientRect()
      for (const x of [left + 2, right - 2]) {
        for (const y of [top - 1, top + 2, bottom - 2, bottom + 1]) {
          await expect(doc.elementFromPoint(x, y)?.closest('button')).toBe(summer)
        }
      }
    }
    await userEvent.click(summer)
    await expect(summer).toHaveAttribute('aria-pressed', 'true')
    await userEvent.keyboard('{ArrowRight}')
    const autumn = canvas.getByRole('button', { name: '秋' })
    await expect(autumn).toHaveFocus()
    await expect(autumn).toHaveAttribute('aria-pressed', 'true')
    await expect(summer).toHaveAttribute('aria-pressed', 'false')
    // LG-03d：不等首轮动画结束就点回另一端，最终选择以最后一次操作为准。
    const spring = canvas.getByRole('button', { name: '春' })
    const winter = canvas.getByRole('button', { name: '冬' })
    await userEvent.click(spring)
    await expect(spring).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(winter)
    await expect(winter).toHaveAttribute('aria-pressed', 'true')
    await expect(spring).toHaveAttribute('aria-pressed', 'false')
  },
}
export const Buttons: StoryObj = {
  name: '按钮与工具栏',
  render: function Actions() {
    const [count, set] = useState(0)
    return (
      <div className="gl-stack gl-narrow">
        <GlassToolbar aria-label="录音编辑">
          <GlassButton onClick={() => set((n) => n + 1)}>添加标记</GlassButton>
          <GlassButton disabled={!count} onClick={() => set((n) => n - 1)}>
            撤销
          </GlassButton>
          <GlassButton destructive disabled={!count} onClick={() => set(0)}>
            清空
          </GlassButton>
        </GlassToolbar>
        <output>标记数 · {count}</output>
      </div>
    )
  },
}
export const Surface: StoryObj = {
  name: '容器和自定义玻璃层',
  render: () => (
    <div className="gl-stage gl-material">
      <GlassSurface className="gl-sample">GlassSurface</GlassSurface>
      <div className="gl-sample">
        <GlassLayer material={{ ior: 1.9 }} />
        GlassLayer
      </div>
    </div>
  ),
}
