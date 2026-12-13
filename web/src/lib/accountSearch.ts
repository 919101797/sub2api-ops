import type { AccountRuntime } from '@shared/contracts'

export function matchesAccount(account: AccountRuntime, query: string) {
  const keyword = query.trim().toLowerCase()
  if (!keyword) return true
  return [account.label, account.email, String(account.accountId ?? '')].some((value) =>
    value.toLowerCase().includes(keyword),
  )
}
