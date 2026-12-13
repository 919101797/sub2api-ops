import { getHorizonTexture, getImmortalsTexture, getSpringTexture, hash } from './cosmicTextures'
import { pursuit } from './legendStory'
import { storyEase as ease } from './mythStory'
import { disc, motes, shade, stage, stroke, wash, tau, type Brush } from './legendLandscape'
import type { DrawScene } from './types'

type Chase = ReturnType<typeof pursuit>

// 以落足点和掌心为约束，膝、肘向相反方向弯曲。关节接近伸直时逐渐减小弯曲量。
function limb(c: Brush, x: number, y: number, endX: number, endY: number, bone: number, width: number, arm: boolean) {
  const reach = Math.hypot(endX - x, endY - y)
  const bend = (arm ? -1 : 1) * Math.sqrt(Math.max(0, bone * bone - reach * reach / 4)) / Math.max(0.01, reach)
  const midX = (x + endX) / 2 + (endY - y) * bend
  const midY = (y + endY) / 2 - (endX - x) * bend
  const segment = (ax: number, ay: number, bx: number, by: number, thickness: number) => {
    c.save()
    c.translate(ax, ay)
    c.rotate(Math.atan2(by - ay, bx - ax))
    c.scale(Math.hypot(by - ay, bx - ax), thickness)
    c.beginPath()
    c.moveTo(0, -0.45)
    c.bezierCurveTo(0.33, -0.57, 0.76, -0.22, 1, -0.2)
    c.lineTo(1, 0.18)
    c.bezierCurveTo(0.66, 0.16, 0.36, 0.67, 0, 0.41)
    c.quadraticCurveTo(-0.21, 0, 0, -0.45)
    c.fillStyle = shade(c, -0.51, 0.47, '#94603b', '#3d231a', '#281816', '#180f10')
    c.fill()
    c.restore()
  }
  segment(x, y, midX, midY, width)
  segment(midX, midY, endX, endY, width * 0.76)
  disc(c, midX, midY, width * 0.24, '#3c2114')
}

function giant(c: Brush, story: Chase, p: number, angle: number) {
  const { stride, plant, root } = story
  const phase = stride * tau, collapse = ease(0.46, 0.68, p)
  const x = -31 + 16 * ease(0, 0.5, p), y = 0.5 + Math.sin(phase * 2) * 2 + 87 * collapse
  for (const near of [false, true]) {
    const cycle = (stride + (near ? 0.54 : 0.04)) % 1
    const swing = Math.max(0, (cycle - 0.38) / 0.62)
    const foot = x + 14 - cycle * 76 + 76 * ease(0.02, 0.98, swing)
    const lift = Math.sin(swing * Math.PI) ** 2
    const ankle = 42 - 20 * lift
    limb(c, x, y, foot, ankle, 24, 11.2, false)
    c.save()
    c.translate(foot, ankle)
    c.rotate(lift * 1.1)
    c.beginPath()
    c.moveTo(-2, -1)
    c.quadraticCurveTo(2, -2, 4, 0)
    c.bezierCurveTo(7, 1, 10, 0, 8, 2.7)
    c.lineTo(-2, 2.7)
    c.fillStyle = '#261710'
    c.fill()
    c.restore()
  }
  const lean = 0.26 + Math.sin(phase) * 0.046 + collapse * 0.83
  const reach = Math.cos(phase) * (1 - plant)
  const shoulder = x + Math.sin(lean) * 25, top = y - Math.cos(lean) * 25
  const hand = shoulder + 26 + reach * 4, palm = top - 5 - 13 * reach + collapse * 9
  limb(c, shoulder, top, hand, palm, 17.8, 7, true)
  c.save()
  c.translate(hand, palm)
  c.rotate(-0.54 - reach * 0.25)
  for (let i = 0; i < 5; i++) {
    c.beginPath()
    c.moveTo(-0.5, -1.1 + i * 0.56)
    c.quadraticCurveTo(3.3, 0.45 * i - 1, i ? 7.6 - Math.abs(2 - i) * 0.86 : 3.7, i ? i - 2.5 : -3.2)
    stroke(c, '#542813', 0.95)
  }
  c.restore()

  const image = getImmortalsTexture()
  c.save()
  c.translate(x, y)
  c.rotate(lean)
  if (image.naturalWidth) c.drawImage(image, 0, 0, 578, 875, -15, -45, 31.7, 48)
  c.restore()
  // 迎风一侧贴住大腿，背风一侧两道布边以不同相位飘起。
  const flutter = (1 - plant) * Math.sin(phase - 1.3) * 3.8
  const knee = Math.sin(phase + 0.4) * 3
  c.save()
  c.translate(x, y)
  c.beginPath()
  c.moveTo(-10, -4)
  c.bezierCurveTo(-17, 4, -23, -1, -33, 9 + flutter)
  c.bezierCurveTo(-24, 5 + flutter, -22, 13, -16, 10)
  c.quadraticCurveTo(-19, 15, -22, 16 - flutter)
  c.bezierCurveTo(-13, 11, -9, 17, -2, 14 + knee)
  c.bezierCurveTo(2, 12 + knee, 6, 7, 13 + knee, 8)
  c.quadraticCurveTo(12, 3, 8, -4)
  c.fillStyle = shade(c, -4, 17, '#301b13', '#1f1514', '#371e16')
  c.fill()
  for (let i = 0; i < 9; i++) {
    const u = i / 8
    c.beginPath()
    c.moveTo(-10 + 18 * u, -3)
    c.quadraticCurveTo(-12 + u * 21, 2, -24 + 34 * u + knee * u, 8 + flutter * (1 - u))
    stroke(c, i % 2 ? '#140d0d80' : '#bb815721', 0.6 + hash(i, 18))
  }
  c.beginPath()
  c.moveTo(-10, -4)
  c.quadraticCurveTo(-2, -1, 8, -4.6)
  stroke(c, '#5b3926', 1.6)
  c.restore()
  const grip = 44 - 31 * collapse
  const hx = root.x + Math.sin(angle) * grip, hy = root.y - Math.cos(angle) * grip
  limb(c, shoulder - 5, top + 1, hx, hy, 16.3, 8.5, true)
  disc(c, hx, hy, 2.43, '#67351c')
}

// 树根的原图坐标为 (1010, 985)。在独立的透明层上沿树干、两侧枝杈依次显影。
let canopy: HTMLCanvasElement | undefined
function peachTree(c: Brush, story: Chase, angle: number) {
  const { root, grow, bloom } = story
  c.save()
  c.translate(root.x, root.y)
  c.rotate(angle)
  if (grow < 0.7) {
    c.globalAlpha = 1 - ease(0.15, 0.7, grow)
    c.beginPath()
    c.moveTo(-1, 2)
    c.bezierCurveTo(0, -14, 3, -28, -1, -42)
    c.lineTo(-0.7, -59)
    c.lineTo(1.3, -61)
    c.quadraticCurveTo(3.6, -38, 2.7, -25)
    c.lineTo(0.9, 2)
    c.fillStyle = '#3d2011'
    c.fill()
    stroke(c, '#dd9e5975', 0.44)
    c.globalAlpha = 1
  }
  const image = grow > 0 ? getSpringTexture() : null
  if (image?.naturalWidth) {
    if (!canopy) {
      canopy = document.createElement('canvas')
      canopy.width = 768
      canopy.height = 512
    }
    const layer = canopy.getContext('2d')
    const growth = grow * 0.61 + bloom * 0.39
    if (layer && growth < 1) {
      layer.clearRect(0, 0, 768, 512)
      layer.drawImage(image, 0, 0, 768, 512)
      const radius = 1040 * growth
      const mask = layer.createRadialGradient(505, 492, 0, 505, 492, radius)
      mask.addColorStop(0, '#000')
      mask.addColorStop(0.7, '#000')
      mask.addColorStop(1, '#0000')
      layer.globalCompositeOperation = 'destination-in'
      layer.fillStyle = mask
      layer.fillRect(0, 0, 768, 512)
      layer.globalCompositeOperation = 'source-over'
    }
    const scale = 0.12 + bloom * 0.008
    c.drawImage(layer && growth < 1 ? canopy : image, -1010 * scale, -985 * scale, 1536 * scale, 1024 * scale)
  }
  c.restore()
}

export const drawKuafu: DrawScene = (c, motion, w, h) => {
  const p = motion.sceneProgress, story = pursuit(p)
  const { stride, bloom, sunset, plant } = story
  const { dx, dy, left, right, bottom } = stage(c, motion, w, h, 'kuafu')
  const sunX = 36 - sunset * 53 + dx * 0.65, sunY = -29 + sunset * 24 + dy * 0.4
  wash(c, sunX, sunY, 157, '#fff0a1ee', '#ff912a94')
  wash(c, sunX, sunY, 87, '#ffffec', '#ffcf617c')
  disc(c, sunX, sunY, 36 + sunset * 19, shade(c, sunY - 38, sunY + 42, '#fffddb', '#ffda89ed', '#ff892573'))
  const angle = (1 - plant) * (-0.15 - 0.18 * Math.sin(stride * tau))
  if (p < 0.68) {
    giant(c, story, p, angle)
    wash(c, -49, 45, 48, '#bc754950', '#e0995935')
  }

  // 脚下的山梁与落足同速。前山越过画面时遮住身影，木杖仍在前景。
  const hills = getHorizonTexture()
  c.save()
  const bank = 25 * ease(0.5, 0.65, p)
  c.beginPath()
  c.moveTo(left, 51 - bank)
  for (let x = Math.max(-580, left); x <= Math.min(right, 412); x += 1.2) {
    const u = x + stride * 76
    const slope = Math.sin(u * 0.066) * 5 + Math.sin(u * 0.14) * 2 + Math.cos(u * 0.33)
    c.lineTo(x, 44 + ease(18, 84, Math.abs(x)) * slope + 0.42 * Math.sin(u * 0.67) + 0.13 * Math.cos(u * 1.11) - bank)
  }
  c.lineTo(right, 48 - bank)
  c.lineTo(right, bottom)
  c.lineTo(left, bottom)
  c.clip()
  c.fillStyle = '#221510'
  c.fillRect(left, 2, right - left, bottom)
  if (hills.naturalWidth) {
    c.globalAlpha = 0.51
    c.drawImage(hills, 0, 726, 1090, 105, -524 - stride * 76, 0 - bank, 1280, 124)
    c.globalAlpha = 1
  }
  c.fillStyle = shade(c, 38 - bank, 121 - bank, '#35170830', '#24100dba', '#221510')
  c.fillRect(left, 2, right - left, bottom)
  c.restore()
  if (plant > 0) {
    c.save()
    c.translate(story.root.x, story.root.y + 1)
    c.scale(1, 0.15)
    c.globalAlpha = plant
    wash(c, -6, 0, 12 + story.grow * 50, '#110b09f2', '#200f0aae')
    c.restore()
  }
  peachTree(c, story, angle)
  c.save()
  c.globalAlpha = 0.36 + 0.32 * plant
  wash(c, -69 + dx, 58 - bank, 122, '#e28a4b99', '#e9aa6e4b')
  wash(c, 46 + dx * 2, 65 - bank, 88, '#fd9e4c81', '#e78b3a4a')
  c.restore()
  if (bloom > 0) {
    c.save()
    c.globalAlpha = bloom
    for (let i = 0; i < 68; i++) {
      const t = (p - 0.75) * (2 + hash(i, 9) * 3)
      const x = hash(i, 72) * 163 - 97 - t * 59
      const y = hash(i, 63) * 59 - 76 + t * 97
      const a = 7 * t + i
      c.beginPath()
      c.ellipse(x, y, 0.5 + hash(i, 2) * 1.23, 0.55 * Math.abs(Math.cos(a)), a, 0, tau)
      c.fillStyle = '#ffcbaf'
      c.fill()
    }
    c.restore()
  }
  motes(c, p, '#ffdf8f9a', 61)
}
