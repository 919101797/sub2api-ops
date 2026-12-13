export const material = {
  ior: 1.49,
  thickness: 0.71,
  curvature: 0.84,
  dispersion: 0.041,
  reflection: 0.64,
  tension: 25,
}
export type Material = typeof material
export const clamp = (x: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, x))
export function resolveMaterial(overrides: Partial<Material> = {}): Material {
  const m = { ...material, ...overrides }
  return {
    ior: clamp(m.ior, 1, 2),
    thickness: clamp(m.thickness, 0, 1.2),
    curvature: clamp(m.curvature, 0.2, 1),
    dispersion: clamp(m.dispersion, 0, 0.1),
    reflection: clamp(m.reflection),
    tension: clamp(m.tension, 12, 40),
  }
}

function smooth(x: number) {
  const t = clamp(x)
  return t * t * (3 - 2 * t)
}

// 局部坐标以镜片中心为原点。返回从屏幕到光源的逆映射，单位为 CSS px。
export function ray(x: number, y: number, w: number, h: number, m: Material, moving: boolean, radius = h / 2) {
  const r = Math.min(radius, w / 2, h / 2)
  const u = Math.max(0, Math.abs(x) - w / 2 + r)
  const v = Math.max(0, Math.abs(y) - h / 2 + r)
  const length = Math.sqrt(u * u + v * v)
  const d = r - length
  const nx = (Math.sign(x) * u) / (length || 1)
  const ny = (Math.sign(y) * v) / (length || 1)
  const slope = clamp((1 - d / (r * (moving ? 0.73 : 0.53))) * m.curvature, 0, 0.998)
  const cosI = Math.sqrt(1 - slope * slope)
  const cosT = Math.sqrt(1 - (slope / m.ior) ** 2)
  const sinB = slope * (cosT - cosI / m.ior)
  const bend = sinB / Math.sqrt(1 - sinB * sinB)
  // 逆向取样让轨道上沿向下弯。最外沿重新收敛，避免边界截断。
  const span = m.thickness * r
  const shoulder = moving ? 1 - 0.4 * ((2 * x) / w) ** 2 : 1
  const shift = bend * span * smooth(d / (r * 0.19)) * (moving ? 1.42 * shoulder : -0.66)
  const focus = moving ? -0.048 * smooth(d / (r * 0.4)) * (m.ior - 1) * 2 : 0
  const rim = smooth(1 - d / (r * 0.26)) * smooth(d / (r * 0.045))
  return {
    x: nx * shift + clamp(x, -r, r) * focus,
    y: ny * shift + y * focus,
    mirror: smooth(d / (r * 0.045)) * -ny * span * clamp(1.15 - (4.6 * d) / r),
    reflection: rim * m.reflection,
  }
}

export type Spring = { x: number; v: number }
// 欠阻尼弹簧的解析解。帧率或目标改变时仍沿用上一帧的位置与速度。
export function advance(s: Spring, target: number, dt: number, frequency: number, damping = 0.81) {
  const delta = s.x - target,
    decay = frequency * damping
  const omega = frequency * Math.sqrt(1 - damping * damping)
  const envelope = Math.exp(-decay * dt)
  const a = envelope * Math.cos(omega * dt),
    b = (envelope * Math.sin(omega * dt)) / omega
  s.x = target + delta * a + (s.v + decay * delta) * b
  s.v = s.v * a - (s.v * decay + frequency * frequency * delta) * b
  if (Math.abs(s.x - target) < 0.0005 && Math.abs(s.v) < 0.01) {
    s.x = target
    s.v = 0
  }
}

export function shape(w: number, h: number, lift: number, velocity: number, acceleration: number, slider = false) {
  const speed = Math.tanh(velocity / 1250),
    strain = Math.tanh(acceleration / 32000)
  const stretch = Math.abs(speed) * 0.18 + Math.abs(strain) * 0.032
  // 以图文导航的 54px 镜片为基准。短轨道保留同样的肩宽，小槽位最多展开 40%。
  // 连续滑块本身已有横向肩部，等比抬高 10%，按住时仍能看清轨道。
  const spread = slider ? w * 0.1 : Math.min(w * 0.4, Math.max(54, h) * 0.56)
  return {
    width: w + spread * lift + w * stretch,
    height: h * (1 + (slider ? 0.1 : 0.333) * lift - stretch * 0.42),
    curve: 1 + 0.18 * Math.abs(speed) + 0.08 * Math.abs(strain),
    tilt: speed * 0.35 + strain * 0.12,
  }
}

// 轨道有独立的连续轮廓。把一像素边线当作普通图文做逆位移会在折返处得到多个交点。
export function railArc(width: number, height: number, center: number, lens: number, lift: number, m: Material) {
  const radius = Math.min(height, width) / 2
  const span = Math.min(0.45 * lens, (width - 2 * radius) / 2)
  const shoulder = Math.min(span, height * 0.24)
  const x = clamp(center, radius + shoulder, width - radius - shoulder)
  const left = Math.min(span, x - radius)
  const right = Math.min(span, width - radius - x)
  const power = (1 - 1 / m.ior) * m.curvature * m.thickness
  const depth = Math.min(0.145 * height, power * height * 0.51, 0.32 * Math.min(left, right)) * lift
  return { x, left, right, depth }
}

// 两段三次 Bézier 的横坐标匀速，纵坐标为 smoothstep，和光照使用同一截面。
// 外圈和内圈一起裁切，整条轮廓只做一次抗锯齿。
export function railOutline(width: number, height: number, arc: ReturnType<typeof railArc>) {
  const { x, left, right, depth } = arc
  const r = Math.min(height, width) / 2
  function loop(inset: number) {
    const a = r - inset
    const bottom = height - inset
    const u = inset + depth
    const v = bottom - depth
    const bend = (from: number, y: number, to: number, end: number) =>
      `C${(from * 2 + to) / 3} ${y} ${(from + to * 2) / 3} ${end} ${to} ${end}`
    return (
      `M${r} ${inset}H${x - left}` + bend(x - left, inset, x, u) + bend(x, u, x + right, inset) +
      `H${width - r}A${a} ${a} 0 0 1 ${width - r} ${bottom}H${x + right}` +
      bend(x + right, bottom, x, v) + bend(x, v, x - left, bottom) +
      `H${r}A${a} ${a} 0 0 1 ${r} ${inset}Z`
    )
  }
  return `path(evenodd, "${loop(0)}${loop(0.9)}")`
}
