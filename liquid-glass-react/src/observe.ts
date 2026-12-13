// 在一个文档中共享观察器。轨道与镜片可同时订阅同一元素。
const contrast = '(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)'
// 同一批次读取尺寸后再插入 SVG、写样式，避免每次测量都刷新布局。
type Write = (() => void) | void
function batch<T>(items: Iterable<T>, read: (item: T) => Write) {
  const writes: (() => void)[] = []
  for (const item of items) {
    const write = read(item)
    if (write) writes.push(write)
  }
  for (const write of writes) write()
}
type Watch = {
  resize: () => Write
  view: (visible: boolean) => Write
  blur: () => void
  reset: () => Write
}
type Registry = Map<Element, Set<Watch>>
function add(
  map: Registry,
  observer: ResizeObserver | IntersectionObserver | undefined,
  el: Element,
  watch: Watch,
) {
  let bucket = map.get(el)
  if (!bucket) {
    map.set(el, (bucket = new Set()))
    observer?.observe(el)
  }
  bucket.add(watch)
  return () => {
    bucket.delete(watch)
    if (!bucket.size) {
      map.delete(el)
      observer?.unobserve(el)
    }
  }
}

function createPool() {
  const all = new Set<Watch>()
  const sizes: Registry = new Map(),
    views: Registry = new Map()
  const reduce = matchMedia('(prefers-reduced-motion: reduce), ' + contrast)
  const solid = matchMedia(contrast)
  const layout = new ResizeObserver((entries) => {
    const dirty = new Set<Watch>()
    for (const { target } of entries) sizes.get(target)?.forEach((w) => dirty.add(w))
    batch(dirty, (w) => w.resize())
  })
  const view =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver((entries) => {
          const latest = new Map<Watch, boolean>()
          for (const e of entries) views.get(e.target)?.forEach((w) => latest.set(w, e.isIntersecting))
          batch(latest, ([w, visible]) => w.view(visible))
        })
  const reset = () => batch(all, (w) => w.reset())
  const blur = () => all.forEach((w) => w.blur())
  document.addEventListener('visibilitychange', reset)
  window.addEventListener('blur', blur)
  reduce.addEventListener('change', reset)
  solid.addEventListener('change', reset)
  return {
    reduce,
    solid,
    watch(host: Element, targets: Element[], watch: Watch) {
      all.add(watch)
      const stops = [add(views, view, host, watch), ...targets.map((el) => add(sizes, layout, el, watch))]
      return () => {
        for (const stop of stops) stop()
        all.delete(watch)
        if (all.size) return
        layout.disconnect()
        view?.disconnect()
        document.removeEventListener('visibilitychange', reset)
        window.removeEventListener('blur', blur)
        reduce.removeEventListener('change', reset)
        solid.removeEventListener('change', reset)
        pool = undefined
      }
    },
  }
}
let pool: ReturnType<typeof createPool> | undefined
export function observations() {
  return (pool ??= createPool())
}
