import { GlassLayer } from '@liquid-glass/react'
import { useId, useState } from 'react'
import type { AccountConfig, AccountInfrastructure, AccountRuntime } from '@shared/contracts'
import { dateTime, percent } from '@/lib/format'
import { AccountAllocation } from './AccountAllocation'
import { AccountAnalyticsPanel } from './AccountAnalyticsPanel'
import { ResetCyclePanel } from './ResetCyclePanel'
import { SelectionRail } from './SelectionRail'
import { StatusPill } from './ui'

const tabs = [
  { value: 'allocation', label: '订阅分配' },
  { value: 'cycles', label: '重置周期' },
  { value: 'analytics', label: '用量分析' },
] as const

interface DetailProps {
  account: AccountRuntime
  config: AccountConfig | undefined
  infrastructure: AccountInfrastructure | undefined
  showEmail: boolean
}

function WeeklyDial({ used }: { used: number | undefined }) {
  const id = useId()
  const progress = Math.min(100, Math.max(0, used ?? 0))
  const tone = progress >= 85 ? 'danger' : progress >= 70 ? 'warning' : 'normal'
  return (
    <div className={`weekly-dial weekly-dial--${tone}`}>
      {used !== undefined && (
        <svg viewBox="0 0 144 144" aria-hidden="true" fill="none" strokeWidth="7">
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
              <stop stopColor="var(--dial)" />
              <stop offset=".54" stopColor="var(--dial-light)" />
              <stop offset="1" stopColor="var(--dial)" />
            </linearGradient>
          </defs>
          <circle cx="72" cy="72" r="52" pathLength="120" stroke="currentColor" strokeOpacity=".38"
            strokeWidth="3.5" strokeDasharray=".28 1.72" />
          <circle cx="72" cy="72" r="63" stroke="var(--track)" />
          {progress > 0 && (
            <g transform="rotate(-90 72 72)">
              <circle className="weekly-dial__arc" cx="72" cy="72" r="63" stroke={`url(#${id})`}
                pathLength="100" strokeLinecap="round" strokeDasharray="100" strokeDashoffset={100 - progress} />
              <circle cx="135" cy="72" r="2.2" fill="white" transform={`rotate(${progress * 3.6} 72 72)`} />
            </g>
          )}
        </svg>
      )}
      <strong>{percent(used)}</strong>
      <small>{used === undefined ? '等待样本' : '周限已用'}</small>
    </div>
  )
}

function SyncStatus({ account, enabled }: { account: AccountRuntime; enabled: boolean }) {
  if (!enabled) return <StatusPill tone="neutral">已停用</StatusPill>
  if (account.lastError || account.capacity?.status === 'failed') return <StatusPill tone="danger">同步异常</StatusPill>
  if (!account.capacity) return <StatusPill tone="warning">待首次同步</StatusPill>
  if (account.capacity.status === 'insufficient-sample') return <StatusPill tone="warning">样本不足</StatusPill>
  return <StatusPill tone="healthy">已同步</StatusPill>
}

function Connection({ link }: { link: AccountInfrastructure | undefined }) {
  if (!link) return <span>等待家宽信息</span>
  if (link.error) return <span className="account-error" role="alert">{link.error}</span>
  if (!link.proxy) return <span>未绑定家宽</span>
  const { name, protocol, endpoint, status } = link.proxy
  return (
    <div className="account-connection">
      <span>{name}</span>
      <StatusPill tone={status === 'active' ? 'healthy' : 'neutral'}>{status === 'active' ? '出口在线' : status}</StatusPill>
      <small>{protocol} · {endpoint}</small>
    </div>
  )
}

export function AccountDetail({ account, config, infrastructure, showEmail }: DetailProps) {
  const [panel, setPanel] = useState<typeof tabs[number]['value']>('allocation')
  const capacity = account.capacity
  return (
    <article className="account-detail" aria-labelledby="account-title">
      <GlassLayer edge />
      <header className="account-profile">
        <div className="account-profile__info">
          <div className="account-profile__name">
            <h2 id="account-title">{account.label}</h2>
            <SyncStatus account={account} enabled={!!config?.enabled} />
          </div>
          {showEmail && <span><span>{account.email}</span> · #{account.accountId ?? '待解析'}</span>}
          <div className="account-reset">
            <span>周期重置</span>
            <strong>{dateTime(capacity?.resetAt ?? account.reset.observation?.resetAt)}</strong>
          </div>
        </div>
        <WeeklyDial used={capacity?.usedPercent} />
      </header>
      {account.lastError && <p className="account-error" role="alert">{account.lastError}</p>}
      <SelectionRail
        name="账号详情"
        className="account-tabs"
        panelPrefix="account"
        items={tabs}
        value={panel}
        onChange={setPanel}
      />
      {tabs.map(({ value }) => (
        <div
          key={value}
          role="tabpanel"
          tabIndex={0}
          id={`account-panel-${value}`}
          aria-labelledby={`account-tab-${value}`}
          hidden={panel !== value}
        >
          {panel === value && (
            value === 'allocation' ? <AccountAllocation account={account} config={config} />
              : value === 'cycles' ? <ResetCyclePanel account={account} />
                : <AccountAnalyticsPanel account={account} />
          )}
        </div>
      ))}
      <footer><Connection link={infrastructure} /></footer>
    </article>
  )
}
