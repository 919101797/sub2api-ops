import { GlassLayer, GlassSwitch as Switch } from '@liquid-glass/react'
import { SelectionRail } from '../components/SelectionRail'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { MultiValue, SingleValue } from 'react-select'
import { ChoiceMenu, OpsSelect } from '@/components/OpsSelect'

import type { AccountConfig, DashboardResponse, ServiceConfig, SettingsOptionsResponse } from '@shared/contracts'
import { Button, GlassInput, PageHeading, StatusPill } from '@/components/ui'
import { RequestLimitsPanel } from '@/components/RequestLimitsPanel'
import { ConfirmDialog } from '@/components/Dialog'
import { api } from '@/lib/api'
import { dateTime, fileSize } from '@/lib/format'

function emptyAccount(index: number): AccountConfig {
  return {
    key: `account-${index}`,
    email: '',
    label: '新 OpenAI 账号',
    shareCount: 3,
    redistributionEnabled: false,
    reserveMode: 'usd',
    reserveValue: 0,
    targetGroupIds: [],
    enabled: true,
  }
}

interface AccountOption {
  value: string
  label: string
  status: SettingsOptionsResponse['accounts'][number]['status']
}

interface GroupOption {
  value: number
  label: string
  isDisabled?: boolean
}

interface UserOption {
  value: number
  label: string
  status: SettingsOptionsResponse['users'][number]['status']
}

interface TimezoneOption {
  value: string
  label: string
}

const timezoneOptions: TimezoneOption[] = [...new Set(['UTC', ...Intl.supportedValuesOf('timeZone')])].map(
  (timezone) => ({ value: timezone, label: timezone }),
)

function currentLocalDateTime(): string {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

function selectedAccountOption(email: string, options: AccountOption[]): AccountOption | null {
  if (!email) return null
  return (
    options.find((option) => option.value.toLowerCase() === email.toLowerCase()) ?? {
      value: email,
      label: `${email} · 当前配置`,
      status: 'error',
    }
  )
}

function selectedGroupOptions(groupIds: number[], options: GroupOption[]): GroupOption[] {
  return groupIds.map(
    (groupId) =>
      options.find((option) => option.value === groupId) ?? {
        value: groupId,
        label: `#${groupId} · 当前配置`,
      },
  )
}

function selectedUserOptions(userIds: number[], options: UserOption[]): UserOption[] {
  return userIds.map(
    (userId) =>
      options.find((option) => option.value === userId) ?? {
        value: userId,
        label: `#${userId} · 当前配置`,
        status: 'disabled',
      },
  )
}

function selectedTimezoneOption(timezone: string): TimezoneOption {
  return timezoneOptions.find((option) => option.value === timezone) ?? { value: timezone, label: timezone }
}

export function SettingsPage({ dashboard }: { dashboard: DashboardResponse }) {
  const [revision, setRevision] = useState(dashboard.configRevision)
  const [activeTab, setActiveTab] = useState('accounts')
  const [requestsVisited, setRequestsVisited] = useState(false)
  const [savedConfig, setSavedConfig] = useState(() => structuredClone(dashboard.config))
  const [purgeTarget, setPurgeTarget] = useState<'all' | 'before' | null>(null)
  const formRef = useRef<HTMLFormElement>(null)
  const [draft, setDraft] = useState<ServiceConfig>(() => structuredClone(dashboard.config))
  const [purgeBefore, setPurgeBefore] = useState('')
  const [purgeNotice, setPurgeNotice] = useState<string | null>(null)
  const queryClient = useQueryClient()
  const settingsOptions = useQuery({
    queryKey: ['settings-options'],
    queryFn: api.settingsOptions,
    staleTime: 60_000,
  })
  const storage = useQuery({
    queryKey: ['prompt-storage'],
    queryFn: api.promptStorage,
    enabled: activeTab === 'storage',
    staleTime: 30_000,
  })
  const save = useMutation({
    mutationFn: (config: ServiceConfig) => api.saveConfig(config, revision),
    onSuccess: ({config, revision}) => {
      setRevision(revision)
      setDraft(structuredClone(config))
      setSavedConfig(structuredClone(config))
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      void queryClient.invalidateQueries({ queryKey: ['prompt-storage'] })
    },
  })
  const reload = useMutation({
    mutationFn: () => api.dashboard(),
    onSuccess: latest => {
      setRevision(latest.configRevision)
      setSavedConfig(structuredClone(latest.config))
      setDraft(structuredClone(latest.config))
      queryClient.setQueryData(['dashboard'], latest)
      save.reset()
    },
  })
  const purge = useMutation({
    mutationFn: api.purgePrompts,
    onSuccess: async (result) => {
      setPurgeNotice(
        `已删除 ${result.deletedRecords.toLocaleString('zh-CN')} 条审计记录和 ${result.deletedImages.toLocaleString('zh-CN')} 张图片，释放图片文件 ${fileSize(result.freedImageBytes)}。${result.pendingImages ? `还有 ${result.pendingImages} 张图片待重试。` : ''}`,
      )
      setPurgeBefore('')
      setPurgeTarget(null)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['prompt-storage'] }),
        queryClient.invalidateQueries({ queryKey: ['prompts'] }),
        queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
      ])
    },
  })
  const changeAccount = (index: number, change: Partial<AccountConfig>) =>
    setDraft((current) => ({
      ...current,
      accounts: current.accounts.map((account, accountIndex) =>
        accountIndex === index ? { ...account, ...change } : account,
      ),
    }))
  const changeConcurrencySchedule = (change: Partial<ServiceConfig['userConcurrencySchedule']>) =>
    setDraft((current) => ({
      ...current,
      userConcurrencySchedule: { ...current.userConcurrencySchedule, ...change },
    }))
  const changePeakWindow = (
    index: number,
    change: Partial<ServiceConfig['userConcurrencySchedule']['peakWindows'][number]>,
  ) =>
    setDraft((current) => ({
      ...current,
      userConcurrencySchedule: {
        ...current.userConcurrencySchedule,
        peakWindows: current.userConcurrencySchedule.peakWindows.map((window, windowIndex) =>
          windowIndex === index ? { ...window, ...change } : window,
        ),
      },
    }))
  const addPeakWindow = () =>
    changeConcurrencySchedule({
      peakWindows: [...draft.userConcurrencySchedule.peakWindows, { start: '18:00', end: '19:00' }],
    })
  const removePeakWindow = (index: number) =>
    changeConcurrencySchedule({
      peakWindows: draft.userConcurrencySchedule.peakWindows.filter((_, windowIndex) => windowIndex !== index),
    })
  const accountOptions: AccountOption[] = (settingsOptions.data?.accounts ?? []).map((account) => ({
    value: account.email,
    label: `${account.email} · ID ${account.id}${account.status === 'active' ? '' : ` · ${account.status}`}`,
    status: account.status,
  }))
  const groupOptions: GroupOption[] = (settingsOptions.data?.groups ?? []).map((group) => ({
    value: group.id,
    label: `#${group.id} · ${group.name}${group.weeklyLimitUsd === null ? '' : ` · $${group.weeklyLimitUsd}`}`,
  }))
  const userOptions: UserOption[] = (settingsOptions.data?.users ?? []).map((user) => ({
    value: user.id,
    label: `${user.email} · ${user.username} · ${user.concurrency} 并发 · ${user.rpmLimit === 0 ? 'RPM 不限' : `${user.rpmLimit} RPM`}${user.status === 'active' ? '' : ' · 已停用'}`,
    status: user.status,
  }))
  const assignedGroupIds = new Set(draft.accounts.flatMap((account) => account.targetGroupIds))
  const purgeBeforeIso = purgeBefore ? new Date(purgeBefore).toISOString() : ''
  const dirty = JSON.stringify(draft) !== JSON.stringify(savedConfig)
  useEffect(() => {
    if (!dirty) return
    const beforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    return () => window.removeEventListener('beforeunload', beforeUnload)
  }, [dirty])
  const submitConfig = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const invalid = [
      ...event.currentTarget.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'),
    ].find((input) => !input.checkValidity())
    if (invalid) {
      setActiveTab(invalid.closest<HTMLElement>('[data-settings-panel]')!.dataset.settingsPanel!)
      requestAnimationFrame(() => {
        invalid.reportValidity()
        invalid.focus()
      })
      return
    }
    save.mutate(draft)
  }
  const settingsTabs = [
    { key: 'accounts', label: '账号与分组', short: '账号' },
    { key: 'sync', label: '同步参数', short: '同步' },
    { key: 'concurrency', label: '峰谷策略', short: '峰谷' },
    { key: 'storage', label: '内容与存储', short: '存储' },
    { key: 'requests', label: '请求限制', short: '限制' },
  ]
  const confirmPurgeBefore = () => {
    purge.reset()
    setPurgeTarget('before')
  }
  const confirmPurgeAll = () => {
    purge.reset()
    setPurgeTarget('all')
  }

  return (
    <>
      <div className="settings-masthead">
        <PageHeading
          title="系统设置"
          controls={
            <SelectionRail
              className="settings-tabs"
              name="设置分类"
              panelPrefix="settings"
              value={activeTab}
              items={settingsTabs.map(({ key, label, short }) => ({
                value: key,
                label: (
                  <>
                    <span className="rail-full">{label}</span>
                    <span className="rail-short" aria-hidden="true">{short}</span>
                  </>
                ),
              }))}
              onChange={(key) => {
                setActiveTab(key)
                if (key === 'requests') setRequestsVisited(true)
              }}
            />
          }
          actions={
            activeTab !== 'requests' && <div className="settings-save-actions">
              <span className={dirty ? 'draft-status is-dirty' : 'draft-status'}>
                {dirty ? '有未保存的更改' : '配置已同步'}
              </span>
              {dirty && (
                <Button
                  variant="quiet"
                  disabled={save.isPending}
                  onClick={() => {
                    setDraft(structuredClone(savedConfig))
                    save.reset()
                  }}
                >
                  撤销更改
                </Button>
              )}
              <Button type="submit" form="settings-form" busy={save.isPending} disabled={!dirty}>
                保存配置
              </Button>
            </div>
          }
        />
        {activeTab !== 'requests' && !dirty && save.isSuccess && (
          <div className="save-notice" role="status">
            {save.data.warning ?? '配置已生效，下一轮同步将使用新参数。'}
          </div>
        )}
        {activeTab !== 'requests' && save.error && (
          <div className="form-error" role="alert">
            {save.error.message}
            {'status' in save.error && save.error.status === 409 &&
              <Button variant="secondary" busy={reload.isPending} onClick={() => reload.mutate()}>放弃草稿并加载最新配置</Button>}
            {reload.error?.message}
          </div>
        )}
      </div>
      <div className="workspace-sheet">
        <GlassLayer edge />
        {settingsOptions.error && (
          <div className="form-error" role="alert">
            无法读取 sub2api 账号、用户与分组列表：{settingsOptions.error.message}
          </div>
        )}
        <form ref={formRef} id="settings-form" noValidate onSubmit={submitConfig}>
          <fieldset className="settings-form-fields" disabled={save.isPending}>
            <section
              id="settings-panel-storage"
              data-settings-panel="storage"
              role="tabpanel"
              aria-labelledby="settings-tab-storage"
              hidden={activeTab !== 'storage'}
              className="settings-section audit-storage-settings"
            >
              <header>
                <h2>内容留存与服务器空间</h2>
                <Button variant="secondary" busy={storage.isFetching} onClick={() => void storage.refetch()}>
                  刷新统计
                </Button>
              </header>
              {storage.error && (
                <div className="form-error" role="alert">
                  无法读取审计存储统计：{storage.error.message}
                </div>
              )}
              <div className="audit-storage-metrics">
                <article>
                  <span>审计日志</span>
                  <strong>{storage.data?.logs.records.toLocaleString('zh-CN') ?? '—'} 条</strong>
                  <small>PostgreSQL 实际占用 {fileSize(storage.data?.logs.databaseBytes)}</small>
                </article>
                <article>
                  <span>持久化图片</span>
                  <strong>{storage.data?.images.files.toLocaleString('zh-CN') ?? '—'} 张</strong>
                  <small>宿主机目录占用 {fileSize(storage.data?.images.bytes)}</small>
                </article>
                <article>
                  <span>总体空间</span>
                  <strong>{fileSize(storage.data?.totalBytes)}</strong>
                  <small>日志表与图片文件合计</small>
                </article>
                <article>
                  <span>手动清理界限</span>
                  <strong>
                    {storage.data && Date.parse(storage.data.purgeBefore) > 86_400_000
                      ? dateTime(storage.data.purgeBefore)
                      : '尚未执行'}
                  </strong>
                  <small>更早的 sub2api 摘要也不再展示</small>
                </article>
              </div>
              <div className="audit-retention-grid">
                <label>
                  <span>单次审计正文上限（MiB）</span>
                  <GlassInput
                    type="number"
                    min="1"
                    max="16"
                    step="1"
                    value={draft.promptAudit.maxRequestBodyMiB}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        promptAudit: { ...draft.promptAudit, maxRequestBodyMiB: Number(event.target.value) },
                      })
                    }
                  />
                  <small>HTTP 和 WebSocket 超限或未声明大小时跳过正文审计。</small>
                </label>
                <label>
                  <span>正常记录与图片保留（天）</span>
                  <GlassInput
                    type="number"
                    min="1"
                    max="365"
                    value={draft.promptAudit.normalRetentionDays}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        promptAudit: { ...draft.promptAudit, normalRetentionDays: Number(event.target.value) },
                      })
                    }
                  />
                  <small>从消息创建时起算</small>
                </label>
                <label>
                  <span>风险记录与图片保留（天）</span>
                  <GlassInput
                    type="number"
                    min={draft.promptAudit.normalRetentionDays}
                    max="3650"
                    value={draft.promptAudit.riskRetentionDays}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        promptAudit: { ...draft.promptAudit, riskRetentionDays: Number(event.target.value) },
                      })
                    }
                  />
                  <small>从消息创建时起算，每日清理到期记录</small>
                </label>
                <div className="audit-purge-before">
                  <label>
                    <span>删除此日期时间之前的数据</span>
                    <GlassInput
                      type="datetime-local"
                      step="60"
                      value={purgeBefore}
                      max={currentLocalDateTime()}
                      onChange={(event) => setPurgeBefore(event.target.value)}
                    />
                  </label>
                  <Button
                    variant="secondary"
                    busy={purge.isPending && purge.variables?.scope === 'before'}
                    disabled={!purgeBefore}
                    onClick={confirmPurgeBefore}
                  >
                    按日期删除
                  </Button>
                </div>
                <div className="audit-purge-all">
                  <div>
                    <strong>清空全部审计数据</strong>
                    <span>永久删除全部完整提示词和图片；sub2api 原始风控表不会被修改。</span>
                  </div>
                  <Button
                    variant="danger"
                    disabled={purge.isPending}
                    busy={purge.isPending && purge.variables?.scope === 'all'}
                    onClick={confirmPurgeAll}
                  >
                    清空全部
                  </Button>
                </div>
              </div>
              {purgeNotice && (
                <div className="save-notice" role="status">
                  {purgeNotice}
                </div>
              )}
              {purge.error && (
                <div className="form-error" role="alert">
                  清理失败：{purge.error.message}
                </div>
              )}
            </section>

            <section
              id="settings-panel-accounts"
              data-settings-panel="accounts"
              role="tabpanel"
              aria-labelledby="settings-tab-accounts"
              hidden={activeTab !== 'accounts'}
              className="settings-section"
            >
              <header>
                <h2>受管 OpenAI 账号</h2>
                <Button
                  variant="secondary"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      accounts: [...current.accounts, emptyAccount(current.accounts.length + 1)],
                    }))
                  }
                >
                  添加账号
                </Button>
              </header>
              <div className="account-settings-list">
                {draft.accounts.map((account, index) => (
                  <fieldset key={index} className="account-settings">
                    <legend>账号 {String(index + 1).padStart(2, '0')}</legend>
                    <label className="span-2">
                      <span>显示名称</span>
                      <GlassInput
                        value={account.label}
                        onChange={(event) => changeAccount(index, { label: event.target.value })}
                        required
                      />
                    </label>
                    <label className="span-2">
                      <span>OpenAI 账号</span>
                      <OpsSelect<AccountOption, false>
                        className="config-select"
                        value={selectedAccountOption(account.email, accountOptions)}
                        options={accountOptions}
                        onChange={(option: SingleValue<AccountOption>) =>
                          option && changeAccount(index, { email: option.value })
                        }
                        isOptionDisabled={(option) =>
                          (option.status !== 'active' && option.value !== account.email) ||
                          draft.accounts.some(
                            (candidate, candidateIndex) =>
                              candidateIndex !== index && candidate.email.toLowerCase() === option.value.toLowerCase(),
                          )
                        }
                        isLoading={settingsOptions.isLoading}
                        isSearchable
                        placeholder="搜索 OpenAI 账号或 ID"
                        noOptionsMessage={() => '没有可用的 OpenAI 账号'}
                        loadingMessage={() => '正在读取账号…'}
                        aria-label={`账号 ${index + 1} 的 OpenAI 账号`}
                      />
                    </label>
                    <label>
                      <span>稳定标识</span>
                      <GlassInput
                        value={account.key}
                        pattern="[a-z0-9-]+"
                        onChange={(event) => changeAccount(index, { key: event.target.value })}
                        required
                      />
                    </label>
                    <label>
                      <span>分配份数</span>
                      <GlassInput
                        type="number"
                        min="1"
                        max="100"
                        value={account.shareCount}
                        onChange={(event) => changeAccount(index, { shareCount: Number(event.target.value) })}
                      />
                    </label>
                    <div className="span-2 reserve-field">
                      <label htmlFor={`account-reserve-${index}`}><span>预留不分配</span></label>
                      <div className="reserve-input">
                        <GlassInput
                          id={`account-reserve-${index}`}
                          aria-label={`账号 ${index + 1} 的预留值`}
                          type="number"
                          min="0"
                          max={account.reserveMode === 'percent' ? 100 : 1_000_000}
                          step="0.01"
                          value={account.reserveValue}
                          onChange={(event) => changeAccount(index, { reserveValue: Number(event.target.value) })}
                        />
                        <ChoiceMenu<AccountConfig['reserveMode']>
                          name={`账号 ${index + 1} 的预留单位`}
                          className="reserve-unit"
                          value={account.reserveMode}
                          options={[{ value: 'usd', label: 'USD' }, { value: 'percent', label: '百分比' }]}
                          onChange={reserveMode => changeAccount(index, {
                            reserveMode,
                            reserveValue: reserveMode === 'percent' ? Math.min(100, account.reserveValue) : account.reserveValue,
                          })}
                        />
                      </div>
                    </div>
                    <label className="account-groups">
                      <span>目标分组</span>
                      <OpsSelect<GroupOption, true>
                        className="config-select"
                        value={selectedGroupOptions(account.targetGroupIds, groupOptions)}
                        options={groupOptions.map((option) => ({
                          ...option,
                          isDisabled:
                            draft.fixedGroupIds.includes(option.value) ||
                            draft.accounts.some(
                              (candidate, candidateIndex) =>
                                candidateIndex !== index && candidate.targetGroupIds.includes(option.value),
                            ),
                        }))}
                        onChange={(options: MultiValue<GroupOption>) =>
                          changeAccount(index, { targetGroupIds: options.map((option) => option.value) })
                        }
                        isOptionDisabled={(option) => Boolean(option.isDisabled)}
                        isLoading={settingsOptions.isLoading}
                        isMulti
                        isSearchable
                        closeMenuOnSelect={false}
                        placeholder="搜索并选择分组"
                        noOptionsMessage={() => '没有可用分组'}
                        loadingMessage={() => '正在读取分组…'}
                        aria-label={`账号 ${index + 1} 的目标分组`}
                      />
                    </label>
                    <label className="toggle-field span-2">
                      <Switch data-no-swipe aria-label={`账号 ${index + 1} 的余量自动再均分`}
                        checked={account.redistributionEnabled}
                        onCheckedChange={(redistributionEnabled) => changeAccount(index, { redistributionEnabled })} />
                      <span><strong>余量自动再均分</strong>
                        <small>扣除预留、已用成本和成员未用额度后，按配置份数与有效订阅数中的较大值均分。用量未知时暂停追加。关闭后保留已发额度，新周期自动关闭。</small>
                      </span>
                    </label>
                    <label className="toggle-field span-2">
                      <Switch
                        data-no-swipe
                        aria-label={`账号 ${index + 1} 的自动化`}
                        checked={account.enabled}
                        onCheckedChange={(enabled) => changeAccount(index, { enabled })}
                      />
                      <span>
                        <strong>启用自动化</strong>
                        <small>禁用后保留历史状态，但不再查询或写入。</small>
                      </span>
                    </label>
                    <Button
                      variant="danger"
                      className="account-delete"
                      disabled={draft.accounts.length <= 1}
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          accounts: current.accounts.filter((_, accountIndex) => accountIndex !== index),
                        }))
                      }
                    >
                      删除
                    </Button>
                  </fieldset>
                ))}
              </div>
            </section>

            <section
              id="settings-panel-concurrency"
              data-settings-panel="concurrency"
              role="tabpanel"
              aria-labelledby="settings-tab-concurrency"
              hidden={activeTab !== 'concurrency'}
              className="settings-section concurrency-policy"
            >
              <header>
                <h2>用户峰谷限流策略</h2>
                <StatusPill tone={draft.userConcurrencySchedule.enabled ? 'healthy' : 'neutral'}>
                  {draft.userConcurrencySchedule.enabled ? '策略已开启' : '策略已关闭'}
                </StatusPill>
              </header>
              <div className="concurrency-policy__body">
                <div className="concurrency-policy__control">
                  <label className="toggle-field">
                    <Switch
                      data-no-swipe
                      aria-label="启用自动峰谷策略"
                      checked={draft.userConcurrencySchedule.enabled}
                      onCheckedChange={(enabled) => changeConcurrencySchedule({ enabled })}
                    />
                    <span>
                      <strong>启用自动峰谷策略</strong>
                      <small>关闭并保存后，活跃用户会立即恢复为闲时的并发与 RPM 上限。</small>
                    </span>
                  </label>
                  <label className="concurrency-policy__timezone">
                    <span>
                      策略时区
                    </span>
                    <OpsSelect<TimezoneOption, false>
                      className="config-select"
                      value={selectedTimezoneOption(draft.userConcurrencySchedule.timezone)}
                      options={timezoneOptions}
                      onChange={(option: SingleValue<TimezoneOption>) =>
                        option && changeConcurrencySchedule({ timezone: option.value })
                      }
                      isSearchable
                      aria-label="峰谷策略时区"
                    />
                  </label>
                  <div className="concurrency-policy__rules">
                    <article className="concurrency-policy__peak-rule">
                      <div>
                        <span>工作日高峰</span>
                        <div className="peak-window-list">
                          {draft.userConcurrencySchedule.peakWindows.map((window, index) => (
                            <div className="peak-window" key={index}>
                              <label>
                                <span className="sr-only">{`高峰时段 ${index + 1} 开始`}</span>
                                <GlassInput
                                  aria-label={`高峰时段 ${index + 1} 开始`}
                                  type="time"
                                  value={window.start}
                                  onChange={(event) => changePeakWindow(index, { start: event.target.value })}
                                />
                              </label>
                              <span>至</span>
                              <label>
                                <span className="sr-only">{`高峰时段 ${index + 1} 结束`}</span>
                                <GlassInput
                                  aria-label={`高峰时段 ${index + 1} 结束`}
                                  type="time"
                                  value={window.end}
                                  onChange={(event) => changePeakWindow(index, { end: event.target.value })}
                                />
                              </label>
                              <Button
                                variant="danger"
                                aria-label={`删除高峰时段 ${index + 1}`}
                                disabled={draft.userConcurrencySchedule.peakWindows.length === 1}
                                onClick={() => removePeakWindow(index)}
                              >
                                删除
                              </Button>
                            </div>
                          ))}
                        </div>
                        {draft.userConcurrencySchedule.peakWindows.length < 4 && (
                          <Button variant="quiet" className="peak-window-add" onClick={addPeakWindow}>
                            添加高峰时段
                          </Button>
                        )}
                        <label className="concurrency-limit">
                          <span>并发上限</span>
                          <GlassInput
                            aria-label="高峰并发上限"
                            type="number"
                            min="1"
                            max="100"
                            step="1"
                            value={draft.userConcurrencySchedule.peakConcurrency}
                            onChange={(event) =>
                              changeConcurrencySchedule({ peakConcurrency: Number(event.target.value) })
                            }
                          />
                        </label>
                        <label className="concurrency-limit">
                          <span>RPM 上限</span>
                          <GlassInput
                            aria-label="高峰 RPM 上限"
                            type="number"
                            min="1"
                            max="10000"
                            step="1"
                            value={draft.userConcurrencySchedule.peakRpm}
                            onChange={(event) => changeConcurrencySchedule({ peakRpm: Number(event.target.value) })}
                          />
                        </label>
                      </div>
                    </article>
                    <article>
                      <div>
                        <span>闲时与假日</span>
                        <strong>其他时间 · 周末 · 中国法定节假日</strong>
                        <label className="concurrency-limit">
                          <span>并发上限</span>
                          <GlassInput
                            aria-label="闲时并发上限"
                            type="number"
                            min="1"
                            max="100"
                            step="1"
                            value={draft.userConcurrencySchedule.idleConcurrency}
                            onChange={(event) =>
                              changeConcurrencySchedule({ idleConcurrency: Number(event.target.value) })
                            }
                          />
                        </label>
                        <label className="concurrency-limit">
                          <span>RPM 上限</span>
                          <GlassInput
                            aria-label="闲时 RPM 上限"
                            type="number"
                            min="1"
                            max="10000"
                            step="1"
                            value={draft.userConcurrencySchedule.idleRpm}
                            onChange={(event) => changeConcurrencySchedule({ idleRpm: Number(event.target.value) })}
                          />
                        </label>
                      </div>
                    </article>
                  </div>
                </div>
                <label className="concurrency-policy__exemptions">
                  <span>
                    豁免用户
                  </span>
                  <OpsSelect<UserOption, true>
                    className="config-select"
                    value={selectedUserOptions(draft.userConcurrencySchedule.exemptUserIds, userOptions)}
                    options={userOptions}
                    onChange={(options: MultiValue<UserOption>) =>
                      changeConcurrencySchedule({ exemptUserIds: options.map((option) => option.value) })
                    }
                    isLoading={settingsOptions.isLoading}
                    isMulti
                    isSearchable
                    closeMenuOnSelect={false}
                    placeholder="搜索邮箱或用户名"
                    noOptionsMessage={() => '没有可选用户'}
                    loadingMessage={() => '正在读取用户…'}
                    aria-label="峰谷策略豁免用户"
                  />
                  <small>豁免用户始终使用闲时并发，RPM 不限。停用用户不会被写入。</small>
                </label>
              </div>
            </section>

            <section
              id="settings-panel-sync"
              data-settings-panel="sync"
              role="tabpanel"
              aria-labelledby="settings-tab-sync"
              hidden={activeTab !== 'sync'}
              className="settings-grid"
            >
              <article className="settings-section compact-settings">
                <header>
                  <h2>容量估算</h2>
                </header>
                <label>
                  <span>运行间隔（秒）</span>
                  <GlassInput
                    type="number"
                    min="60"
                    value={draft.capacitySync.intervalSeconds}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        capacitySync: { ...draft.capacitySync, intervalSeconds: Number(event.target.value) },
                      })
                    }
                  />
                </label>
                <label>
                  <span>最低可估算使用率（%）</span>
                  <GlassInput
                    type="number"
                    min="0.1"
                    max="100"
                    step="0.1"
                    value={draft.capacitySync.minimumUsedPercent}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        capacitySync: { ...draft.capacitySync, minimumUsedPercent: Number(event.target.value) },
                      })
                    }
                  />
                </label>
                <label>
                  <span>最小写入变化（USD）</span>
                  <GlassInput
                    type="number"
                    min="0"
                    step="0.01"
                    value={draft.capacitySync.minimumChangeUsd}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        capacitySync: { ...draft.capacitySync, minimumChangeUsd: Number(event.target.value) },
                      })
                    }
                  />
                </label>
              </article>
              <article className="settings-section compact-settings">
                <header>
                  <h2>周期重置</h2>
                </header>
                <label>
                  <span>运行间隔（秒）</span>
                  <GlassInput
                    type="number"
                    min="30"
                    value={draft.resetSync.intervalSeconds}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        resetSync: { ...draft.resetSync, intervalSeconds: Number(event.target.value) },
                      })
                    }
                  />
                </label>
                <label>
                  <span>reset_at 容差（秒）</span>
                  <GlassInput
                    type="number"
                    min="0"
                    value={draft.resetSync.resetAtToleranceSeconds}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        resetSync: { ...draft.resetSync, resetAtToleranceSeconds: Number(event.target.value) },
                      })
                    }
                  />
                </label>
                <label>
                  <span>用量下降容差（%）</span>
                  <GlassInput
                    type="number"
                    min="0"
                    step="0.1"
                    value={draft.resetSync.usageDropTolerancePercent}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        resetSync: { ...draft.resetSync, usageDropTolerancePercent: Number(event.target.value) },
                      })
                    }
                  />
                </label>
                <label className="toggle-field">
                  <Switch
                    data-no-swipe
                    aria-label="临期自动使用重置卡"
                    checked={draft.resetSync.autoUseResetCredit}
                    onCheckedChange={(autoUseResetCredit) => setDraft({
                      ...draft,
                      resetSync: {
                        ...draft.resetSync,
                        autoUseResetCredit,
                        resetCreditLeadMinutes: Number.isSafeInteger(draft.resetSync.resetCreditLeadMinutes)
                          && draft.resetSync.resetCreditLeadMinutes > 0
                          ? draft.resetSync.resetCreditLeadMinutes
                          : savedConfig.resetSync.resetCreditLeadMinutes,
                      },
                    })}
                  />
                  <span><strong>临期自动使用重置卡</strong><small>任一卡临期时用一张，由上游选卡。</small></span>
                </label>
                <label>
                  <span>提前使用（分钟）</span>
                  <GlassInput
                    type="number"
                    min="1"
                    step="1"
                    required
                    disabled={!draft.resetSync.autoUseResetCredit}
                    value={draft.resetSync.resetCreditLeadMinutes || ''}
                    onChange={(event) => setDraft({
                      ...draft,
                      resetSync: { ...draft.resetSync, resetCreditLeadMinutes: Number(event.target.value) },
                    })}
                  />
                </label>
              </article>
              <article className="settings-section compact-settings">
                <header>
                  <h2>固定排除</h2>
                </header>
                <label>
                  <span>不写入的分组</span>
                  <OpsSelect<GroupOption, true>
                    className="config-select"
                    value={selectedGroupOptions(draft.fixedGroupIds, groupOptions)}
                    options={groupOptions.map((option) => ({
                      ...option,
                      isDisabled: assignedGroupIds.has(option.value),
                    }))}
                    onChange={(options: MultiValue<GroupOption>) =>
                      setDraft({ ...draft, fixedGroupIds: options.map((option) => option.value) })
                    }
                    isOptionDisabled={(option) => Boolean(option.isDisabled)}
                    isLoading={settingsOptions.isLoading}
                    isMulti
                    isSearchable
                    closeMenuOnSelect={false}
                    placeholder="搜索并选择排除分组"
                    noOptionsMessage={() => '没有可用分组'}
                    loadingMessage={() => '正在读取分组…'}
                    aria-label="不写入的分组"
                  />
                </label>
                <label>
                  <span>请求超时（秒）</span>
                  <GlassInput
                    type="number"
                    min="1"
                    max="120"
                    value={draft.resetSync.requestTimeoutSeconds}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        resetSync: { ...draft.resetSync, requestTimeoutSeconds: Number(event.target.value) },
                      })
                    }
                  />
                </label>
                <p className="settings-note">排除分组后，周限不再写入，已有流量仍计入周期容量估算。</p>
              </article>
            </section>
          </fieldset>
        </form>
        {requestsVisited && <div hidden={activeTab !== 'requests'} role="tabpanel" id="settings-panel-requests" aria-labelledby="settings-tab-requests"><RequestLimitsPanel active={activeTab === 'requests'} users={settingsOptions.data?.users ?? []} /></div>}
        {purgeTarget && (
          <ConfirmDialog
            title={purgeTarget === 'all' ? '清空全部审计数据' : '按日期清理审计数据'}
            message={
              purgeTarget === 'all'
                ? '全部完整提示词和图片将被永久删除，无法恢复。Sub2API 原始风控表不会被修改。'
                : `永久删除 ${dateTime(purgeBeforeIso)} 之前的全部审计记录和图片。此操作无法恢复。`
            }
            confirmLabel="确认删除"
            {...(purgeTarget === 'all' ? { confirmation: '清空全部' } : {})}
            busy={purge.isPending}
            {...(purge.error ? { error: purge.error.message } : {})}
            onClose={() => setPurgeTarget(null)}
            onConfirm={() => {
              if (purge.isPending) return
              setPurgeNotice(null)
              purge.mutate(purgeTarget === 'all' ? { scope: 'all' } : { scope: 'before', before: purgeBeforeIso })
            }}
          />
        )}
      </div>
    </>
  )
}
