import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { initializeAppearance } from './Appearance'
beforeEach(() => {
  const saved = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => saved.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())
describe('皮肤偏好', () => {
  it.each(['plain', 'orbital', 'quantum', 'aurora', 'kunpeng', 'kuafu', 'qixi', 'moon', 'galaxy', 'nebula'])('场景-008-17：继续原有的 %s 皮肤选择', (style) => {
    localStorage.setItem('sub2api-ops-appearance-v1', JSON.stringify({ theme: 'dark', style }))
    expect(initializeAppearance()).toEqual({ theme: 'dark', style })
    expect(document.documentElement.dataset.style).toBe(style)
  })
  it('场景-008-50：首次进入没有场景，保留明亮模式', () => {
    expect(initializeAppearance()).toEqual({ theme: 'light', style: 'plain' })
  })
  it.each(['lake', 'ferrofluid', 'lighttunnel', 'tidal', 'unknown'])('场景-008-17：已移除或未知场景 %s 不影响深色偏好', (style) => {
    localStorage.setItem('sub2api-ops-appearance-v1', JSON.stringify({ theme: 'dark', style }))
    expect(initializeAppearance()).toEqual({ theme: 'dark', style: 'plain' })
    expect(document.documentElement.dataset.style).toBe('plain')
    expect(document.documentElement.dataset.theme).toBe('dark')
  })
  it('场景-008-50：默认深色下页面、面板、输入框均采用中性灰', () => {
    localStorage.setItem('sub2api-ops-appearance-v1', JSON.stringify({ theme: 'dark', style: 'plain' }))
    initializeAppearance()
    const sheet = document.createElement('style')
    sheet.textContent = readFileSync('web/src/styles/tokens.css', 'utf8')
    document.head.append(sheet)
    try {
      const css = getComputedStyle(document.documentElement)
      for (const token of ['--canvas', '--surface-drawer', '--surface-control']) {
        const sample = document.createElement('div')
        sample.style.color = css.getPropertyValue(token)
        const [red, green, blue] = sample.style.color.match(/\d+/g)!.map(Number)
        expect([green, blue], token).toEqual([red, red])
        expect(red, token).toBeLessThan(64)
      }
    } finally {
      sheet.remove()
    }
  })
})
