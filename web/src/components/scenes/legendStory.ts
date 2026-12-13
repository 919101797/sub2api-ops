import { storyEase as ease } from './mythStory'

export type LegendStyle = 'kunpeng' | 'kuafu' | 'qixi'
export const isLegend = (style: string): style is LegendStyle =>
  style === 'kunpeng' || style === 'kuafu' || style === 'qixi'

// 以画心为原点。让手势热点与画面使用同一个坐标，超宽屏上也不沉入数据窗。
export function legendFrame(w: number, h: number) {
  const compact = w < 650
  const radius = compact ? Math.min(w * 0.212, h * 0.14, 111) : Math.min(w * 0.246, h * 0.222, 224)
  return {
    x: w * (compact ? 0.765 : 0.735),
    y: compact ? 74 + radius * 0.756 : Math.min(305, Math.max(192, h * 0.32)),
    radius,
  }
}

export function flight(p: number) {
  const rise = ease(0.05, 0.52, p), spread = ease(0.395, 0.68, p)
  const glide = ease(0.56, 1, p)
  return {
    x: -13 + 23 * rise - 16 * glide,
    y: 14 - 27 * rise + glide * 9 + Math.sin(p * 14) * 3,
    water: -97 + 236 * ease(0.19, 0.74, p),
    sea: 1 - ease(0.55, 0.705, p),
    spray: ease(0.32, 0.424, p) * (1 - ease(0.45, 0.69, p)),
    spread, rise, glide,
    light: 0.12 + 0.51 * ease(0.28, 0.81, p),
    warmth: 0.04 + 0.72 * ease(0.36, 0.92, p),
  }
}

export function pursuit(p: number) {
  const plant = ease(0.38, 0.56, p)
  // 最后一步逐渐减速，脚步、近景和长发同时停下。
  const t = Math.min(1, Math.max(0, (p - 0.36) / 0.2))
  const stride = (Math.min(p, 0.36) + 0.2 * t * (1 - t * t + 0.5 * t ** 3)) * 6.5
  const grow = ease(0.555, 0.867, p), bloom = ease(0.723, 0.975, p)
  return {
    stride, plant, grow, bloom,
    root: { x: 8 + (1 - plant) * (-26 + 12 * ease(0, 0.46, p) - Math.cos(stride * Math.PI * 2) * 21), y: 44 - 13 * (1 - plant) },
    sunset: ease(0.18, 0.81, p),
    light: 0.3 + 0.24 * Math.sin(p * Math.PI) + 0.28 * bloom,
    warmth: 0.48 + 0.44 * ease(0, 0.52, p) - 0.56 * bloom,
  }
}

export function reunion(p: number) {
  const walk = ease(0.63, 0.966, p)
  return {
    walk,
    bridge: ease(0.18, 0.63, p),
    knot: ease(0.888, 1, p),
    light: 0.14 + 0.24 * ease(0.12, 0.6, p) + 0.23 * walk,
    warmth: 0.12 + 0.54 * walk,
  }
}

export const bridgeHeight = (x: number) => 18 + x * x * 0.004

export function magpie(id: number, p: number) {
  const side = id < 13 ? -1 : 1
  const slot = id % 13
  const land = ease(0.012 + slot * 0.021, 0.295 + slot * 0.027, p)
  const arc = Math.sin(Math.PI * land)
  const x = side * (12.5 - slot) * 5.85
  return {
    x: x + side * ((90 + slot * 7.5) * (1 - land) - arc * (10 + 5 * Math.sin(id))),
    y: bridgeHeight(x) + (1 - land) * (34 * Math.cos(id * 2.3) - 27) - arc * (24 + 14 * Math.sin(id * 7)),
    land, side,
    wing: Math.sin(p * 87 + id * 3.1) * (1 - land) + land * 0.28,
  }
}

export const legendStory = { kunpeng: flight, kuafu: pursuit, qixi: reunion }
