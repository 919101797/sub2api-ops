import { expect, it, vi } from 'vitest'
import { prepareCosmicTextures } from './cosmicTextures'

it('场景-008-41/92：打开缩略图不解码其他镜头，展开后复用已就绪的纹理', async () => {
  const loads: string[] = []
  vi.stubGlobal('Image', class {
    src = ''
    async decode() { loads.push(this.src) }
  })
  try {
    await Promise.all([prepareCosmicTextures('moon', 'preview'), prepareCosmicTextures('qixi', 'preview')])
    expect(loads.some(url => url.includes('crew-rocket'))).toBe(true)
    expect(loads.some(url => url.includes('lunar-ground'))).toBe(false)
    expect(loads.some(url => url.includes('moon-palace'))).toBe(false)
    await Promise.all([prepareCosmicTextures('moon'), prepareCosmicTextures('moon')])
    expect(loads.some(url => url.includes('lunar-ground'))).toBe(true)
    expect(loads.some(url => url.includes('moon-palace'))).toBe(true)
    expect(new Set(loads).size).toBe(loads.length)
  } finally {
    vi.unstubAllGlobals()
  }
})
