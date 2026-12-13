import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import {
  GlassButton,
  GlassDrawer,
  GlassCheckbox,
  GlassMenu,
  GlassSearchInput,
  GlassSlider,
  GlassSwitch,
  GlassTable,
  GlassTree,
  GlassToastProvider,
  useGlassToast,
} from '../src/index.js'
import { SoundBar, folders, sounds, columns } from './audio.js'
function Gallery() {
  const [folder, pick] = useState('all'),
    [query, search] = useState(''),
    [open, show] = useState(false),
    [volume, set] = useState(62),
    [moving, play] = useState(false),
    [loop, repeat] = useState(false)
  const { notify } = useGlassToast()
  const rows = sounds.filter(
    (r) => (folder === 'all' || folder === r.type || (folder === 'saved' && r.favorite)) && r.name.includes(query),
  )
  return (
    <div className="gl-all">
      <div className="gl-split">
        <h1>Liquid Glass</h1>
        <GlassMenu
          label="播放设置"
          items={[
            { id: 'open', label: '声音与播放' },
            { id: 'reset', label: '恢复默认' },
          ]}
          onAction={(id) => {
            if (id === 'open') show(true)
            else {
              set(62)
              play(false)
              repeat(false)
              notify({ message: '已恢复默认设置' })
            }
          }}
        />
      </div>
      <SoundBar moving={moving} />
      <div className="gl-split">
        <h2>声音资料库</h2>
        <div>
          <GlassSearchInput aria-label="搜索声音" value={query} onValueChange={search} placeholder="搜索声音" />
        </div>
      </div>
      <div className="gl-hub">
        <GlassTree aria-label="资料库" items={folders} value={folder} onChange={pick} defaultExpanded={['all']} />
        <GlassTable aria-label="录音" rows={rows} columns={columns} rowKey={(r) => r.name} pageSize={4} />
      </div>
      {open && (
        <GlassDrawer title="声音与播放" onClose={() => show(false)}>
          <div style={{ display: 'grid', gap: 22 }}>
            <div>音量 · {volume}%</div>
            <GlassSlider aria-label="音量" value={volume} onValueChange={set} />
            <GlassCheckbox checked={loop} onChange={(e) => repeat(e.target.checked)}>
              循环播放
            </GlassCheckbox>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              动态背景
              <GlassSwitch aria-label="动态背景" checked={moving} onCheckedChange={play} />
            </div>
            <GlassButton
              onClick={() => {
                show(false)
                notify({ message: '播放设置已更新', tone: 'success' })
              }}
            >
              完成
            </GlassButton>
          </div>
        </GlassDrawer>
      )}
    </div>
  )
}
export default {
  id: 'overview',
  title: '组件总览',
  parameters: {
    docs: {
      description: { component: '在同一页面试用导航、弹性镜片、播放设置和资料库筛选。所有示例在本地运行。' },
    },
  },
} satisfies Meta
export const Library: StoryObj = {
  name: '声音资料库',
  render: () => (
    <GlassToastProvider>
      <Gallery />
    </GlassToastProvider>
  ),
}
