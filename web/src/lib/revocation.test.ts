import {expect, it, vi} from 'vitest'
import { api } from './api'
it('仅在管理员会话被撤销时响应 403 并清空会话', async () => {
  const exit = vi.fn()
  window.addEventListener('sub2api-ops:unauthorized',exit)
  const fetch = vi.fn()
  vi.stubGlobal('fetch',fetch)
  try {
    for (const code of ['origin_denied','session_revoked']) {
      fetch.mockResolvedValueOnce(Response.json({code},{status:403}))
      await expect(api.dashboard()).rejects.toThrow()
      expect(exit).toHaveBeenCalledTimes(code==='session_revoked'?1:0)
    }
  } finally {window.removeEventListener('sub2api-ops:unauthorized',exit);vi.unstubAllGlobals()}
})
