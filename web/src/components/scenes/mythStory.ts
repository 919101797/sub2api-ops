import { hash } from './cosmicTextures'

export type MythStyle = 'galaxy' | 'nebula'
export type StoryPoint = { x: number; y: number }
export const storyEase = (a: number, b: number, p: number) => {
  const t = Math.max(0, Math.min(1, (p - a) / (b - a)))
  return t * t * t * (10 + t * (-15 + t * 6))
}
const pulse = (a: number, b: number, c: number, p: number) => storyEase(a, b, p) * (1 - storyEase(b, c, p))
const mix = (a: StoryPoint, b: StoryPoint, p: number): StoryPoint => ({ x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p })

export function creationStory(p: number) {
  const gather = storyEase(0.02, 0.3, p), bloom = storyEase(0.28, 0.76, p)
  const galaxy = storyEase(0.62, 1, p)
  return {
    gather, bloom, galaxy,
    figure: pulse(0.19, 0.34, 0.54, p) * 0.12,
    radiance: pulse(0.2, 0.5, 0.86, p),
    light: 0.18 + pulse(0.26, 0.55, 0.9, p) * 0.24 + galaxy * 0.12,
    warmth: 0.07 + pulse(0.26, 0.5, 0.86, p) * 0.12,
  }
}

export function mendingStory(p: number) {
  const forge = pulse(0.16, 0.38, 0.67, p), restored = storyEase(0.72, 0.98, p)
  return {
    forge, restored,
    collect: storyEase(0.13, 0.38, p),
    weave: storyEase(0.44, 0.92, p),
    figure: storyEase(0.12, 0.28, p) * (1 - storyEase(0.75, 0.94, p)),
    light: 0.13 + forge * 0.37 + storyEase(0.52, 0.94, p) * 0.36,
    warmth: 0.08 + forge * 0.66,
  }
}

export function mythFrame(style: MythStyle, p: number, w: number, h: number) {
  const narrow = w < 820
  return {
    x: w * (narrow ? 0.65 : 0.74),
    y: h * (narrow ? 0.23 : style === 'galaxy' ? (w < 1150 ? 0.26 : 0.34) : 0.3),
    radius: Math.min(w * (narrow ? 0.51 : 0.34), h * (style === 'galaxy' ? 0.39 : 0.44)),
    scale: style === 'galaxy' ? 1 + 0.12 * storyEase(0.3, 0.92, p) : 1 + 0.16 * storyEase(0.28, 0.82, p),
    angle: style === 'galaxy' ? -0.08 + 0.16 * storyEase(0.3, 0.94, p) : -0.12 + 0.1 * storyEase(0.2, 0.85, p),
  }
}

// 种子和银河落点在整场旅程内不变，只有聚散、旋转和视差随帧变化。
export function dustSeed(id: number) {
  const t = hash(id, 97), seed = hash(id, 67)
  return {
    seed, angle: hash(id, 123) * Math.PI * 2, radius: 0.16 + Math.sqrt(seed) * 0.72,
    glow: hash(id, 41),
    x: (t - 0.7) * 3.6 + (hash(id, 79) - 0.5) * 0.25,
    y: 0.2 - t * 0.5 + Math.sin(t * Math.PI * 2) * 0.2 + (hash(id, 33) - 0.5) * 0.25,
  }
}

export function creationDust(grain: ReturnType<typeof dustSeed>, story: ReturnType<typeof creationStory>) {
  const { gather, bloom, galaxy } = story
  const radius = grain.radius * (1 - gather * 0.65) + bloom * (0.16 + grain.seed * 0.62)
  const turn = grain.angle + gather * (0.35 + grain.seed * 0.5) + bloom * 0.32
  return {
    x: Math.cos(turn) * radius * (1 - galaxy) + grain.x * galaxy,
    y: Math.sin(turn) * radius * 0.65 * (1 - galaxy) + grain.y * galaxy,
  }
}

export function mendingSeam(t: number): StoryPoint {
  return { x: (t - 0.5) * 2.5, y: -0.35 + 0.19 * Math.sin(t * Math.PI * 2) + 0.24 * t }
}
export const MENDING_PALM = { x: -0.24, y: -0.18 }
export function stonePoint(id: number): StoryPoint {
  const angle = (id % 5) * Math.PI * 2 / 5 - Math.PI / 2
  return { x: MENDING_PALM.x + Math.cos(angle) * 0.095, y: MENDING_PALM.y - 0.08 + Math.sin(angle) * 0.07 }
}
export function repairAt(t: number, p: number) {
  return storyEase(0.62 + t * 0.22, 0.7 + t * 0.22, p)
}
export function mendingDestination(id: number): StoryPoint {
  const t = (id + 0.5) / 48, seam = mendingSeam(t)
  return { x: seam.x, y: seam.y + (hash(id, 192) - 0.5) * 0.1 }
}
const threads = Array.from({ length: 48 }, (_, id) => {
  const start = stonePoint(id), end = mendingDestination(id)
  const first = { x: start.x - 0.25 + hash(id, 43) * 0.4, y: start.y - 0.32 }
  const second = { x: end.x + 0.18 * Math.sin(id), y: end.y - 0.26 }
  return { start, first, second, end }
})

// 用 de Casteljau 拆出已经织好的部分，光丝和星尘共用精确端点。
export function mendingThread(id: number, t: number) {
  const curve = threads[id]!
  if (t === 1) return curve
  const { start, first: b, second: c, end: d } = curve
  const first = mix(start, b, t), mid = mix(b, c, t)
  const second = mix(first, mid, t)
  return { start, first, second, end: mix(second, mix(mid, mix(c, d, t), t), t) }
}
export function mendingStar(id: number, p: number) {
  const t = (id + 0.5) / 48, seed = hash(id, 77), origin = threads[id]!.end
  const fallen = { x: origin.x + 0.12 * Math.sin(id), y: origin.y + 0.28 + seed * 0.35 }
  const falling = mix(origin, fallen, storyEase(0, 0.18 + seed * 0.04, p))
  const collect = storyEase(0.14 + seed * 0.04, 0.34 + seed * 0.02, p)
  const gathered = mix(falling, threads[id]!.start, collect)
  const arrived = storyEase(0.44 + t * 0.2, 0.62 + t * 0.22, p)
  const thread = mendingThread(id, arrived)
  const point = mix(gathered, thread.end, collect)
  const release = storyEase(0.8, 1, p) * arrived
  return { x: point.x + (hash(id, 81) - 0.5) * 0.25 * release,
    y: point.y + (hash(id, 98) - 0.5) * 0.48 * release, arrived, thread }
}
