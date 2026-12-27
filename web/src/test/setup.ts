import '@testing-library/jest-dom/vitest'
import { vi } from 'vitest'

if (typeof window !== 'undefined') {
  window.scrollTo = vi.fn()
  // jsdom 的 popover 默认样式无法正确反映 top layer，使用 SDK 的常规 DOM 模式。
  const popoverStyle = document.createElement('style')
  popoverStyle.textContent = '[popover][data-open] { display: block !important }'
  document.head.append(popoverStyle)
  // UI SDK 依赖可见性判断来循环焦点，jsdom 不生成布局矩形。
  Element.prototype.checkVisibility ??= function () {
    return !this.closest('[hidden], [inert]') && getComputedStyle(this).display !== 'none'
      && getComputedStyle(this).visibility !== 'hidden'
  }
  if (!document.timeline) Object.defineProperty(document, 'timeline', { value: { currentTime: null } })
  Element.prototype.getAnimations ??= () => []
  Element.prototype.animate ??= vi.fn(() => ({
    cancel: vi.fn(), finish: vi.fn(), finished: Promise.resolve(), addEventListener: vi.fn(),
  })) as unknown as typeof Element.prototype.animate
  // jsdom 没有图形上下文，在这里测试上游库的无 WebGL 模式。
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as typeof HTMLCanvasElement.prototype.getContext
  HTMLElement.prototype.scrollIntoView ??= vi.fn()
  // jsdom 没有布局引擎，控件按需在测试中指定实际尺寸。
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.defineProperty(window, 'matchMedia', { writable: true, value: vi.fn((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn() })) })
}
