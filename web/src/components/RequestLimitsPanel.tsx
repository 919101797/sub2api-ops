import { useMemo, useState, type FormEvent } from 'react'
import { createFilter } from 'react-select'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { OpsSelect } from './OpsSelect'
import type { RequestLimitsInput } from '@shared/request-limits'
import type { SettingsOptionsResponse } from '@shared/contracts'
import { api } from '@/lib/api'
import { dateTime } from '@/lib/format'
import { Button, GlassInput, ErrorPanel, StatusPill } from './ui'
import './RuntimeSettingsPanel.css'
import './RequestLimitsPanel.css'

type UserChoice = { value: number; label: string }
const matchesUser = createFilter<UserChoice>()
const queryKey = ['request-limits']
export function RequestLimitsPanel({ users, active = true }: { active?: boolean; users: SettingsOptionsResponse['users'] }) {
  const cache = useQueryClient()
  const [draft, setDraft] = useState<RequestLimitsInput | null>(null)
  const query = useQuery({ queryKey, queryFn: api.requestLimits, enabled: active, refetchInterval: active ? 15000 : false, refetchIntervalInBackground: false })
  const save = useMutation({ mutationFn: api.saveRequestLimits, onSuccess: data => { cache.setQueryData(queryKey, data); setDraft(null) } })
  const data = query.data
  const values = draft ?? (data ? { revision: data.revision, defaultMaxMiB: data.policy.defaultMaxMiB,
    largeThresholdMiB: data.policy.largeThresholdMiB, maxLargeConcurrent: data.policy.maxLargeConcurrent, userOverrides: data.policy.userOverrides } : null)
  const { choices, byId } = useMemo(() => {
    const choices: UserChoice[] = []
    const byId = new Map<number, UserChoice>()
    for (const user of users) {
      const option = { value: user.id, label: `${user.username || user.email} · ${user.email} · #${user.id}` }
      byId.set(user.id, option)
      if (user.status === 'active') choices.push(option)
    }
    return { choices, byId }
  }, [users])
  const assigned = new Set(values?.userOverrides.map(row => row.userId))
  const stale = Boolean(draft && data && draft.revision !== data.revision)
  const set = (change: Partial<RequestLimitsInput>) => { if (values) { setDraft({ ...values, ...change }); save.reset() } }
  const submit = (event: FormEvent) => { event.preventDefault(); if (values && !stale) save.mutate(values) }
  return <section className="runtime-settings request-limits" aria-label="用户请求大小限制">
    <header className="runtime-settings__heading"><div><h2>用户请求大小限制</h2></div><StatusPill tone="neutral">保存后生效</StatusPill></header>
    <p>按解压后的大小计算。同一用户的所有密钥和协议共用上限。</p>
    {query.error && <ErrorPanel message={query.error.message} onRetry={() => void query.refetch()} />}
    {!data && !query.error && <p role="status">读取请求限制…</p>}
    {data && values && <form onSubmit={submit}>
      <div className="runtime-settings__fields">
        <label className="field"><span>默认请求上限（MiB）</span><GlassInput aria-label="默认请求上限（MiB）" type="number" min={1} max={100} step={1} required value={Number.isNaN(values.defaultMaxMiB) ? '' : values.defaultMaxMiB} onChange={e => set({ defaultMaxMiB: e.target.valueAsNumber })} /><small>范围 1–100 MiB</small></label>
        <label className="field"><span>大请求阈值（MiB）</span><GlassInput aria-label="大请求阈值（MiB）" type="number" min={1} max={100} step={1} required value={Number.isNaN(values.largeThresholdMiB) ? '' : values.largeThresholdMiB} onChange={e => set({ largeThresholdMiB: e.target.valueAsNumber })} /><small>超过阈值的请求受下方并发数保护。</small></label>
        <label className="field"><span>大请求并发上限</span><GlassInput aria-label="大请求并发上限" type="number" min={1} step={1} required value={Number.isNaN(values.maxLargeConcurrent) ? '' : values.maxLargeConcurrent} onChange={e => set({ maxLargeConcurrent: e.target.valueAsNumber })} /><small>全服务器共用，可填写任意正整数。达到所设并发数时返回 429；数值越大，内存需求越高。</small></label>
      </div>
      <div className="request-limits__subheading"><h3>用户独立上限</h3><Button variant="secondary" disabled={save.isPending} onClick={() => set({ userOverrides: [...values.userOverrides, { userId: 0, maxMiB: values.defaultMaxMiB }] })}>添加用户</Button></div>
      {!values.userOverrides.length && <p className="request-limits__empty">所有用户当前使用默认上限。</p>}
      {values.userOverrides.map((row, index) => (
        <div className="request-limits__row" key={index}>
          <label className="field">
            <span>用户 {index + 1}</span>
            <OpsSelect<UserChoice>
              inputId={`request-user-${index}`} aria-label={`用户 ${index + 1}`} className="select-control"
              options={choices}
              filterOption={(option, input) => (option.data.value === row.userId || !assigned.has(option.data.value)) && matchesUser(option, input)}
              value={row.userId ? byId.get(row.userId) ?? { value: row.userId, label: `用户 #${row.userId}` } : null}
              onChange={option => set({ userOverrides: values.userOverrides.map((v, i) => i === index ? { ...v, userId: option?.value ?? 0 } : v) })}
              placeholder="选择 Sub2API 用户" isDisabled={save.isPending}
            />
          </label>
          <label className="field"><span>请求上限（MiB）</span><GlassInput aria-label={`用户 ${row.userId || index + 1} 的请求上限（MiB）`} type="number" min={1} max={100} step={1} required value={Number.isNaN(row.maxMiB) ? '' : row.maxMiB} onChange={e => set({ userOverrides: values.userOverrides.map((v,i) => i === index ? { ...v, maxMiB: e.target.valueAsNumber } : v) })} /></label>
          <Button variant="quiet" aria-label={`移除用户 ${row.userId || index + 1} 的独立上限`} disabled={save.isPending} onClick={() => set({ userOverrides: values.userOverrides.filter((_,i) => i !== index) })}>移除</Button>
        </div>
      ))}
      <p className="request-limits__hint">大额用户的 WebSocket 连接会占用一个大请求通道，断开后释放。仅修改该用户的大小上限或大请求通道归属时，已有连接在下一次输入时重连。</p>
      {stale && <p className="form-error" role="alert">服务器策略已变化，请重新载入后保存。</p>}
      {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
      {save.isSuccess && <p className="save-notice" role="status">请求限制已保存，新请求立即生效。</p>}
      <small>最近保存：{dateTime(data.policy.updatedAt)} · {data.policy.updatedBy}</small>
      <footer className="runtime-settings__actions"><Button variant="secondary" disabled={save.isPending} onClick={() => { setDraft(null); save.reset(); void query.refetch() }}>重新载入当前值</Button><Button type="submit" busy={save.isPending} disabled={!draft || stale || values.userOverrides.some(row => row.userId === 0)}>保存请求限制</Button></footer>
    </form>}
  </section>
}
