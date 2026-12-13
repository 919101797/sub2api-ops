import { getImmortalsTexture, getMoonTexture, hash } from './cosmicTextures'
import { bridgeHeight, magpie, reunion } from './legendStory'
import { cloud, disc, motes, shade, stage, stroke, tau, wash, type Brush } from './legendLandscape'
import type { DrawScene } from './types'

function bird(c: Brush, wing: number) {
  c.fillStyle = '#111626'
  c.beginPath()
  c.moveTo(-3, 0)
  c.quadraticCurveTo(-7, -4, -11, -6 - wing * 3)
  c.quadraticCurveTo(-4, -6 - wing * 4, 0, -1)
  c.lineTo(5, -1.6)
  c.lineTo(3, -0.8)
  c.quadraticCurveTo(0, 1.9, -4, 0.3)
  c.lineTo(-14, 3)
  c.lineTo(-14, 2.1)
  c.fill()
  disc(c, 2.1, -1.2, 1.1, '#0d1320')
  const wrist = -6 - wing * 2
  c.beginPath()
  c.moveTo(0, 0)
  c.quadraticCurveTo(-2, -2 * wing, -4, wrist * wing)
  for (let j = 0; j < 6; j++) {
    c.lineTo(-10 + j * 0.4, (wrist - 2 + j * 0.96) * wing)
    c.lineTo(-7 + j * 0.27, (wrist + j * 0.68) * wing)
  }
  c.lineTo(-3, 0)
  c.fillStyle = '#192035'
  c.fill()
  c.beginPath()
  c.moveTo(-1, 0)
  c.quadraticCurveTo(-3, -2 * wing, -5, -6 * wing)
  stroke(c, '#d2d9e099', 0.63)
}

// 两位人物各自依脚下的鹊桥定高。袖口以原图手心为锚，红线不会先于手移动。
function figure(c: Brush, weaver: boolean, walk: number, p: number) {
  const image = getImmortalsTexture()
  if (!image.naturalWidth) return
  const side = weaver ? 1 : -1
  const stride = Math.sin(walk * tau * 4) * Math.sin(walk * Math.PI)
  const height = weaver ? 54 : 56
  const s = height / 860
  const origin = weaver ? 1436 : 805
  const hand = weaver ? 1203 : 1060
  const start = weaver ? 1146 : 582, width = weaver ? 628 : 547
  const distance = Math.abs(hand - origin) * s
  const x = side * (distance + 0.7 + (74 - distance) * (1 - walk))
  const y = bridgeHeight(x) - 1.1 - stride * 0.63
  c.save()
  c.translate(x, y)
  c.rotate(stride * 0.014)
  c.drawImage(image, start, 0, width, 887, (start - origin) * s, -870 * s, width * s, 887 * s)
  c.translate((hand - origin) * s, (weaver ? 267 - 870 : 274 - 870) * s)
  const span = (1 - walk) * 25, slack = 1 - 0.8 * walk
  c.beginPath()
  c.moveTo(0, 0)
  c.bezierCurveTo(-side * 4, 3, side * (6 * slack - span), (20 + Math.sin(p * 11) * 6) * slack, -side * (span + 0.7), 6 * slack)
  stroke(c, '#ba423c', 0.53)
  c.restore()
}

function starBridge(c: Brush, p: number, bridge: number) {
  for (const side of [-1, 1]) {
    c.save()
    c.scale(side, 1)
    c.beginPath()
    for (let j = 0; j <= 80; j++) {
      const x = 82 * (1 - j / 80 * bridge)
      c.lineTo(x, bridgeHeight(x) - 1)
    }
    stroke(c, '#e3e5ff36', 3.8)
    stroke(c, '#ffecccce', 0.54)
    c.beginPath()
    for (let i = 0; i < 245; i++) {
      const u = hash(i, side), spread = hash(i, 43)
      if (u > bridge) continue
      const x = 82 * (1 - u) + Math.sin(i + p * 22) * 1.6
      const y = bridgeHeight(x) + (hash(i, 24) - 0.39) * (1.4 + 12 * spread ** 3)
      const r = 0.09 + 0.42 * hash(i, 23) ** 3
      c.moveTo(x + r, y)
      c.arc(x, y, r, 0, tau)
    }
    c.fillStyle = '#ffefd0bf'
    c.fill()
    c.restore()
  }
}

export const drawQixi: DrawScene = (c, motion, w, h) => {
  const p = motion.sceneProgress
  const { walk, bridge, knot } = reunion(p)
  const { dx, dy } = stage(c, motion, w, h, 'qixi')
  const moon = -39 + 18 * walk + dy * 0.32, r = 22 + 18 * bridge + 11 * walk
  const image = getMoonTexture()
  wash(c, 0, moon, r * 2.85, '#e9e1f6ae', '#ced8ff42')
  c.save()
  c.beginPath()
  c.arc(0, moon, r, 0, tau)
  c.clip()
  if (image.naturalWidth) c.drawImage(image, -r, moon - r, r * 2, r * 2)
  c.fillStyle = shade(c, moon - r, moon + r, '#fff1d250', '#ffe6d8a1', '#f3d7d8f5')
  c.fillRect(-r, moon - r, r * 2, r * 2)
  c.restore()
  cloud(c, -43 - bridge * 84 + dx, -25, 172, 54, 0.28)
  cloud(c, 53 + bridge * 79 + dx, -13, 186, 82, 0.28)
  for (const side of [-1, 1]) {
    const x = side * (81 - 23 * walk), y = -35 + side * 21 - 24 * Math.sin(p * Math.PI)
    wash(c, x, y, 11, '#fff9ea', side > 0 ? '#efb19137' : '#9dccff49')
    disc(c, x, y, 0.83, '#fff9e8')
  }

  c.save()
  const zoom = 0.91 + walk * 0.34
  c.translate(dx, dy - walk * 10)
  c.scale(zoom, zoom)
  cloud(c, dx * 2, 55 - walk * 6, 319, 95, 0.31)
  for (let i = 0; i < 26; i++) {
    const b = magpie(i, p)
    c.save()
    c.translate(b.x, b.y + 0.65)
    const size = 0.64 + (1 - b.land) * (0.68 + hash(i, 36))
    c.scale(-b.side * size, size)
    c.rotate((1 - b.land) * Math.cos(p * 10 + i) * 0.46 - 0.15)
    bird(c, b.wing)
    c.restore()
  }
  starBridge(c, p, bridge)
  for (const side of [-1, 1]) {
    cloud(c, side * (106 + 32 * walk), 60, 123, 64, 0.86)
    cloud(c, side * (84 + 25 * walk), 48, 88, 29, 0.72)
  }
  figure(c, false, walk, p)
  figure(c, true, walk, p)
  wash(c, 0, -21, 12 * knot, '#fffff3f5', '#ff976953')
  cloud(c, dx * 2 - 21 * p, 45, 184, 76, 0.18 + walk * 0.26)
  c.restore()
  cloud(c, -112 + 71 * p + dx * 3, 99 + dy, 289, 95, 0.41)
  cloud(c, 129 - 34 * p + dx * 2, 82, 212, 85, 0.34)
  motes(c, p, '#ffe2b5bd', 67)
}
