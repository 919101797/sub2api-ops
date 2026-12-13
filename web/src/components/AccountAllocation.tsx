import type { AccountConfig, AccountRuntime, CapacityRuntime } from '@shared/contracts'
import { currency, dateTime } from '@/lib/format'
import { StatusPill } from './ui'

interface AllocationProps {
  account: AccountRuntime
  config: AccountConfig | undefined
}

function Redistribution({ account, config }: AllocationProps) {
  const record = account.redistribution
  if (!config?.redistributionEnabled && !record) return <StatusPill tone="neutral">再均分已关闭</StatusPill>
  const active = config?.enabled && config.redistributionEnabled
  return (
    <section className="account-redistribution" aria-label={account.label + '的余量再均分'}>
      <StatusPill tone={!active ? 'neutral' : record?.status === 'failed' ? 'danger' : 'healthy'}>
        {!config?.redistributionEnabled ? '再均分已关闭' : active ? '再均分已开启' : '再均分已暂停'}
      </StatusPill>
      <p>{!config?.enabled ? '账号自动化已停用，暂停追加。' : record?.message ?? '等待首次检查可分配余量'}</p>
      {record && (
        <dl>
          <div><dt>本周期已完成</dt><dd>{record.rounds} 轮</dd></div>
          <div><dt>每份累计追加</dt><dd>{currency(record.totalAddedPerShareUsd)}</dd></div>
          <div><dt>扣除预留后估算余量</dt><dd>{currency(record.remainingUsd)}</dd></div>
          <div><dt>待追加估算额度</dt><dd>{currency(record.unallocatedUsd)}</dd></div>
          <div><dt>最近追加</dt><dd>{dateTime(record.lastAppliedAt)}</dd></div>
        </dl>
      )}
      <small>先扣除预留、已用成本和成员未用额度，只追加实际空余部分。已发额度不回收，账号重置后自动关闭。</small>
    </section>
  )
}

function GroupLimits({ capacity }: { capacity: CapacityRuntime | undefined }) {
  if (!capacity?.groups.length) return <p className="quiet-empty">{capacity?.message || '等待首次分组同步快照'}</p>
  return (
    <table className="group-limits" aria-label="分组周限">
      <thead>
        <tr><th>分组</th><th>原周限</th><th>目标周限</th><th>状态</th></tr>
      </thead>
      {capacity.groups.map((group) => (
        <tbody key={group.groupId}>
          <tr>
            <th scope="row">
              <strong>{group.name}</strong>
              <small>#{group.groupId} · 倍率 {group.rateMultiplier}</small>
            </th>
            <td>{currency(group.currentLimitUsd)}</td>
            <td><strong>{currency(group.targetLimitUsd)}</strong></td>
            <td>
              <StatusPill tone={group.status === 'failed' ? 'danger' : group.updated ? 'healthy' : 'neutral'}>
                {group.status === 'failed' ? '写入失败' : group.updated ? '已更新' : '未变化'}
              </StatusPill>
            </td>
          </tr>
          {group.error && <tr><td colSpan={4} className="account-error" role="alert">{group.error}</td></tr>}
        </tbody>
      ))}
    </table>
  )
}

export function AccountAllocation({ account, config }: AllocationProps) {
  const capacity = account.capacity
  const values = [
    ['周期标准成本', currency(capacity?.localStandardCostUsd)],
    ['周期估算容量', currency(capacity?.estimatedCycleCapacityUsd)],
    ['每份容量', currency(capacity?.perShareCapacityUsd)],
  ] as const
  const wide = values.some(([, value]) => value.length > 12)
  return (
    <div className="account-allocation">
      <dl className={wide ? 'allocation-values allocation-values--wide' : 'allocation-values'}>
        {values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      <div className="allocation-split">
        <span>预留 {currency(capacity?.reserveUsd)}</span>
        <span>可分配 {currency(capacity?.allocatableCapacityUsd)}</span>
        <span>{config?.shareCount ?? capacity?.shareCount ?? '—'} 等份</span>
      </div>
      <GroupLimits capacity={capacity} />
      <Redistribution account={account} config={config} />
    </div>
  )
}
