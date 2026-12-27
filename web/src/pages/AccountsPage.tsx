import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { AccountInfrastructure, AccountRuntime, DashboardResponse } from '@shared/contracts'
import { AccountDetail } from '@/components/AccountDetail'
import { GlassLayer } from '@ops/liquid-glass-ui'
import { QuotaMeter } from '@/components/QuotaMeter'
import { SelectionRail } from '@/components/SelectionRail'
import { Button, ButtonLink, PageHeading, GlassInput } from '@/components/ui'
import { MOBILE_BREAKPOINT, useMediaQuery } from '@/components/useMediaQuery'
import { matchesAccount } from '@/lib/accountSearch'
import { percent } from '@/lib/format'

function issue(account: AccountRuntime, link?: AccountInfrastructure) {
  if (account.lastError || account.capacity?.status === 'failed') return '同步异常'
  if (link?.error) return '家宽查询失败'
  if (!account.capacity) return '待首次同步'
  if (account.capacity.status === 'insufficient-sample') return '样本不足'
}

export function AccountsPage({ dashboard }: { dashboard: DashboardResponse }) {
  const navigate = useNavigate()
  const selectedKey: string | undefined = useLocation().state?.accountKey
  const [picked, setPicked] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [onlyIssues, setOnlyIssues] = useState(false)
  const restoreFocus = useRef<string | null>(null)
  const workspace = useRef<HTMLDivElement>(null)
  const mobile = useMediaQuery(MOBILE_BREAKPOINT)
  const links = new Map(dashboard.infrastructure.map((item) => [item.accountKey, item]))
  const accounts = dashboard.accounts.filter((account) =>
    selectedKey
      ? account.key === selectedKey
      : matchesAccount(account, search) && (!onlyIssues || issue(account, links.get(account.key))),
  )
  const pickedAccount = accounts.find((account) => account.key === picked)
  const current = pickedAccount ?? (mobile && !selectedKey ? undefined : accounts[0])
  const showList = !selectedKey && !(mobile && current)
  const clearFilters = () => {
    if (selectedKey) navigate('/accounts', { replace: true })
    setPicked(null)
    setSearch('')
    setOnlyIssues(false)
  }
  const back = () => {
    restoreFocus.current = current?.key ?? null
    if (selectedKey) clearFilters()
    else setPicked(null)
  }
  const fixedGroups = dashboard.config.fixedGroupIds
  const choose = (key: string) => {
    setPicked(key)
    const container = workspace.current
    if (!mobile && container && container.getBoundingClientRect().top < 0) {
      container.scrollIntoView({ block: 'start' })
    }
  }

  return (
    <>
      <PageHeading
        title="账号与分组"
        controls={
          !mobile && selectedKey ? (
            <Button variant="secondary" onClick={back} aria-label="清除账号定位">
              <ChevronLeft size={16} />全部账号
            </Button>
          ) : showList && (
            <SelectionRail
              name="账号筛选"
              className="account-filters"
              value={onlyIssues ? 'attention' : 'all'}
              onChange={(value) => setOnlyIssues(value === 'attention')}
              items={[
                { value: 'all', label: <>全部账号 <b>{dashboard.accounts.length}</b></> },
                { value: 'attention', label: '需要关注' },
              ]}
            />
          )
        }
        actions={<ButtonLink to="/settings">配置账号</ButtonLink>}
      />
      {mobile && current && (
        <Button className="account-back" autoFocus variant="secondary" onClick={back}
          aria-label={selectedKey ? '清除账号定位' : '返回账号列表'}>
          <ChevronLeft size={16} />账号列表
        </Button>
      )}
      <div ref={workspace} className={showList && !mobile ? 'account-split' : 'account-single'}>
        {showList && (
          <section className="account-directory" aria-label="受管账号列表">
            <GlassInput search className="filter-search"
              type="search"
              aria-label="搜索受管账号"
              placeholder="名称、邮箱或账号 ID"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <div className="account-list">
              {accounts.map((account) => {
                const active = account.key === current?.key
                const link = links.get(account.key)
                const reason = issue(account, link)
                return (
                  <button
                    key={account.key}
                    type="button"
                    data-glass-host={active ? "" : undefined} className="account-option"
                    aria-pressed={mobile ? undefined : active}
                    onClick={() => choose(account.key)}
                    ref={(node) => {
                      if (node && restoreFocus.current === account.key) {
                        restoreFocus.current = null
                        node.focus()
                      }
                    }}
                  >
                    {active && <GlassLayer swell={false} />}
                    <span className="account-option__name">
                      <strong>{account.label}</strong>
                      <small>#{account.accountId ?? '待解析'}</small>
                    </span>
                    <b aria-hidden={!!account.capacity}>{percent(account.capacity?.usedPercent)}</b>
                    <span className="account-option__email">{account.email}</span>
                    {account.capacity && <QuotaMeter label={account.label} used={account.capacity.usedPercent} />}
                    {reason && <small className="account-option__issue">{reason}</small>}
                    {!active && !reason && !link?.proxy && <small>{link ? '未绑定家宽' : '等待家宽信息'}</small>}
                    {mobile && <ChevronRight size={17} aria-hidden="true" />}
                  </button>
                )
              })}
            </div>
            <aside className="fixed-groups">
              <span>固定排除分组</span>
              <span>{fixedGroups.length ? fixedGroups.map((id) => '#' + id).join('　') : '未设置'}</span>
            </aside>
          </section>
        )}
        {current && (
          <AccountDetail
            key={current.key}
            account={current}
            config={dashboard.config.accounts.find((item) => item.key === current.key)}
            infrastructure={links.get(current.key)}
            showEmail={!showList}
          />
        )}
        {!accounts.length && (
          <div className="panel empty-state">
            <strong>{dashboard.accounts.length ? '没有匹配的账号' : '还没有受管账号'}</strong>
            {dashboard.accounts.length || selectedKey ? (
              <Button variant="secondary" onClick={clearFilters}>清空筛选</Button>
            ) : (
              <ButtonLink to="/settings">添加账号</ButtonLink>
            )}
          </div>
        )}
      </div>
    </>
  )
}
