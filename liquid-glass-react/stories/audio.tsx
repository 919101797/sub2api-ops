import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { HomeIcon, RadioIcon, MusicalNoteIcon, MagnifyingGlassIcon } from '@heroicons/react/24/solid'
import { GlassProvider, GlassTabBar, createGlassScene, type Material, type GlassColumn } from '../src/index.js'
import { paintScene } from '../lab/scene.js'

const pages = [
  { value: 'home', icon: <HomeIcon />, label: '主页' },
  { value: 'radio', icon: <RadioIcon />, label: '广播' },
  { value: 'albums', icon: <MusicalNoteIcon />, label: '资料库' },
  { value: 'search', icon: <MagnifyingGlassIcon />, label: '搜索' },
]
export function SoundBar({
  background = '流彩',
  moving = false,
  material,
  children,
}: {
  background?: string
  moving?: boolean
  material?: Partial<Material>
  children?: ReactNode
}) {
  const [key, set] = useState('radio')
  const [scene] = useState(() => createGlassScene('backdrop'))
  const canvas = useRef<HTMLCanvasElement>(null)
  useLayoutEffect(() => paintScene(canvas.current!, scene, background, moving), [scene, background, moving])
  return (
    <GlassProvider scene={scene} theme="dark" material={material}>
      <div className="gl-stage">
        <canvas ref={canvas} aria-hidden="true" />
        <GlassTabBar aria-label="音乐导航" items={pages} value={key} onChange={set} />
        {children}
      </div>
    </GlassProvider>
  )
}
export const folders = [
  {
    id: 'all',
    label: '全部声音',
    children: [
      { id: 'coast', label: '海岸' },
      { id: 'wood', label: '林间' },
      { id: 'city', label: '城市' },
    ],
  },
  { id: 'saved', label: '已收藏' },
  { id: 'vault', label: '已归档', disabled: true },
]
export const sounds = [
  { name: '潮汐', place: '海岸', type: 'coast', seconds: 225, favorite: true },
  { name: '松针上的雨', place: '林间', type: 'wood', seconds: 356, favorite: false },
  { name: '末班车', place: '城市', type: 'city', seconds: 112, favorite: true },
  { name: '离岸风', place: '海岸', type: 'coast', seconds: 327, favorite: false },
  { name: '雾中的鸟鸣', place: '林间', type: 'wood', seconds: 191, favorite: true },
  { name: '路口', place: '城市', type: 'city', seconds: 164, favorite: false },
]
export const columns: GlassColumn<(typeof sounds)[number]>[] = [
  { id: 'name', label: '名称', value: (r) => r.name, sortable: true },
  { id: 'place', label: '地点', value: (r) => r.place },
  {
    id: 'duration',
    label: '时长',
    value: (r) => r.seconds,
    render: (r) => Math.floor(r.seconds / 60) + ':' + String(r.seconds % 60).padStart(2, '0'),
    sortable: true,
    align: 'end',
  },
]
