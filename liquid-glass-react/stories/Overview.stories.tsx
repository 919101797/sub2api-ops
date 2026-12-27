import type { Meta, StoryObj } from '@storybook/react-vite'
import { Demo } from '../lab/Demo'

const meta = {
  id: 'overview', title: '组件总览', component: Demo,
  argTypes: { surface: { control: 'radio', options: ['liquid', 'hybrid', 'frosted'] } },
} satisfies Meta<typeof Demo>
export default meta
type Story = StoryObj<typeof meta>
export const Library: Story = { name: 'Ops 混合材质', args: { surface: 'hybrid' } }
export const Liquid: Story = { name: '透明玻璃', args: { surface: 'liquid' } }
export const Frosted: Story = { name: '磨砂玻璃', args: { surface: 'frosted' } }
