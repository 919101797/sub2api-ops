import { GlassLayer } from '@liquid-glass/react'
import { ChoiceMenu } from '@/components/OpsSelect'
import { SelectionRail } from '../components/SelectionRail'
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { AuditEvent, DashboardResponse } from '@shared/contracts'
import { Disclosure } from '@/components/Disclosure'
import { Button, PageHeading, GlassInput, StatusPill } from '@/components/ui'
import { dateTime } from '@/lib/format'

const categoryLabels: Record<AuditEvent['category'], string> = {
  system: '系统',
  auth: '身份验证',
  reset: '周期重置',
  capacity: '容量同步',
  concurrency: '峰谷策略',
  configuration: '配置变更',
  prompt_audit: '提示词审计',
}
function EventRow({ event }: { event: AuditEvent }) {
  const [open, setOpen] = useState(false)
  return (
    <li className="event-row">
      <div className="event-copy">
        <div>
          <StatusPill
            tone={
              event.severity === 'error'
                ? 'danger'
                : event.severity === 'warning'
                  ? 'warning'
                  : event.severity === 'success'
                    ? 'healthy'
                    : 'neutral'
            }
          >
            {categoryLabels[event.category]}
            <span className="sr-only">
              {{ error: '失败', warning: '警告', success: '成功', info: '信息' }[event.severity]}
            </span>
          </StatusPill>
          <time>{dateTime(event.createdAt)}</time>
        </div>
        <strong>{event.summary}</strong>
        {event.accountKey && <span className="event-account">账号 · {event.accountKey}</span>}
        {event.details && (
          <>
            <Button
              variant="quiet"
              className="evidence-toggle"
              aria-expanded={open}
              aria-controls={`event-${event.id}`}
              onClick={() => setOpen(!open)}
            >
              决策证据 <ChevronDown size={14} />
            </Button>
            <Disclosure open={open} id={`event-${event.id}`}>
              <pre>{JSON.stringify(event.details, null, 2)}</pre>
            </Disclosure>
          </>
        )}
      </div>
    </li>
  )
}
export function ActivityPage({ dashboard }: { dashboard: DashboardResponse }) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('all')
  const [severity, setSeverity] = useState('all')
  const matching = dashboard.events.filter(
    (event) =>
      (category === 'all' || event.category === category) &&
      `${event.summary} ${event.accountKey ?? ''} ${categoryLabels[event.category]}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  )
  const groups = [
    { key: 'all', label: '全部活动', events: matching },
    { key: 'success', label: '执行成功', events: matching.filter((item) => item.severity === 'success') },
    {
      key: 'attention',
      label: '需要关注',
      events: matching.filter((item) => item.severity === 'error' || item.severity === 'warning'),
    },
  ]
  const events = groups.find((group) => group.key === severity)!.events
  return (
    <>
      <PageHeading
        title="自动化活动"
        controls={
          <SelectionRail
            className="activity-tabs"
            name="活动级别"
            value={severity}
            onChange={setSeverity}
            items={groups.map(({ key, label, events }) => ({
              value: key,
              label: <>{label}<b aria-hidden="true">{events.length}</b></>,
            }))}
          />
        }
        actions={<span className="record-limit">最多保留 500 条</span>}
      />
      <div className="workspace-sheet">
        <GlassLayer edge />
        <div className="module-toolbar activity-toolbar">
          <GlassInput search className="filter-search"
            aria-label="搜索活动"
            placeholder="搜索活动或账号"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <ChoiceMenu
            className="activity-filters"
            name="活动类别"
            value={category}
            onChange={setCategory}
            options={[
              { value: 'all', label: '全部类别' },
              ...Object.entries(categoryLabels).map(([value, label]) => ({ value, label })),
            ]}
          />
        </div>
        <section className="timeline-frame" aria-label="活动记录">
          <ol className="event-list">
            {events.map((event) => (
              <EventRow event={event} key={event.id} />
            ))}
          </ol>
          {!events.length && (
            <div className="empty-state">
              <strong>{dashboard.events.length ? '没有匹配的活动' : '等待第一条活动'}</strong>
              {dashboard.events.length > 0 && (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearch('')
                    setCategory('all')
                    setSeverity('all')
                  }}
                >
                  清空筛选
                </Button>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  )
}
