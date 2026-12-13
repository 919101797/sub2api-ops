import type { GlassScene } from '../src/index.js'
export const scenes = ['流彩', '色块', '网格', '文字', '山海', '纯色'] as const
const colors = ['#e34275', '#ff7059', '#ffc667', '#251f40', '#4185e3', '#51bfb8', '#008892']
const stops = ['#23194a', '#7142df', '#f567b5', '#ff7759', '#fbb986', '#2ca3cc', '#1e65c4', '#142449']
export function paintScene(canvas: HTMLCanvasElement, scene: GlassScene, mode: string, running: boolean) {
  const g = canvas.getContext('2d', { alpha: false })!
  const image = new Image()
  let w = 0,
    h = 0,
    frame = 0,
    t = 0,
    last = 0,
    nextPaint = 0,
    visible = false,
    gridPhase = NaN
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  function render() {
    // 静态网格宽度为整像素。一帧没有跨过下一个像素时，上一帧仍是准确的取样源。
    if (mode === '网格') {
      const next = Math.round(10 * Math.sin(t))
      if (next === gridPhase) return
      gridPhase = next
    }
    g.fillStyle = '#17171c'
    g.fillRect(0, 0, w, h)
    if (mode === '流彩') {
      const shift = 0.062 * Math.sin(t)
      // 只填充当前弧线和下一条色带之间的区域。
      for (let i = 0; i < 7; i++) {
        const x = ((i - 1 + shift) * w) / 5
        g.beginPath()
        const sw = w / 5
        g.moveTo(x - 0.6 * sw, -1)
        const bend = 0.64 * Math.sin(i * 1.2 + t * 0.69)
        g.bezierCurveTo(x + sw * bend, h * 0.35, x + sw * (bend - 1.6), h * 0.69, x + 0.21 * sw, h + 1)
        // 下一条色带的控制点最远为 x + 1.64 * sw，超出部分一定会被覆盖。
        const right = i === 6 ? w + 1 : x + sw * 1.65
        g.lineTo(right, h + 1)
        g.lineTo(right, -1)
        g.closePath()
        const grad = g.createLinearGradient(x - sw * 0.56, h * 0.24, x + sw * 0.39, h * 0.79)
        grad.addColorStop(0, stops[i]!)
        grad.addColorStop(0.48, stops[i + 1]!)
        grad.addColorStop(1, stops[i]!)
        g.fillStyle = grad
        g.fill()
      }
      const tone = g.createLinearGradient(0, 0, 0, h)
      tone.addColorStop(0, '#10092d44')
      tone.addColorStop(0.48, '#1e0b1208')
      tone.addColorStop(1, '#0d103dd9')
      g.fillStyle = tone
      g.fillRect(0, 0, w, h)
    } else if (mode === '色块') {
      const sw = Math.max(95, w / 7)
      for (let i = -2; i < w / sw + 2; i++) {
        g.fillStyle = colors[(i + 7) % 7]!
        g.fillRect(w / 2 + sw * (i - 3 + Math.sin(t) * 0.54), 0, sw - 5, h)
      }
    } else if (mode === '网格') {
      g.fillStyle = '#080808'
      g.fillRect(0, 0, w, h)
      g.fillStyle = '#fff'
      for (let x = -20; x < w; x += 16) g.fillRect(x + gridPhase, 0, 1, h)
      for (let y = 0; y < h; y += 16) g.fillRect(0, y, w, 1)
    } else if (mode === '文字') {
      g.fillStyle = '#f28e66'
      g.font = 'bold 46px Manrope Variable, PingFang SC'
      for (let j = 0; j < h + 50; j += 54)
        g.fillText('浮光  A B C   1 2 3  Liquid Glass  4 5 6   光影   Optical  7 8 9', -60 + Math.sin(t) * 55, j)
    } else if (mode === '山海' && image.naturalWidth) {
      const scale = Math.max(w / image.width, h / image.height) * 1.1
      g.drawImage(
        image,
        (w - image.width * scale) / 2 + Math.sin(t) * w * 0.035,
        (h - image.height * scale) / 2,
        image.width * scale,
        image.height * scale,
      )
    }
    scene.present(canvas)
  }
  // 流彩和山海是缓慢移动的测试素材。限制素材重画，不限制镜片绘制或外部场景提交。
  const interval = mode === '流彩' || mode === '山海' ? 1000 / 60 : 0
  function tick(now: number) {
    frame = 0
    if (document.hidden || !visible) return
    if (last) t += Math.min(0.05, (now - last) / 1000) * 0.84
    last = now
    if (!interval || now + 0.8 >= nextPaint) {
      render()
      nextPaint = nextPaint ? Math.max(nextPaint + interval, now + interval / 2) : now + interval
    }
    if (running && !reduce.matches && mode !== '纯色') frame = requestAnimationFrame(tick)
  }
  function sync() {
    if (frame) cancelAnimationFrame(frame)
    frame = last = nextPaint = 0
    if (document.hidden || !visible) return
    gridPhase = NaN
    w = canvas.clientWidth
    h = canvas.clientHeight
    if (!w || !h) return
    const dpr = Math.min(2, devicePixelRatio, Math.sqrt(2_200_000 / (w * h)))
    canvas.width = Math.round(w * dpr)
    canvas.height = Math.round(h * dpr)
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    tick(performance.now())
  }
  const resize = new ResizeObserver(() => {
    if (visible && (canvas.clientWidth !== w || canvas.clientHeight !== h)) sync()
  })
  resize.observe(canvas)
  const view = new IntersectionObserver((entries) => {
    const next = entries.at(-1)!.isIntersecting
    if (visible === next) return
    visible = next
    sync()
  })
  view.observe(canvas)
  if (mode === '山海') {
    image.onload = sync
    image.src = new URL('./tide.svg', import.meta.url).href
  }
  document.addEventListener('visibilitychange', sync)
  reduce.addEventListener('change', sync)
  return () => {
    scene.present(null)
    image.onload = null
    resize.disconnect()
    view.disconnect()
    if (frame) cancelAnimationFrame(frame)
    document.removeEventListener('visibilitychange', sync)
    reduce.removeEventListener('change', sync)
  }
}
