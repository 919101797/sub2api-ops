import { expect, it, vi } from 'vitest'
import { observeGlassTheme } from '../src/engine'

it('场景-008-99：光照帧不重采样玻璃，明暗、皮肤、类名和颜色方案变化仍生效', async () => {
  const root = document.createElement('div')
  const refresh = vi.fn()
  const observer = observeGlassTheme(root, refresh)
  try {
    for (const name of ['--eclipse-darkness', '--cosmic-light', '--scene-engagement']) {
      root.style.setProperty(name, '42%')
      await Promise.resolve()
    }
    expect(refresh).not.toHaveBeenCalled()
    root.dataset.theme = 'dark'
    root.style.colorScheme = 'dark'
    await Promise.resolve()
    expect(refresh).toHaveBeenCalledTimes(1)
    root.dataset.style = 'moon'
    await Promise.resolve()
    root.classList.add('light')
    await Promise.resolve()
    root.style.colorScheme = 'light'
    await Promise.resolve()
    expect(refresh).toHaveBeenCalledTimes(4)
  } finally {
    observer.disconnect()
  }
})
