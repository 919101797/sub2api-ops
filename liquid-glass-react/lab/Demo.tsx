import { useState } from 'react'
import {
  GlassButton, GlassCard, GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogTrigger,
  GlassInput, GlassSelect, GlassSurfaceProvider, GlassTabs, Switch, type GlassSurface,
} from '../src'

export function Demo({ surface = 'hybrid' }: { surface?: GlassSurface }) {
  const [mode, setMode] = useState('day')
  const [enabled, setEnabled] = useState(false)
  const [dark, setDark] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [open, setOpen] = useState(false)
  return (
    <main className="demo" data-theme={dark ? 'dark' : 'light'}>
      <GlassSurfaceProvider surface={surface}>
        <GlassCard className="demo-panel">
          <header><strong>Liquid Glass UI</strong>
            <Switch label="深色" checked={dark} onChange={setDark} />
          </header>
          <GlassTabs aria-label="统计周期" value={mode} onValueChange={setMode} options={[
            { value: 'day', label: '今天' }, { value: 'week', label: '近 7 天' }, { value: 'month', label: '近 30 天' },
          ]} />
          <GlassInput className="w-full" aria-label="筛选账号" placeholder="筛选账号" clearLabel="清空筛选"
            value={keyword} onValueChange={setKeyword} />
          <GlassSelect label="任务状态" options={[{ value: 'any', label: '全部' }, { value: 'failure', label: '异常' }]} defaultValue="any" />
          <Switch label="自动刷新" checked={enabled} onChange={setEnabled} />
          <GlassDialog open={open} onOpenChange={setOpen}>
            <GlassDialogTrigger>预览</GlassDialogTrigger>
            <GlassDialogContent>
              <GlassDialogTitle>筛选条件</GlassDialogTitle>
              <p>{keyword || '全部账号'} · {enabled ? '自动刷新' : '手动刷新'}</p>
              <GlassButton onClick={() => setOpen(false)}>关闭</GlassButton>
            </GlassDialogContent>
          </GlassDialog>
        </GlassCard>
      </GlassSurfaceProvider>
    </main>
  )
}
