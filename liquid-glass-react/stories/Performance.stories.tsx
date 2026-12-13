import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { GlassButton, GlassSwitch, glassStats } from '../src/index.js'
export default {
  id: 'performance',
  title: '性能',
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '相同圆角、尺寸和折射参数共用一个静态滤镜。点击采样查看按钮组内已分配滤镜的数量以及全页面的 WebGL 上下文数。离屏节点、强制色彩模式可能没有滤镜。',
      },
    },
  },
} satisfies Meta
export const Pool: StoryObj<{ count: number }> = {
  name: '同尺寸控件与资源回收',
  args: { count: 100 },
  argTypes: { count: { control: { type: 'range', min: 10, max: 500, step: 10 } } },
  render: function Stress({ count }) {
    const list = useRef<HTMLDivElement>(null)
    const [visible, toggle] = useState(true),
      [sample, read] = useState(''),
      [selected, select] = useState(0)
    function measure() {
      const keys = Array.from(list.current!.querySelectorAll<HTMLElement>('.lg-glass'), (el) =>
        el.style.getPropertyValue('--lg-field'),
      ).filter(Boolean)
      read(`已分配 ${keys.length} / 独立滤镜 ${new Set(keys).size} / WebGL ${glassStats.contexts}`)
    }
    return (
      <div className="gl-stack">
        <div className="gl-split">
          <div className="gl-line">
            <GlassSwitch
              aria-label="挂载按钮"
              checked={visible}
              onCheckedChange={(value) => {
                toggle(value)
                read('')
              }}
            />
            挂载 {count} 个按钮
          </div>
          <div className="gl-line">
            <output>{sample}</output>
            <GlassButton onClick={measure}>采样</GlassButton>
          </div>
        </div>
        <div className="gl-stress" ref={list}>
          {visible &&
            Array.from({ length: count }, (_, i) => (
              <GlassButton key={i} aria-pressed={selected === i} onClick={() => select(i)}>
                {selected === i ? '✓ ' : ''}
                {i + 1}
              </GlassButton>
            ))}
        </div>
      </div>
    )
  },
}
