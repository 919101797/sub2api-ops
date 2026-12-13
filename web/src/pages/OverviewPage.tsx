import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import type { DashboardResponse, JobRuntime } from '@shared/contracts'
import { ConfirmDialog } from '@/components/Dialog'
import { OverviewWindow } from '@/components/OverviewWindow'
import { QuotaBoard, QuotaFocus } from '@/components/QuotaBoard'
import { AccountLink } from '@/components/AccountLink'
import { Button, ButtonLink, StatusPill } from '@/components/ui'
import { api } from '@/lib/api'
import { dateTime, relativeTime } from '@/lib/format'

function jobTone(job: JobRuntime) {
  return job.health === 'degraded'
    ? 'danger'
    : job.running
      ? 'warning'
      : job.health === 'healthy'
        ? 'healthy'
        : 'neutral'
}
function jobLabel(job: JobRuntime) {
  return job.health === 'degraded'
    ? '需要关注'
    : job.running
      ? '执行中'
      : job.health === 'healthy'
        ? '运行正常'
        : '等待运行'
}
export function OverviewPage({ dashboard }: { dashboard: DashboardResponse }) {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const refresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    setRefreshError('')
    try {
      await queryClient.fetchQuery({ queryKey: ['dashboard'], queryFn: api.dashboard, staleTime: 0 })
    } catch (error) {
      setRefreshError(error instanceof Error ? error.message : '刷新失败，请重试')
    } finally {
      setRefreshing(false)
    }
  }
  const [check, setCheck] = useState<Parameters<typeof api.confirmReset>[0] | null>(null)
  const confirm = useMutation({
    mutationFn: api.confirmReset,
    onSuccess: () => {
      setCheck(null)
      setNotice('核对结果已记录，下轮重置同步将继续处理。')
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
  const run = useMutation({
    mutationFn: api.run,
    onMutate: () => setNotice(''),
    onSuccess: (result, kind) => {
      setNotice(
        result.accepted
          ? `${kind === 'reset' ? '周期重置' : '容量同步'}任务已接受，可在活动中查看执行结果。`
          : '任务正在运行，请稍后查看结果。',
      )
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })
  const generated = dateTime(dashboard.generatedAt)
  const accounts = dashboard.accounts
  const sorted = [...accounts].sort((a, b) => (b.capacity?.usedPercent ?? -1) - (a.capacity?.usedPercent ?? -1))
  const healthyJobs = dashboard.jobs.filter((job) => job.health === 'healthy').length
  const resetRunning = dashboard.jobs.some((job) => job.kind === 'reset' && job.running)
  return (
    <div className="overview">
      <h1 className="sr-only">运维总览</h1>
      {refreshError && (
        <p className="form-error" role="alert">
          {refreshError}
        </p>
      )}
      {accounts.map((account) => {
        const pending = account.reset.pendingEvent
        const subscriptionId = pending?.inFlight
        if (!pending || subscriptionId === undefined || resetRunning) return null
        return (
          <div key={account.key} className="form-error reset-check" role="alert">
            <p>
              {account.label} 的订阅 {subscriptionId} 重置结果未知。请先核对上游记录，无法确认时保持暂停。
            </p>
            {(['completed', 'retry'] as const).map((decision) => (
              <Button
                key={decision}
                variant="secondary"
                onClick={() => {
                  confirm.reset()
                  setCheck({ key: account.key, eventId: pending.id, subscriptionId, decision })
                }}
              >
                {decision === 'completed' ? '已执行' : '未执行'}
              </Button>
            ))}
          </div>
        )
      })}
      {check && (
        <ConfirmDialog
          title="核对上游重置结果"
          message={
            '订阅 ' +
            check.subscriptionId +
            (check.decision === 'completed'
              ? ' 已在上游完成重置，后续将跳过该订阅。'
              : ' 确定未执行重置。下轮将清零该订阅周用量。')
          }
          confirmLabel="确认核对结果"
          busy={confirm.isPending}
          onClose={() => setCheck(null)}
          {...(confirm.error ? { error: confirm.error.message } : {})}
          onConfirm={() => confirm.mutate(check)}
        />
      )}
      <QuotaFocus accounts={sorted} />
      <OverviewWindow
        tools={
          <>
            <StatusPill tone={dashboard.service.health === 'healthy' ? 'healthy' : 'danger'}>
              <span>{dashboard.service.health === 'healthy' ? '自动化正常' : '自动化降级'}</span>
              <span aria-label="正常任务">{healthyJobs} / {dashboard.jobs.length}</span>
            </StatusPill>
            <span className="sync-stamp">
              <span className="sr-only">数据生成于 </span>
              <time dateTime={dashboard.generatedAt} title={generated}>
                <span>{generated.slice(0, -8)}</span>{generated.slice(-8)}
              </time>
            </span>
            <Button variant="secondary" aria-label="刷新数据" title="刷新数据" busy={refreshing} onClick={() => void refresh()}>
              {!refreshing && '刷新'}
            </Button>
          </>
        }
        feedback={
          <>
            {notice && (
              <p className="job-notice" role="status">
                {notice}
              </p>
            )}
            {run.error && (
              <p className="inline-error" role="alert">
                {run.error.message}
              </p>
            )}
          </>
        }
        quota={<QuotaBoard accounts={sorted} />}
        jobs={<SyncJobs dashboard={dashboard} pending={run.isPending ? run.variables : undefined} execute={run.mutate} />}
        events={<RecentEvents events={dashboard.events} />}
        links={<AccountLinks dashboard={dashboard} />}
      />
      <footer className="workspace-footnote">
        <span>Sub2API Ops · v{dashboard.service.version}</span>
        <span>服务启动于 {dateTime(dashboard.service.startedAt)}</span>
      </footer>
    </div>
  )
}

type ManualTask = Parameters<typeof api.run>[0]

function SyncJobs({
  dashboard,
  pending,
  execute,
}: {
  dashboard: DashboardResponse
  pending: ManualTask | undefined
  execute: (kind: ManualTask) => void
}) {
  return (
    <section className="jobs-panel" aria-label="同步任务">
      <header className="panel-heading">
        <h2>自动化任务</h2>
        <Link to="/settings" className="text-link">
          系统设置
        </Link>
      </header>
      {dashboard.jobs.map((job) => (
        <article key={job.kind} className="job-row">
          <div>
            <h3>
              {job.kind === 'reset' ? '周期重置同步' : job.kind === 'capacity' ? '动态容量同步' : '用户峰谷校准'}
            </h3>
            <small>
              每{' '}
              {job.kind === 'reset'
                ? dashboard.config.resetSync.intervalSeconds
                : job.kind === 'capacity'
                  ? dashboard.config.capacitySync.intervalSeconds
                  : 60}{' '}
              秒检查
            </small>
          </div>
          <div>
            <StatusPill tone={jobTone(job)}>{jobLabel(job)}</StatusPill>
            <small>
              {job.lastSuccessAt ? (
                <time title={dateTime(job.lastSuccessAt)}>上次成功 {relativeTime(job.lastSuccessAt)}</time>
              ) : (
                '暂无成功记录'
              )}
              {job.nextRunAt && (
                <>
                  {' '}
                  · 下次 <time title={dateTime(job.nextRunAt)}>{dateTime(job.nextRunAt).slice(-8)}</time>
                </>
              )}
            </small>
          </div>
          {job.kind !== 'concurrency' && (
            <Button
              variant="secondary"
              busy={pending === job.kind}
              disabled={job.running || pending !== undefined}
              onClick={() => job.kind !== 'concurrency' && execute(job.kind)}
            >
              立即执行
            </Button>
          )}
          {job.health === 'degraded' && <p role="alert">{job.message}</p>}
        </article>
      ))}
      {!dashboard.jobs.length && <p className="quiet-empty">暂无同步任务</p>}
    </section>
  )
}

function RecentEvents({ events }: Pick<DashboardResponse, 'events'>) {
  return (
    <section className="recent-panel">
      <header className="panel-heading">
        <h2>最新记录</h2>
        <Link className="text-link" to="/activity">
          全部活动
        </Link>
      </header>
      <ol>
        {events.slice(0, 4).map((event) => (
          <li key={event.id}>
            <span className={`recent-dot recent-dot--${event.severity}`}>
              <span className="sr-only">
                {{ success: '成功', error: '失败', warning: '警告', info: '信息' }[event.severity]}
              </span>
            </span>
            <div>
              <strong>{event.summary}</strong>
              <time title={dateTime(event.createdAt)}>{relativeTime(event.createdAt)}</time>
            </div>
          </li>
        ))}
      </ol>
      {!events.length && (
        <div className="empty-state">
          <span>暂无活动</span>
        </div>
      )}
    </section>
  )
}

function AccountLinks({ dashboard }: { dashboard: DashboardResponse }) {
  const { accounts } = dashboard
  const links = new Map(dashboard.infrastructure.map((item) => [item.accountKey, item]))
  const online = dashboard.infrastructure.filter((item) => item.proxy?.status === 'active').length
  return (
    <>
      <div className="section-heading">
        <h2>{accounts.length && !links.size ? '等待家宽信息' : online + ' 个家宽出口在线'}</h2>
        <Link className="text-link" to="/accounts">
          管理账号
        </Link>
      </div>
      <section className="account-links" aria-label="OpenAI 账号与家宽关联">
        {accounts.map((account) => {
          const infrastructure = links.get(account.key)
          return <AccountLink key={account.key} account={account} {...(infrastructure ? { infrastructure } : {})} />
        })}
        {!accounts.length && (
          <div className="panel empty-state">
            <strong>暂无受管账号</strong>
            <ButtonLink to="/settings">
              添加账号
            </ButtonLink>
          </div>
        )}
      </section>
    </>
  )
}
