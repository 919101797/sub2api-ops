import { z } from 'zod'
import type { AccountConfig, ServiceConfig } from '../../shared/contracts.js'
import type { OpenAIQuota, Sub2ApiClient } from '../sub2api-client.js'
import type { StateStore } from '../store.js'

const timestamp = z.iso.datetime({ offset: true })
const uncertain = '重置卡使用结果不明，请核对上游记录，本次临期不再自动用卡'

export function planResetCredit(
  credits: OpenAIQuota['rate_limit_reset_credits'],
  settings: ServiceConfig['resetSync'],
  accountId: number,
  store: StateStore,
) {
  if (!settings.autoUseResetCredit) return
  const now = Date.now()
  const last = store.resetCreditUse(accountId)
  if (last?.outcome === 'pending' && last.expiresAt > now) throw new Error(uncertain)
  if (!credits || !Number.isInteger(credits.available_count) || credits.available_count <= 0
    || !Array.isArray(credits.credits)) return

  // 本次至多用一张，同时记下下一次需要重新查询配额的时间。
  const lead = settings.resetCreditLeadMinutes * 60_000
  let expiresAt: number | undefined
  let nextCheckAt = Infinity
  for (const credit of credits.credits) {
    const date = timestamp.safeParse(credit?.expires_at)
    if (!date.success) continue
    const millis = Date.parse(date.data)
    // 无可用的卡 ID，上游可能扣掉另一张卡，已触发的临期时间不能反复使用。
    if (!Number.isFinite(millis) || millis <= now || (last && millis <= last.expiresAt)) continue
    if (millis - lead > now) nextCheckAt = Math.min(nextCheckAt, millis - lead)
    else if (expiresAt === undefined || millis < expiresAt) expiresAt = millis
  }
  return { expiresAt, nextCheckAt }
}

export async function useResetCredit(
  account: AccountConfig,
  accountId: number,
  expiresAt: number,
  client: Sub2ApiClient,
  store: StateStore,
) {
  const now = Date.now()
  if (expiresAt <= now) return
  await store.update(draft => {
    const uses = draft.resetCreditUses ??= {}
    for (const [id, use] of Object.entries(uses)) {
      if (use.expiresAt <= now) delete uses[Number(id)]
    }
    uses[accountId] = { expiresAt, outcome: 'pending' }
  })
  if (expiresAt <= Date.now()) return

  let outcome: 'redeemed' | 'unavailable'
  try {
    outcome = await client.useResetCredit(accountId)
    await store.update(draft => { draft.resetCreditUses![accountId]!.outcome = outcome })
  } catch {
    // 超时与回执写入失败都不能证明没有扣卡，保留已持久化的在途标记。
    throw new Error(uncertain)
  }
  await store.addEvent({
    category: 'reset', accountKey: account.key,
    severity: outcome === 'redeemed' ? 'success' : 'warning',
    summary: account.label + (outcome === 'redeemed' ? '：检测到临期卡，已自动使用一张重置卡' : '：上游已无可用重置卡'),
    details: { expiresAt: new Date(expiresAt).toISOString() },
  })
}
