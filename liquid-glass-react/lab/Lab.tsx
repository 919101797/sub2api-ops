import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  HomeIcon,
  RadioIcon,
  MusicalNoteIcon,
  MagnifyingGlassIcon,
  PlayIcon,
  PauseIcon,
  ArrowPathIcon,
  ForwardIcon,
} from '@heroicons/react/24/solid'
import '@fontsource-variable/manrope'
import '@fontsource/ibm-plex-mono/400.css'
import {
  GlassTabBar,
  GlassProvider,
  GlassSurface,
  GlassSegmentedControl,
  GlassButton,
  GlassSwitch,
  GlassSearchInput,
  GlassCheckbox,
  GlassSelect,
  GlassToolbar,
  GlassPopover,
  GlassDialog,
  GlassSlider,
  type GlassHandle,
  createGlassScene,
  glassStats,
  material,
} from '../src/index.js'
import { paintScene, scenes } from './scene.js'
import '../style.css'
import './lab.css'

const RecordingDate = lazy(async () => ({ default: (await import('../src/date.js')).GlassDatePicker }))
const scene = createGlassScene('backdrop')
const items = [
  { value: 'home', icon: <HomeIcon />, label: '主页' },
  { value: 'live', icon: <RadioIcon />, label: '广播' },
  { value: 'library', icon: <MusicalNoteIcon />, label: '资料库' },
  { value: 'search', icon: <MagnifyingGlassIcon />, label: '搜索' },
]
const params = [
  ['ior', '折射率', 1, 2, 0.01],
  ['thickness', '厚度', 0.1, 1.2, 0.01],
  ['curvature', '曲率', 0.2, 1, 0.01],
  ['dispersion', '色散', 0, 0.1, 0.001],
  ['reflection', '反射', 0, 1, 0.01],
  ['tension', '回弹', 12, 40, 1],
] as const

function Collection() {
  const [date, setDate] = useState<string | null>(null)
  const [choice, choose] = useState('daily')
  const [enabled, setEnabled] = useState(true)
  const [dialog, setDialog] = useState(false)
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const popover = useRef<HTMLDivElement>(null)
  const list = [
    { value: 'daily', label: '每日' },
    { value: 'week', label: '每周' },
    { value: 'month', label: '每月' },
  ]
  useEffect(() => {
    if (!open) return
    popover.current?.querySelector('button')?.focus()
    const dismiss = (e: PointerEvent) => {
      if (!popover.current?.contains(e.target as Node) && !trigger.current?.contains(e.target as Node))
        setOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    return () => document.removeEventListener('pointerdown', dismiss)
  }, [open])
  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  return (
    <>
      <div className="section">
        <h2>控件</h2>
        {(import.meta.env.DEV || import.meta.env.VITE_STORYBOOK_URL) && (
          <a
            className="catalog"
            target="_blank"
            rel="noreferrer"
            href={import.meta.env.VITE_STORYBOOK_URL || 'http://127.0.0.1:6006/?path=/story/overview--library'}
          >
            Storybook ↗
          </a>
        )}
      </div>
      <div className="collection">
        <GlassSegmentedControl aria-label="周期" items={list} value={choice} onChange={choose} />
        <GlassSearchInput aria-label="搜索" placeholder="搜索" />
        <GlassSelect
          aria-label="选择周期"
          options={list}
          value={list.find((x) => x.value === choice)}
          isSearchable={false}
          menuPortalTarget={document.body}
          onChange={(v) => {
            if (v) choose(v.value)
          }}
        />
        <GlassSurface className="sample-switch">
          <span>自动播放</span>
          <GlassSwitch aria-label="自动播放" checked={enabled} onCheckedChange={setEnabled} />
        </GlassSurface>
        <GlassToolbar aria-label="控制面板">
          <button type="button" onClick={() => choose('daily')}>
            今日
          </button>
          <button
            type="button"
            ref={trigger}
            aria-expanded={open}
            aria-haspopup="dialog"
            onClick={() => setOpen(!open)}
          >
            更多
          </button>
          {open && (
            <GlassPopover ref={popover} aria-label="更多选项" onDismiss={close}>
              <GlassButton
                onClick={() => {
                  setEnabled(!enabled)
                  close()
                }}
              >
                {enabled ? '停止自动播放' : '启用自动播放'}
              </GlassButton>
            </GlassPopover>
          )}
        </GlassToolbar>
        <GlassButton onClick={() => setDialog(true)}>打开对话框</GlassButton>
        {dialog && (
          <GlassDialog title="播放设置" onClose={() => setDialog(false)}>
            <div style={{ display: 'grid', gap: 16 }}>
              <div className="sample-switch">
                <span>自动播放</span>
                <GlassSwitch aria-label="自动播放" checked={enabled} onCheckedChange={setEnabled} />
              </div>
              <GlassCheckbox defaultChecked>循环播放</GlassCheckbox>
              <Suspense fallback={<span>读取日期…</span>}>
                <RecordingDate label="起始日期" value={date} onChange={setDate} />
              </Suspense>
            </div>
          </GlassDialog>
        )}
      </div>
    </>
  )
}

export function Lab() {
  const [config, setConfig] = useState(material)
  const [running, play] = useState(false)
  const [mode, switchScene] = useState<string>('流彩')
  const [tab, select] = useState('live')
  const [visibility, setVisibility] = useState(document.visibilityState)
  const [stage, setStage] = useState('静止')
  const ref = useRef<GlassHandle>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const output = useRef<HTMLOutputElement>(null)
  const frame = useRef(0)
  useLayoutEffect(() => paintScene(canvas.current!, scene, mode, running), [mode, running])
  useEffect(() => {
    const hide = () => {
      setVisibility(document.visibilityState)
      if (document.hidden && frame.current) stop()
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      cancelAnimationFrame(frame.current)
      document.removeEventListener('visibilitychange', hide)
    }
  }, [])
  function stop() {
    cancelAnimationFrame(frame.current)
    frame.current = 0
    ref.current?.preview(null)
    setStage('静止')
  }
  function inspect() {
    if (frame.current) {
      stop()
      return
    }
    if (document.hidden) return
    setStage('按下')
    const begin = performance.now()
    const intervals: number[] = []
    const initialDraws = glassStats.draws,
      initialUploads = glassStats.uploads
    let previous = 0,
      phase = ''
    function sample(now: number) {
      if (document.hidden) {
        stop()
        return
      }
      const t = (now - begin) / 1000
      if (previous) intervals.push(now - previous)
      previous = now
      const keys = [
        [0, 1, '按下'],
        [0.55, 1, '慢拖'],
        [2.6, 1.5, '停留'],
        [4.6, 1.5, '快滑'],
        [4.86, 2.98, '反向'],
        [5.26, 0.05, '慢拖'],
        [6.2, 1.5, '停留'],
        [7.4, 1.5, '释放'],
      ] as const
      const i = keys.findIndex(([time]) => time > t)
      const prev = keys[i - 1] ?? keys[keys.length - 1]!
      const next = keys[i]
      if (phase !== prev[2]) {
        phase = prev[2]
        setStage(phase)
      }
      if (next) ref.current?.preview(prev[1] + ((next[1] - prev[1]) * (t - prev[0])) / (next[0] - prev[0]))
      else if (t < 8) ref.current?.preview(null)
      else {
        intervals.sort((a, b) => a - b)
        const p95 = intervals[Math.floor(intervals.length * 0.95)] ?? 0
        output.current!.value =
          Math.round((intervals.length + 1) / t) +
          ' FPS  ·  P95 ' +
          p95.toFixed(1) +
          ' ms  ·  WebGL2 × ' +
          glassStats.contexts +
          '  ·  ' +
          Math.round(glassStats.textureBytes / 1024) +
          ' KiB  ·  ' +
          (glassStats.draws - initialDraws) +
          ' 次绘制  ·  ' +
          (glassStats.uploads - initialUploads) +
          ' 次上传'
        stop()
        return
      }
      frame.current = requestAnimationFrame(sample)
    }
    frame.current = requestAnimationFrame(sample)
  }
  return (
    <GlassProvider theme="dark">
      <main className="bench">
        <header className="mast">
          <h1>
            <i />
            Liquid Glass
          </h1>
          <span>光学实验室</span>
        </header>
        <div className="stage">
          <canvas ref={canvas} aria-label={mode + '测试背景'} />
          <div
            className="specimen"
            onPointerDownCapture={() => {
              if (frame.current) stop()
            }}
          >
            <GlassProvider theme="dark" scene={scene} material={config}>
              <GlassTabBar aria-label="音乐导航" items={items} value={tab} ref={ref} onChange={select} />
            </GlassProvider>
          </div>
          <div className="stage-footer">
            <button type="button" disabled={mode === '纯色'} onClick={() => play(!running)}>
              {running ? <PauseIcon /> : <PlayIcon />}
              {running ? '暂停' : '动态背景'}
            </button>
            <button type="button" onClick={inspect}>
              <ForwardIcon />
              {stage === '静止' ? '滑动回放' : stage + ' · 停止'}
            </button>
          </div>
        </div>
        <div className="palette">
          {scenes.map((name, i) => (
            <button key={name} aria-pressed={mode === name} onClick={() => switchScene(name)}>
              <i data-id={i} />
              {name}
            </button>
          ))}
        </div>
        <div className="section">
          <h2>镜片参数</h2>
          <button onClick={() => setConfig(material)}>
            <ArrowPathIcon />
            复原
          </button>
        </div>
        <div className="tuning">
          {params.map(([key, label, min, max, step]) => (
            <label key={key}>
              {label}
              <output>{config[key].toFixed(step === 1 ? 0 : step === 0.001 ? 3 : 2)}</output>
              <GlassSlider
                aria-label={label}
                min={min}
                max={max}
                step={step}
                value={config[key]}
                onValueChange={(value) => setConfig({ ...config, [key]: value })}
              />
            </label>
          ))}
        </div>
        <div className="meter">
          {visibility === 'hidden' && <span>页面处于后台，绘制已暂停</span>}
          <output ref={output} hidden={visibility === 'hidden'} />
        </div>
        <GlassProvider theme="dark" material={config}>
          <Collection />
        </GlassProvider>
      </main>
    </GlassProvider>
  )
}
