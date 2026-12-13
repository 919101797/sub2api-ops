import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { AccountInfrastructure, AccountRuntime } from '@shared/contracts'
import { AccountAnalyticsPanel } from './AccountAnalyticsPanel'
import { ResetCyclePanel } from './ResetCyclePanel'
import { StatusPill } from './ui'
import { QuotaMeter } from './QuotaMeter'
import { Disclosure } from './Disclosure'
import { currency, percent } from '@/lib/format'

export function AccountLink({
  account,
  infrastructure,
}: {
  account: AccountRuntime
  infrastructure?: AccountInfrastructure
}) {
  const [expanded, setExpanded] = useState(false)
  const capacity = account.capacity
  const proxy = infrastructure?.proxy
  const proxyName = !infrastructure
    ? '等待家宽信息'
    : infrastructure.error
      ? '家宽查询失败'
      : (proxy?.name ?? '未绑定家宽')
  const linkStatus = !infrastructure
    ? '查询中'
    : infrastructure.error
      ? '查询失败'
      : proxy?.status === 'active'
        ? '出口在线'
        : (proxy?.status ?? '未配置')
  const panelId = `account-details-${account.key}`
  return (
    <article className={`account-link${expanded ? ' is-expanded' : ''}`}>
      <button
        type="button"
        className="account-link__row"
        aria-label={`${expanded ? '收起' : '展开'} ${account.label} 的周期与用量`}
        aria-expanded={expanded}
        aria-controls={panelId}
        aria-describedby={`${panelId}-usage`}
        onClick={() => setExpanded(!expanded)}
      >
        <span className="account-link__identity">
          <span>
            <strong>{account.label}</strong>
            <small>{account.email}</small>
          </span>
        </span>
        <span className="account-link__proxy">
          <span>
            <strong>{proxyName}</strong>
            {infrastructure?.error ? (
              <small>{infrastructure.error}</small>
            ) : (
              proxy && (
                <small>
                  {proxy.protocol} · {proxy.endpoint}
                </small>
              )
            )}
          </span>
        </span>
        <span className="account-link__quota" id={`${panelId}-usage`}>
          <small>周限 / 每份容量</small>
          <strong>
            {percent(capacity?.usedPercent)}
            <i> / </i>
            {currency(capacity?.perShareCapacityUsd)}
          </strong>
          {capacity && <QuotaMeter label={account.label} used={capacity.usedPercent} />}
        </span>
        <StatusPill
          tone={
            account.lastError || infrastructure?.error ? 'danger' : proxy?.status === 'active' ? 'healthy' : 'neutral'
          }
        >
          {account.lastError ? '账号异常' : linkStatus}
        </StatusPill>
        <ChevronDown size={17} className="account-link__chevron" aria-hidden="true" />
      </button>
      {account.lastError && (
        <p className="account-link__error" role="alert">
          {account.lastError}
        </p>
      )}
      <Disclosure open={expanded} id={panelId}>
        <div className="account-link__allocations">
          <span>
            订阅分组
          </span>
          {(capacity?.groups ?? []).map((group) => (
            <span className="allocation-chip" key={group.groupId}>
              #{group.groupId} {group.name}
              <b>{currency(group.targetLimitUsd)}</b>
            </span>
          ))}
          {!capacity?.groups.length && <small>等待首次容量同步</small>}
        </div>
        <ResetCyclePanel account={account} />
        <AccountAnalyticsPanel account={account} />
      </Disclosure>
    </article>
  )
}
