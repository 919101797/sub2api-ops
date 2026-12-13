import { GlassLayer } from '@liquid-glass/react'
import { useCallback, useMemo, useState } from 'react'
import type { ResourcePoint } from '@shared/resources'
import { useQuery } from '@tanstack/react-query'
import { ChoiceMenu } from '@/components/OpsSelect'
import { SelectionRail } from '@/components/SelectionRail'
import { ResourceTrend } from '@/components/ResourceTrend'
import { api } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { Button, GlassInput, ErrorPanel, PageHeading, StatusPill } from '@/components/ui'
import { RuntimeSettingsPanel } from '@/components/RuntimeSettingsPanel'
import './ResourcesPage.css'

const availableMemory = (point: ResourcePoint) => point.availableBytes
const diskLatency = (point: ResourcePoint) => point.diskAwaitMs
const swapRate = (point: ResourcePoint) =>
  point.swapInBytesPerSecond === null && point.swapOutBytesPerSecond === null
    ? null
    : Math.max(point.swapInBytesPerSecond ?? 0, point.swapOutBytesPerSecond ?? 0)

const mib = (value: number) => `${(value / 1048576).toFixed(1)} MiB`
const nullable = (value: number | null | undefined, format = mib) =>
  value === null || value === undefined ? '—' : format(value)
function localDate(value: Date) {
  return new Date(value.getTime() - value.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
export function ResourcesPage() {
  const [parameters, setParameters] = useState(false)
  const [hours, setHours] = useState(1)
  const [fixed, setFixed] = useState<{ start: string; end: string } | null>(null)
  const [start, setStart] = useState(localDate(new Date(Date.now() - 3600000)))
  const [end, setEnd] = useState(localDate(new Date()))
  const [formError, setFormError] = useState('')
  const [container, setContainer] = useState('sub2api')
  const query = useQuery({
    queryKey: ['resources', hours, fixed],
    queryFn: () => {
      const until = fixed?.end ?? new Date().toISOString()
      return api.resources(fixed?.start ?? new Date(Date.parse(until) - hours * 3600000).toISOString(), until)
    },
    refetchInterval: fixed ? false : 15000,
    refetchIntervalInBackground: false,
  })
  const data = query.data
  const latest = data?.latest
  const points = data?.points ?? []
  const choosePeriod = (period: number) => {
    const until = new Date()
    setHours(period)
    setFixed(null)
    setStart(localDate(new Date(until.getTime() - period * 3600000)))
    setEnd(localDate(until))
    setFormError('')
  }
  const submit = () => {
    if (!start || !end || Date.parse(start) >= Date.parse(end) || Date.parse(end) - Date.parse(start) > 7 * 86400000) {
      setFormError('请选择不超过七天且开始早于结束的时间')
      return
    }
    setFormError('')
    setFixed({ start: new Date(start).toISOString(), end: new Date(end).toISOString() })
  }
  const { names, peaks } = useMemo(() => {
    const peaks = new Map<string, number>()
    for (const point of data?.points ?? []) {
      for (const [name, bytes] of Object.entries(point.containers)) {
        peaks.set(name, Math.max(peaks.get(name) ?? 0, bytes))
      }
    }
    return { names: [...peaks.keys()].sort(), peaks }
  }, [data?.points])
  const workingSet = useCallback((point: ResourcePoint) => point.containers[container] ?? null, [container])
  const latencies =
    latest?.disks.flatMap((disk) => [disk.readAwaitMs, disk.writeAwaitMs]).filter((n): n is number => n !== null) ?? []
  const awaitMs = latencies.length ? Math.max(...latencies) : null
  return (
    <>
      <PageHeading
        title="资源监控"
        controls={
          <SelectionRail
            name="资源时间范围"
            className="resource-presets"
            value={fixed ? null : String(hours)}
            items={[1, 6, 24, 168].map((n) => ({ value: String(n), label: n === 168 ? '7 天' : `${n} 小时` }))}
            onChange={(value) => choosePeriod(Number(value))}
          />
        }
        actions={
          <>
            <Button
              variant="secondary"
              aria-expanded={parameters}
              aria-controls="runtime-parameters"
              onClick={() => setParameters((value) => !value)}
            >
              运行参数
            </Button>
            <Button variant="secondary" busy={query.isFetching} onClick={() => void query.refetch()}>
              刷新数据
            </Button>
          </>
        }
      />
      <div className="workspace-sheet resources-page">
        <GlassLayer edge />
        <div id="runtime-parameters" hidden={!parameters}>
          <RuntimeSettingsPanel active={parameters} />
        </div>
        <div className="sampling-status">
          <StatusPill tone={data && !data.stale ? 'healthy' : 'warning'}>
            {data && !data.stale ? '独立采样运行中' : '等待有效采样'}
          </StatusPill>
          {data && (
            <span>
              {data.sampleIntervalSeconds} 秒采样 · 保留 {data.retentionDays} 天
            </span>
          )}
        </div>
        {query.error && <ErrorPanel message={query.error.message} onRetry={() => void query.refetch()} />}
        {data?.stale && (
          <p className="form-error" role="alert">
            采样中断：最近 45 秒没有新记录，请检查宿主机采样服务。
          </p>
        )}
        <section className="resource-metrics" aria-label="当前宿主机资源">
          <article className="metric-card">
            <div className="metric-label">可用内存 · MemAvailable</div>
            <strong className="metric-value">{nullable(latest?.host.availableBytes)}</strong>
            <footer>整机 {nullable(latest?.host.totalBytes)} · 含可回收缓存</footer>
          </article>
          <article className="metric-card">
            <div className="metric-label">Swap 已使用</div>
            <strong className="metric-value">{nullable(latest?.host.swapUsedBytes)}</strong>
            <footer>
              换入 {nullable(latest?.host.swapInBytesPerSecond)} /s · 换出 {nullable(latest?.host.swapOutBytesPerSecond)}{' '}
              /s
            </footer>
          </article>
          <article className="metric-card">
            <div className="metric-label">磁盘读写平均延迟 · 最大设备</div>
            <strong className="metric-value">{nullable(awaitMs, (n) => `${n.toFixed(1)} ms`)}</strong>
            <footer>最近采样 {latest ? dateTime(latest.at) : '—'}</footer>
          </article>
        </section>
        <div className="resource-toolbar">
          <label>
            开始时间
            <GlassInput aria-label="开始时间" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            结束时间
            <GlassInput aria-label="结束时间" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
          </label>
          <Button variant="secondary" onClick={submit}>
            查询历史
          </Button>
        </div>
        {formError && (
          <p className="form-error" role="alert">
            {formError}
          </p>
        )}
        <p className="resource-caption">
          {data ? `${data.sampleCount.toLocaleString()} 个样本 · ${data.bucketSeconds} 秒一组` : '读取记录中…'}。
          {data?.firstRecordedAt ? `记录始于 ${dateTime(data.firstRecordedAt)}。` : ''}
        </p>
        {data && points.length === 0 && <p className="resource-empty">此时段暂无采样记录</p>}
        {points.some((point) => point.gap) && (
          <p className="form-error" role="status">
            所选时间段存在重启或采样断档，曲线已断开。
          </p>
        )}
        {points.length > 0 && (
          <div className="resource-charts">
            <ResourceTrend minimum title="可用内存" points={points} value={availableMemory} format={mib} />
            <ResourceTrend
              title={container}
              control={
                <label className="resource-container-select">
                  容器工作集
                  <ChoiceMenu
                    className="resource-container-menu"
                    name="查看容器曲线"
                    value={container}
                    onChange={setContainer}
                    options={[...new Set([container, ...names])].map(name => ({ label: name, value: name }))}
                  />
                </label>
              }
              points={points}
              value={workingSet}
              format={mib}
            />
            <ResourceTrend
              title="Swap 换入与换出 · 最大速率"
              points={points}
              value={swapRate}
              format={(n) => `${mib(n)}/s`}
            />
            <ResourceTrend
              title="磁盘读写平均延迟"
              points={points}
              value={diskLatency}
              format={(n) => `${n.toFixed(1)} ms`}
            />
          </div>
        )}
        <section className="resource-table" aria-label="各容器内存">
          <h2>内存去向</h2>
          <details className="metric-notes">
            <summary>统计口径</summary>
            <p>当前值取最新采样，曲线和峰值按所选时段统计。工作集扣除可回收的非活跃文件缓存，总内存包含缓存。触限次数不能单独判定 OOM。</p>
          </details>
          <div className="resource-table__scroll" data-no-swipe tabIndex={0}>
            <table>
              <thead>
                <tr>
                  {['容器', '当前工作集', '区间峰值', '当前总内存', 'RSS', '缓存', 'Swap', '内存上限', '触限计数'].map(
                    (name) => (
                      <th key={name}>{name}</th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {latest?.containers.map((c) => (
                  <tr key={c.id}>
                    <th>{c.name}</th>
                    <td>{mib(c.workingSetBytes)}</td>
                    <td>{nullable(peaks.get(c.name))}</td>
                    <td>{mib(c.usedBytes)}</td>
                    <td>{mib(c.rssBytes)}</td>
                    <td>{mib(c.cacheBytes)}</td>
                    <td>{mib(c.swapBytes)}</td>
                    <td>{c.limitBytes === null ? '未设置' : mib(c.limitBytes)}</td>
                    <td>{c.failCount.toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="resource-table" aria-label="各磁盘延迟">
          <h2>磁盘状态</h2>
          <div className="resource-table__scroll" data-no-swipe tabIndex={0}>
            <table>
              <thead>
                <tr>
                  <th>设备</th>
                  <th>读平均延迟</th>
                  <th>写平均延迟</th>
                  <th>繁忙比例</th>
                </tr>
              </thead>
              <tbody>
                {latest?.disks.map((disk) => (
                  <tr key={disk.device}>
                    <th>{disk.device}</th>
                    <td>{nullable(disk.readAwaitMs, (n) => `${n.toFixed(2)} ms`)}</td>
                    <td>{nullable(disk.writeAwaitMs, (n) => `${n.toFixed(2)} ms`)}</td>
                    <td>{nullable(disk.busyPercent, (n) => `${n.toFixed(1)}%`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  )
}
