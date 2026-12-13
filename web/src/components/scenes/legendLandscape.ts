import { getHorizonTexture, getMoonCloudTexture, hash } from './cosmicTextures'
import { legendFrame, type LegendStyle } from './legendStory'
import type { MotionState } from './types'

export type Brush = CanvasRenderingContext2D
export const tau = Math.PI * 2

// 全景图按实测分界线各留两像素，避免相邻天色在缩小时串边。
const skies = { kunpeng: [0, 413], kuafu: [420, 411], qixi: [838, 416] } as const

// 近景的 100 单位对应画心半径。天际线保持在主体后方，左右给镜头横移留出余量。
export function stage(c: Brush, motion: MotionState, width: number, height: number, style: LegendStyle) {
  const { x, y, radius } = legendFrame(width, height)
  const unit = radius / 100, p = motion.sceneProgress
  const dx = (motion.x - 0.58) * 12, dy = (motion.y - 0.5) * 8
  const [sy, sh] = skies[style]
  const plate = getHorizonTexture()
  const wide = Math.max(width * 1.14, (y + radius * 1.22) * 2.95)
  const tall = wide * sh / 1254
  const center = style === 'kuafu' ? 0.68 + Math.min(p, 0.6) * 0.21 : 0.74 - 0.04 * p
  const left = Math.max(width - wide, Math.min(0, x - center * wide + dx * unit))
  const top = Math.min(-8, y - tall * 0.54 + (12 * p + dy) * unit)
  if (plate.naturalWidth) {
    c.drawImage(plate, 0, sy, 1254, sh, left, top, wide, tall)
    // 山脚在数据窗下方消隐，长屏也没有水平接缝。
    const floor = top + tall
    c.globalCompositeOperation = 'destination-out'
    c.fillStyle = shade(c, floor - tall * 0.24, floor - 1, '#0000', '#000')
    c.fillRect(0, floor - tall * 0.24, width, tall * 0.24 + 2)
    c.globalCompositeOperation = 'source-over'
  }
  c.translate(x, y)
  c.scale(unit, unit)
  c.lineCap = c.lineJoin = 'round'
  return { dx, dy, left: -x / unit, right: (width - x) / unit, bottom: (height - y) / unit, top: -y / unit }
}

export function wash(c: Brush, x: number, y: number, r: number, inner: string, outer: string) {
  if (r <= 0) return
  const color = c.createRadialGradient(x, y, 0, x, y, r)
  color.addColorStop(0, inner)
  color.addColorStop(0.44, outer)
  color.addColorStop(1, outer.slice(0, 7) + '00')
  c.fillStyle = color
  c.fillRect(x - r, y - r, r * 2, r * 2)
}

export function shade(c: Brush, y: number, bottom: number, ...colors: string[]) {
  const fill = c.createLinearGradient(0, y, 0, bottom)
  colors.forEach((v, i) => fill.addColorStop(i / (colors.length - 1), v))
  return fill
}

export function disc(c: Brush, x: number, y: number, r: number, color: string | CanvasGradient) {
  c.beginPath()
  c.arc(x, y, r, 0, tau)
  c.fillStyle = color
  c.fill()
}

export function stroke(c: Brush, color: string | CanvasGradient, width: number) {
  c.lineWidth = width
  c.strokeStyle = color
  c.stroke()
}

export function cloud(c: Brush, x: number, y: number, w: number, h: number, alpha: number) {
  const image = getMoonCloudTexture()
  if (!image.naturalWidth || alpha <= 0) return
  c.save()
  c.globalAlpha *= alpha
  c.drawImage(image, x - w / 2, y - h / 2, w, h)
  c.restore()
}

export function motes(c: Brush, p: number, tint: string, drift: number) {
  c.fillStyle = tint
  c.beginPath()
  for (let i = 0; i < 170; i++) {
    const z = hash(i, 95), size = 0.09 + z ** 4 * 0.52
    const x = hash(i, 63) * 425 - 243 + Math.sin(p * 8 + i) * z * 11
    const y = hash(i, 72) * 330 - 123 - z * p * drift
    c.moveTo(x + size, y)
    c.arc(x, y, size, 0, tau)
  }
  c.fill()
}
