import { clamp, ray, type Material } from './optics.js'

const ns = 'http://www.w3.org/2000/svg'
type Attrs = Record<string, string | number>
function attrs(el: Element, values: Attrs) {
  for (const [key, value] of Object.entries(values)) {
    const next = String(value)
    if (el.getAttribute(key) !== next) el.setAttribute(key, next)
  }
}
function node<K extends keyof SVGElementTagNameMap>(parent: Element, name: K, values: Attrs = {}) {
  const child = document.createElementNS(ns, name)
  attrs(child, values)
  parent.appendChild(child)
  return child
}

// 唯一的 2D 画布只编码光线向量，不读取网页、图像或 GPU 的像素。
let encoder: HTMLCanvasElement | undefined
const fields = new Map<string, string>()
function pixels(w: number, h: number, r: number, m: Material, moving: boolean, range: number) {
  const density = Math.min(moving ? 2 : 1, 768 / w, 192 / h)
  const cw = Math.ceil(w * density),
    ch = Math.ceil(h * density)
  const key = [w, h, r, m.ior, m.thickness, m.curvature, moving].join(':')
  const cached = fields.get(key)
  if (cached) return cached
  encoder ??= document.createElement('canvas')
  encoder.width = cw
  encoder.height = ch
  const ctx = encoder.getContext('2d')!
  const frame = ctx.createImageData(cw, ch)
  const data = frame.data
  function write(k: number, dx: number, dy: number, mirror: number) {
    data[k] = 128 + dx
    data[k + 1] = 128 + dy
    data[k + 2] = 128 + mirror
    data[k + 3] = 255
  }
  // 曲面对两轴对称。先反转浮点位移再量化，避免饱和与舍入改变另一侧的颜色。
  for (let j = 0; j < ch / 2; j++) {
    const top = j * cw
    const bottom = (ch - j - 1) * cw
    const y = ((j + 0.5) / ch - 0.5) * h
    for (let i = 0; i < cw / 2; i++) {
      const p = ray(((i + 0.5) / cw - 0.5) * w, y, w, h, m, moving, r)
      const dx = (255 * p.x) / range
      const dy = (255 * p.y) / range
      const mirror = (255 * p.mirror) / range
      const right = cw - i - 1
      write((top + i) * 4, dx, dy, mirror)
      write((top + right) * 4, -dx, dy, mirror)
      write((bottom + i) * 4, dx, -dy, -mirror)
      write((bottom + right) * 4, -dx, -dy, -mirror)
    }
  }
  ctx.putImageData(frame, 0, 0)
  const url = encoder.toDataURL()
  if (fields.size >= 28) fields.delete(fields.keys().next().value!)
  fields.set(key, url)
  return url
}

let count = 0
// 标签面用普通 SVG filter；镜片底面用 backdrop-filter。两者共享同一张向量场。
export function createField(w: number, h: number, r: number, m: Material, moving: boolean, plane = false) {
  const range = Math.max(2, r * m.thickness * 2.1)
  const id = 'lg-ray-' + ++count
  const svg = document.createElementNS(ns, 'svg')
  attrs(svg, { width: 0, height: 0, 'aria-hidden': 'true', focusable: 'false' })
  svg.style.cssText = 'position:absolute;pointer-events:none;overflow:hidden'
  const filter = node(node(svg, 'defs'), 'filter', {
    id,
    filterUnits: 'userSpaceOnUse',
    primitiveUnits: 'userSpaceOnUse',
    'color-interpolation-filters': 'sRGB',
    x: 0,
    y: 0,
    width: w,
    height: h,
  })
  const image = node(filter, 'feImage', {
    href: pixels(w, h, r, m, moving, range),
    preserveAspectRatio: 'none',
    x: 0,
    y: 0,
    width: w,
    height: h,
    result: 'map',
  })
  if (plane) {
    node(filter, 'feFlood', { 'flood-color': 'rgb(128,128,128)', result: 'neutral' })
    node(filter, 'feComposite', { in: 'map', in2: 'neutral', operator: 'over', result: 'map' })
  }
  const transfer = node(filter, 'feComponentTransfer', { in: 'map', result: 'field' })
  for (const name of ['feFuncR', 'feFuncG', 'feFuncB'] as const)
    node(transfer, name, { type: 'linear', slope: 1, intercept: -0.5 / 255 })
  const rays: [SVGElement, number][] = []
  const sample = (result: string, channel: string, factor: number) => {
    rays.push([
      node(filter, 'feDisplacementMap', {
        in: 'SourceGraphic',
        in2: 'field',
        xChannelSelector: 'R',
        yChannelSelector: channel,
        scale: range * factor,
        result,
      }),
      factor,
    ])
  }
  if (moving && !plane && m.dispersion > 0) {
    // 各通道共用透明覆盖率。仅在曲率较大的区域有可见色差。
    for (const [i, color] of ['red', 'green', 'blue'].entries()) {
      sample('pass', 'G', 1 + (i - 1) * m.dispersion)
      const matrix = new Array(20).fill(0)
      matrix[6 * i] = 1
      matrix[18] = 1
      node(filter, 'feColorMatrix', { in: 'pass', values: matrix.join(' '), result: color })
    }
    node(filter, 'feBlend', { in: 'red', in2: 'green', mode: 'screen', result: 'rg' })
    node(filter, 'feBlend', { in: 'rg', in2: 'blue', mode: 'screen', result: 'through' })
  } else sample('through', 'G', 1)
  if (moving && m.reflection > 0) {
    sample('mirror', 'B', 1)
    // 只对反射分支低通，主透射与点击区域不变。压缩后的笔画不再变成碎线。
    node(filter, 'feGaussianBlur', {
      in: 'mirror',
      stdDeviation: plane ? '1.6 0.85' : '0.54',
      result: 'reflectedLight',
    })
    const rim = node(filter, 'feComponentTransfer', { in: 'field' })
    // 通过 B 与中性值的差值提取上下肩部。
    node(rim, 'feFuncB', { type: 'table', tableValues: '1 .96 .64 .22 .01 0 .01 .22 .64 .96 1' })
    node(filter, 'feColorMatrix', {
      values: '0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 ' + m.reflection * (plane ? 0.45 : 0.85) + ' 0 0',
      result: 'rim',
    })
    node(filter, 'feComposite', { in: 'reflectedLight', in2: 'rim', operator: 'in', result: 'echo' })
    node(filter, 'feComposite', { in: 'echo', in2: 'through', operator: 'over' })
  }
  let lastScale = NaN
  document.body.appendChild(svg)
  return {
    url: 'url("#' + id + '")',
    place(
      x: number,
      y: number,
      width: number,
      height: number,
      amplitude: number,
      railWidth: number,
      railHeight: number,
    ) {
      if (plane) {
        attrs(filter, { x: -8, y: -10, width: railWidth + 16, height: railHeight + 20 })
        attrs(image, { x: x - width / 2, y: y - height / 2, width, height })
      }
      const scale = range * clamp(amplitude, 0, 1.4)
      if (lastScale === scale) return
      lastScale = scale
      for (const [el, factor] of rays) el.setAttribute('scale', String(scale * factor))
    },
    dispose: () => svg.remove(),
  }
}

// 静态位移与宿主位置无关。活动镜片会逐帧移动场坐标，必须独占。
const stationary = new Map<string, { field: ReturnType<typeof createField>; refs: number }>()
export function staticField(w: number, h: number, r: number, m: Material) {
  const key = [w, h, r, m.ior, m.thickness, m.curvature].join('/')
  let entry = stationary.get(key)
  if (!entry) {
    entry = { field: createField(w, h, r, m, false), refs: 0 }
    stationary.set(key, entry)
  }
  entry.refs++
  return {
    url: entry.field.url,
    dispose() {
      if (--entry.refs === 0) {
        stationary.delete(key)
        entry.field.dispose()
      }
    },
  }
}
