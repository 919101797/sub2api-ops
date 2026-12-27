import { useRef, type PointerEvent, type MouseEvent } from 'react'

const item = 'a[href], [data-glass-option]'

// 正文滑动只移动当前指示器。直到完成手势才由路由决定当前页。
export function previewPage(bar: HTMLElement | null, at: number | null) {
  if (!bar) return
  const links = bar.querySelectorAll<HTMLElement>(item)
  bar.querySelector('[data-preview]')?.removeAttribute('data-preview')
  bar.toggleAttribute('data-lifted', at !== null)
  if (at === null) {
    bar.style.removeProperty('--preview-offset')
    return
  }
  const index = [...links].findIndex(link => link.hasAttribute('aria-current'))
  if (index >= 0) {
    const width = links[index]!.getBoundingClientRect().width
    bar.style.setProperty('--preview-offset', (at - index) * width + 'px')
  }
  links[Math.round(at)]?.setAttribute('data-preview', '')
}

// WebGL 手势由上游管理。纯 CSS 显示时仍可拖动分段选项，竖直滑动交给浏览器。
export function useRailGesture() {
  const drag = useRef<{ id: number; x: number; bar: HTMLElement; moved: boolean } | null>(null)
  const last = useRef(-Infinity)
  function down(e: PointerEvent<HTMLElement>) {
    if (e.button || !e.isPrimary || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return
    const bar = (e.target as Element).closest<HTMLElement>('[data-glass-host]')
    if (!bar || !bar.querySelector(item) || (bar.hasAttribute('data-glass-gesture') &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches)) return
    drag.current = { id: e.pointerId, x: e.clientX, bar, moved: false }
    bar.toggleAttribute('data-lifted', true)
  }
  function move(e: PointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (!d.moved && Math.abs(e.clientX - d.x) < 6) return
    if (!d.moved) d.bar.setPointerCapture?.(e.pointerId)
    d.moved = true
    const box = d.bar.getBoundingClientRect()
    const count = d.bar.querySelectorAll(item).length
    const pos = (e.clientX - box.left) * count / Math.max(box.width, 1) - .5
    previewPage(d.bar, Math.max(0, Math.min(count - 1, pos)))
  }
  function end(e: PointerEvent<HTMLElement>) {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    drag.current = null
    const target = d.bar.querySelector<HTMLElement>('[data-preview]')
    previewPage(d.bar, null)
    if (d.bar.hasPointerCapture?.(d.id)) d.bar.releasePointerCapture(d.id)
    if (d.moved && e.type === 'pointerup') {
      last.current = performance.now()
      target?.click()
    }
  }
  function click(e: MouseEvent<HTMLElement>) {
    if (e.detail && performance.now() - last.current < 400) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
  return { onPointerDown: down, onPointerMove: move, onPointerCancel: end,
    onPointerUp: end, onLostPointerCapture: end, onClickCapture: click }
}
