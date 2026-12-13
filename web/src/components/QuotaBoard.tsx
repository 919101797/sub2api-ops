import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChoiceMenu } from './OpsSelect'
import type { AccountRuntime } from '@shared/contracts'
import { QuotaMeter } from './QuotaMeter'
import { SelectionRail } from './SelectionRail'
import { currency, dateTime, percent } from '@/lib/format'

function clamp(value: number) {
  return Math.min(100, Math.max(0, value))
}

function QuotaScale({ value }: { value: number }) {
  const progress = clamp(value)
  return (
    <div
      role="meter"
      aria-label="周限使用率"
      aria-valuenow={progress}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuetext={percent(value)}
      className="quota-scale"
    >
      <div className="quota-scale__ticks">
        <i style={{ transform: `scaleX(${progress / 100})` }} />
      </div>
    </div>
  )
}

export function QuotaFocus({ accounts }: { accounts: AccountRuntime[] }) {
  const [key, setKey] = useState('')
  const selected = key ? accounts.find((account) => account.key === key) : undefined
  if (key && !selected) setKey('')
  const account = selected ?? accounts[0]
  const value = account?.capacity?.usedPercent
  const display = percent(value)
  return (
    <section className="quota-focus" aria-label="周限压力">
      <div className="quota-focus__heading">
        {account && (
          <ChoiceMenu
            className="account-picker"
            name="查看账号周限"
            value={key}
            onChange={setKey}
            display={account.label}
            options={[
              { value: '', label: '自动跟随最高用量' },
              ...accounts.map(item => ({
                value: item.key,
                label: `${item.label} · ${item.email} · ${percent(item.capacity?.usedPercent)}`,
              })),
            ]}
          />
        )}
        <h2>{selected || value === undefined ? '周限使用率' : '最高周限使用率'}</h2>
      </div>
      <div aria-live="polite" aria-atomic="true">
        {!account || value === undefined ? (
          <strong className="quota-focus__empty">等待样本</strong>
        ) : (
          <>
            <strong key={account.key} className="quota-focus__number">
              {display.slice(0, -1)}<span>%</span>
            </strong>
            <QuotaScale value={value} />
            <div className="quota-focus__details">
              <span className={value >= 85 ? 'quota-limit' : undefined}>
                {value >= 100
                  ? '已达周限'
                  : (value >= 85 ? '接近周限 · ' : '') + '剩余 ' + percent(100 - value)}
              </span>
              {account.capacity?.resetAt && (
                <span>{dateTime(account.capacity.resetAt)} 重置</span>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}

function QuotaRow({ account, allocation }: { account: AccountRuntime; allocation: boolean }) {
  const capacity = account.capacity
  const used = capacity?.usedPercent
  return (
    <li className="quota-row">
      <div className="quota-owner">
        <Link to="/accounts" state={{ accountKey: account.key }}>
          {account.label}
        </Link>
        <small>{account.email}</small>
      </div>
      {allocation ? (
        <>
          <div>
            <span className="quota-field">可分配容量</span>
            <strong>{currency(capacity?.allocatableCapacityUsd)}</strong>
            <small>预留 {currency(capacity?.reserveUsd)}</small>
          </div>
          <div>
            <span className="quota-field">每份容量</span>
            <strong>{currency(capacity?.perShareCapacityUsd)}</strong>
            <small>{capacity?.shareCount ?? '—'} 等份</small>
          </div>
        </>
      ) : (
        <>
          {used === undefined ? (
            <span className="quota-waiting">等待样本</span>
          ) : (
            <div className="quota-level">
              <div>
                <strong>{percent(used)}</strong>
                <small>剩余 {percent(Math.max(0, 100 - used))}</small>
              </div>
              <QuotaMeter label={account.label} used={used} />
            </div>
          )}
          <div className="quota-reset">
            <span className="quota-field">重置</span>
            <time>{dateTime(capacity?.resetAt)}</time>
            <small>可分配 {currency(capacity?.allocatableCapacityUsd)}</small>
          </div>
        </>
      )}
    </li>
  )
}

function QuotaSheet({ accounts }: { accounts: AccountRuntime[] }) {
  const [allocation, setAllocation] = useState(false)
  return (
    <section className="quota-sheet" aria-label="账号额度">
      <header>
        <h2>受管账号 <span>{accounts.length}</span></h2>
        <SelectionRail
          className="quota-views"
          name="额度视图"
          value={allocation ? 'allocation' : 'usage'}
          items={[
            { value: 'usage', label: '周限用量' },
            { value: 'allocation', label: '容量分配' },
          ]}
          onChange={(view) => setAllocation(view === 'allocation')}
        />
      </header>
      <ol>
        {accounts.map((account) => (
          <QuotaRow key={account.key} account={account} allocation={allocation} />
        ))}
      </ol>
      {!accounts.length && <p className="quiet-empty">暂无受管账号</p>}
    </section>
  )
}

export function QuotaBoard({ accounts }: { accounts: AccountRuntime[] }) {
  const capacitySamples = accounts.filter((account) => account.capacity?.estimatedCycleCapacityUsd !== undefined)
  const allocationSamples = accounts.filter((account) => account.capacity?.allocatableCapacityUsd !== undefined)
  const totalCapacity = capacitySamples.length
    ? capacitySamples.reduce((sum, account) => sum + account.capacity!.estimatedCycleCapacityUsd!, 0)
    : undefined
  const totalAllocation = allocationSamples.length
    ? allocationSamples.reduce((sum, account) => sum + account.capacity!.allocatableCapacityUsd!, 0)
    : undefined
  const capacityText = currency(totalCapacity)
  const allocationText = currency(totalAllocation)
  const wideAmounts = Math.max(capacityText.length, allocationText.length) > 11
  const coverage = (count: number) => count + ' / ' + accounts.length + ' 个账号已统计'
  return (
    <div className="quota-board">
      <section className={wideAmounts ? 'capacity-totals capacity-totals--wide' : 'capacity-totals'} aria-label="资源指标">
        <div>
          <h2>可分配容量</h2>
          <strong>{allocationText}</strong>
          <small>预留后 · {allocationSamples.length} / {accounts.length} 个账号</small>
        </div>
        <div>
          <h2>周期估算容量</h2>
          <strong>{capacityText}</strong>
          <small>{coverage(capacitySamples.length)}</small>
        </div>
      </section>
      <QuotaSheet accounts={accounts} />
    </div>
  )
}
