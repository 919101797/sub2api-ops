import { getOceanTexture, getSpiritsTexture, hash } from './cosmicTextures'
import { flight } from './legendStory'
import { storyEase as ease } from './mythStory'
import { cloud, motes, shade, stage, stroke, tau, wash, type Brush } from './legendLandscape'
import type { DrawScene } from './types'

// 关节锚点取自同一张原尺寸图集，尾柄、肩和腕各自有一小段重叠的覆羽或皮肤。
function kun(c: Brush, p: number) {
  const skin = getSpiritsTexture()
  if (!skin.naturalWidth) return
  c.save()
  const scale = (181 + 22 * Math.sin(p * Math.PI)) / 1254
  c.scale(scale, scale)
  c.translate(-645, -286)
  const swing = Math.sin(p * 22 - 1)
  c.save()
  c.translate(215, 302)
  c.rotate(swing * 0.26)
  c.drawImage(skin, 0, 108, 246, 405, -215, -194, 246, 405)
  c.restore()
  c.drawImage(skin, 189, 100, 1065, 485, 189, 100, 1065, 485)
  c.restore()
}

function peng(c: Brush, p: number, spread: number) {
  const feathers = getSpiritsTexture()
  if (!feathers.naturalWidth) return
  const phase = (p - 0.36) * 25
  const beat = Math.sin(phase) * (1 - ease(0.65, 1, p))
  c.save()
  c.translate(0, 2.8 * beat)
  c.rotate(-0.19 + Math.sin(p * 10) * 0.12)
  const scale = (106 + 90 * spread) / 1254
  c.scale(scale, scale)
  c.translate(-627, -880)
  for (const side of [-1, 1]) {
    const x = side < 0 ? 419 : 859
    const wrist = side < 0 ? 222 : 1040
    const flex = Math.sin(phase - 0.86) * (1 - ease(0.65, 1, p))
    c.save()
    c.translate(x, 882)
    c.rotate(side * (0.21 * beat - (1 - spread) * 0.14))
    c.translate(-x, -882)
    c.save()
    c.translate(wrist, 875)
    c.rotate(side * flex * 0.16)
    c.translate(-wrist, -875)
    const tip = side < 0 ? 0 : wrist - 26
    const length = side < 0 ? wrist + 26 : 1254 - tip
    c.drawImage(feathers, tip, 638, length, 418, tip, 638, length, 418)
    c.restore()
    const start = side < 0 ? wrist : x - 26
    const span = Math.abs(x - wrist) + 26
    c.drawImage(feathers, start, 704, span, 363, start, 704, span, 363)
    c.restore()
  }
  // 尾扇位于翼后。左右翼根在肩部被躯干遮住。
  c.drawImage(feathers, 414, 719, 450, 514, 414, 719, 450, 514)
  c.drawImage(feathers, 340, 1055, 76, 174, 340, 1055, 76, 174)
  c.restore()
}

// 浪脊同时用于水下遮挡、出水高光。海面前后景不交叉淡化。
function surface(c: Brush, left: number, right: number, water: number, p: number, spray: number) {
  c.beginPath()
  c.moveTo(left, water)
  for (let x = Math.max(left, -500); x < Math.min(right, 400); x += 1.6) {
    const swell = Math.sin(x / 20 + p * 11) * 3 + Math.cos(x / 6 - p * 25)
    const ripple = Math.cos(x * 0.61 + p * 21) * 0.46 + Math.sin(x * 1.7 - p * 47) * 0.34
    const crest = spray * Math.exp(-0.00044 * x * x) * (11 + 5 * Math.sin(x / 4 + 27 * p))
    c.lineTo(x, water + swell + ripple - crest)
  }
  c.lineTo(right, water)
}

function foam(c: Brush, water: number, p: number, spray: number) {
  c.save()
  c.globalAlpha *= spray
  wash(c, 7, water - 6, 72, '#fffae9e0', '#aef6f574')
  const lift = Math.sin(ease(0.31, 0.62, p) * Math.PI)
  for (const side of [-1, 1]) {
    c.save()
    c.globalCompositeOperation = 'screen'
    c.translate(side * (15 + 26 * lift), water - 8 * lift)
    c.rotate(-side * (0.2 + lift * 0.54))
    cloud(c, 0, 0, 81 + 20 * lift, 16 + 42 * lift, 0.57)
    c.restore()
    c.beginPath()
    for (let i = 0; i < 620; i++) {
      const t = (p - 0.3) * 4 - hash(i, 81 + side) * 0.48
      if (t < 0) continue
      const x = side * (hash(i, 42) * 39 + t * (29 + hash(i, 99) * 96))
      const y = water - 5 - t * (100 + hash(i, side) ** 2 * 200) + 275 * t * t
      if (y > water) continue
      const r = 0.08 + hash(i, 44) ** 4 * 0.59
      c.moveTo(x + r, y)
      c.arc(x, y, r, 0, tau)
    }
    c.fillStyle = '#f6fffece'
    c.fill()
  }
  c.restore()
}

export const drawKunpeng: DrawScene = (c, motion, w, h) => {
  const p = motion.sceneProgress, f = flight(p)
  const { dx, dy, left, right, bottom } = stage(c, motion, w, h, 'kunpeng')
  const water = f.water + dy * 0.39
  cloud(c, 71 - p * 121, 44 + dy, 313, 97, 0.46)
  if (p > 0.3) {
    c.save()
    c.translate(f.x + dx, f.y + dy)
    peng(c, p, f.spread)
    c.restore()
  }
  if (f.sea > 0) {
    c.save()
    c.globalAlpha *= f.sea
    c.save()
    surface(c, left, right, water, p, f.spray)
    c.lineTo(right, bottom)
    c.lineTo(left, bottom)
    c.clip()
    const sea = getOceanTexture()
    const size = Math.max(425, (right - left) * 1.18)
    const x = Math.min(left, Math.max(right - size, -size * 0.77 + dx - p * 27))
    const top = water - 6 - f.spray * 16
    const depth = Math.min(405, size * 941 / 1672)
    c.fillStyle = '#061529'
    c.fillRect(left, top, right - left, bottom - top)
    if (sea.naturalWidth) c.drawImage(sea, x, top, size, depth)
    if (p < 0.68) {
      c.save()
      c.translate(f.x + dx, f.y + dy)
      c.rotate(-0.13 - f.rise * 0.47 + 0.036 * Math.sin(p * 22))
      kun(c, p)
      c.restore()
    }
    c.fillStyle = shade(c, water, water + 228, '#89fff51a', '#006a8738', '#0717268a', '#061529')
    c.fillRect(left, top, right - left, bottom - top)
    wash(c, 43 + dx * 3, water + 19, 107, '#a9fff928', '#34aecc28')
    c.restore()
    surface(c, left, right, water, p, f.spray)
    stroke(c, '#edfcffb8', 0.5)
    if (f.spray > 0) foam(c, water, p, f.spray)
    c.restore()
  }
  cloud(c, -64 + dx * 2 - p * 47, 95 + dy, 316, 123, f.spread * 0.78)
  cloud(c, 132 + dx * 3 - p * 57, 98 + dy * 2, 289, 161, f.spread * 0.85)
  motes(c, p, '#d1fcff94', 66)
}
