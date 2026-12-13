import { useState } from 'react'
import { SunIcon } from '@heroicons/react/24/solid'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import {
  GlassSwitch,
  GlassSlider,
  GlassRadioGroup,
  GlassCheckbox,
  GlassInput,
  GlassTextarea,
  GlassSearchInput,
  GlassDatePicker,
  GlassSelect,
} from '../src/index.js'
export default {
  id: 'forms',
  title: '表单',
  tags: ['autodocs'],
  parameters: {
    docs: {
      description: {
        component:
          '原生输入框支持标准表单属性。开关用 checked / onCheckedChange，滑块和搜索用 value / onValueChange。日期以 YYYY-MM-DD 或 null 表示，min 和 max 包含端点。',
      },
    },
  },
} satisfies Meta
export const Playback: StoryObj = {
  name: '开关与滑块',
  render: function Playback() {
    const [enabled, toggle] = useState(true),
      [value, set] = useState(62),
      [brightness, setBrightness] = useState(73)
    return (
      <div className="gl-stack gl-playback">
        <div className="gl-split">
          原声
          <GlassSwitch aria-label="原声" checked={enabled} onCheckedChange={toggle} />
        </div>
        <div className="gl-split">
          音量<output>{value}%</output>
        </div>
        <GlassSlider aria-label="音量" disabled={!enabled} value={value} onValueChange={set} />
        <div className="gl-brightness">
          <SunIcon width={24} />
          <GlassSlider aria-label="亮度" value={brightness} onValueChange={setBrightness} />
          <SunIcon width={32} />
        </div>
      </div>
    )
  },
  play: async ({ canvas, userEvent }) => {
    const input = canvas.getByRole('slider', { name: '音量' }),
      brightness = canvas.getByRole('slider', { name: '亮度' }),
      toggle = canvas.getByRole('switch')
    await userEvent.click(toggle)
    await expect(input).toBeDisabled()
    await expect(brightness).toBeEnabled()
    await userEvent.click(toggle)
    await expect(input).toBeEnabled()
    const rail = brightness.closest('.lg-slider')!
    if (rail.clientWidth) {
      const lens = rail.querySelector('.lg-tab-lens')!.getBoundingClientRect()
      await expect(lens.width / lens.height).toBeGreaterThan(1.25)
      await expect(brightness.getBoundingClientRect().height).toBeGreaterThanOrEqual(44)
    }
  },
}
const choices = [
  { value: 'coast', label: '海岸' },
  { value: 'wood', label: '林间' },
  { value: 'city', label: '城市' },
]
export const Choices: StoryObj = {
  name: '复选框与单选组',
  render: function Choice() {
    const [selected, set] = useState(['coast']),
      [place, pick] = useState('wood')
    return (
      <div className="gl-stack gl-narrow">
        <GlassCheckbox
          checked={selected.length === choices.length}
          indeterminate={!!selected.length && selected.length < choices.length}
          onChange={(e) => set(e.target.checked ? choices.map((c) => c.value) : [])}
        >
          全选
        </GlassCheckbox>
        <div className="gl-line">
          {choices.map((c) => (
            <GlassCheckbox
              key={c.value}
              checked={selected.includes(c.value)}
              onChange={(e) =>
                set(e.target.checked ? [...selected, c.value] : selected.filter((k) => k !== c.value))
              }
            >
              {c.label}
            </GlassCheckbox>
          ))}
        </div>
        <GlassRadioGroup label="默认分组" items={choices} value={place} onChange={pick} />
      </div>
    )
  },
  play: async ({ canvas, userEvent }) => {
    const all = canvas.getByRole('checkbox', { name: '全选' })
    await expect(all).toBePartiallyChecked()
    await userEvent.click(all)
    await expect(canvas.getByRole('checkbox', { name: '城市' })).toBeChecked()
  },
}
export const Search: StoryObj = {
  name: '搜索框',
  render: function Search() {
    const [query, set] = useState('')
    return (
      <div className="gl-stack gl-narrow">
        <GlassSearchInput
          aria-label="搜索声音"
          placeholder="搜索声音"
          onSearch={set}
          onValueChange={(q) => {
            if (!q) set('')
          }}
        />
        {query && <output>已搜索「{query}」</output>}
      </div>
    )
  },
  play: async ({ canvas, userEvent }) => {
    const input = canvas.getByRole('searchbox')
    await userEvent.type(input, '潮汐{Enter}')
    await expect(canvas.getByText('已搜索「潮汐」')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: '清空搜索' }))
    await expect(input).toHaveValue('')
    await expect(input).toHaveFocus()
  },
}
export const Fields: StoryObj = {
  name: '输入框与多行文本',
  render: () => (
    <div className="gl-stack gl-narrow">
      <GlassInput aria-label="名称" defaultValue="潮汐" />
      <GlassTextarea aria-label="备注" placeholder="录音备注" rows={4} />
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    const name = canvas.getByRole('textbox', { name: '名称' })
    const note = canvas.getByRole('textbox', { name: '备注' })
    await userEvent.click(name)
    await expect(name).toHaveFocus()
    await userEvent.tab()
    await expect(note).toHaveFocus()
    await expect(name).not.toHaveFocus()
  },
}
export const Select: StoryObj = {
  name: '下拉与多选',
  render: () => (
    <div className="gl-stack gl-narrow">
      <GlassSelect aria-label="选择地点" placeholder="选择地点" options={choices} isClearable />
      <GlassSelect
        aria-label="包含地点"
        options={choices}
        defaultValue={choices.slice(0, 2)}
        isMulti
        placeholder="包含地点"
      />
    </div>
  ),
}
export const DatePicker: StoryObj<{ required: boolean; disabled: boolean; locale: string }> = {
  name: '日期选择器',
  play: async ({ canvas, canvasElement, userEvent, args }) => {
    if (args.disabled || args.locale !== 'zh-CN') return
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(canvas.getByRole('button', { name: /日历 录制日期/ }))
    await userEvent.click(await page.findByRole('button', { name: /2026年12月14日/ }))
    await expect(canvas.getByRole('status')).toHaveTextContent('2026-12-14')
  },
  args: { required: false, disabled: false, locale: 'zh-CN' },
  argTypes: { locale: { options: ['zh-CN', 'en-US', 'ja-JP'], control: 'select' } },
  render: function RecordingDate(args) {
    const [date, set] = useState<string | null>('2026-12-13')
    return (
      <div className="gl-stack gl-narrow">
        <GlassDatePicker
          label="录制日期"
          value={date}
          onChange={set}
          min="2026-01-01"
          max="2027-01-31"
          {...args}
        />
        <output className="gl-caption">{date ?? '未选择'}</output>
      </div>
    )
  },
}
