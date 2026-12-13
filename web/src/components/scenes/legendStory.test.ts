import { expect, it } from 'vitest'
import { flight, legendFrame, magpie, reunion, pursuit } from './legendStory'

it('场景-008-89：水面从鲲背上方扫到鹏翼下方，出水时镜头与身体连续', () => {
  const start = flight(0), end = flight(1)
  expect(start.water).toBeLessThan(start.y - 26)
  expect(end.water).toBeGreaterThan(end.y + 60)
  let last = start
  for (let i = 1; i <= 600; i++) {
    const frame = flight(i / 600)
    expect(Math.abs(frame.water - last.water)).toBeLessThan(3)
    expect(Math.hypot(frame.x - last.x, frame.y - last.y)).toBeLessThan(1)
    if (Math.abs(frame.water - frame.y) < 5) expect(frame.spray).toBeGreaterThan(0.85)
    last = frame
  }
  expect(flight(0.45).sea).toBe(1)
  expect(flight(0.61).sea).toBeGreaterThan(0)
  expect(flight(0.61).sea).toBeLessThan(1)
  expect(flight(0.72).sea).toBe(0)
  expect(end.spread).toBe(1)
  expect(end.spray).toBe(0)
})

it('场景-008-90：落杖后根部不动，长出枝条后才开花', () => {
  expect(pursuit(0.2).stride).toBeGreaterThan(pursuit(0.1).stride)
  const planted = pursuit(0.65)
  expect(planted.root).toEqual(pursuit(1).root)
  expect(planted.grow).toBeGreaterThan(0)
  expect(planted.bloom).toBe(0)
  expect(pursuit(1).bloom).toBe(1)
  for (let i = 0; i <= 100; i++) {
    const { grow, bloom } = pursuit(i / 100)
    expect(bloom).toBeLessThanOrEqual(grow)
  }
})

it('场景-008-91：群鹊由外向内合桥，人物过桥在后，回到同一时刻不换鸟', () => {
  expect(magpie(0, 0.35).land).toBeGreaterThan(magpie(12, 0.35).land)
  expect(reunion(0.5).walk).toBe(0)
  expect(reunion(1).walk).toBe(1)
  const frame = Array.from({ length: 26 }, (_, id) => magpie(id, 0.38))
  for (const [id, bird] of frame.entries()) {
    expect(magpie(id, 0).land).toBe(0)
    expect(magpie(id, 0.63).land).toBe(1)
    expect(magpie(id, 0.38)).toEqual(bird)
    expect(Math.sign(magpie(id, 1).x)).toBe(id < 13 ? -1 : 1)
  }
})

it.each([[390, 844], [820, 950], [875, 1035], [1600, 1000], [2560, 1440]])(
  '场景-008-92：%d × %d 的焦点留在总览数据窗上方、工具条下方', (w, h) => {
    const { x, y, radius } = legendFrame(w, h)
    expect(x - radius * 0.8).toBeGreaterThan(w * 0.46)
    expect(x + radius * 0.92).toBeLessThan(w)
    expect(y - radius * 0.7).toBeGreaterThan(70)
    if (w < 420) expect(y).toBeLessThan(143)
    expect(y + radius * 0.78).toBeLessThan(Math.min(548, Math.max(405, h * 0.58)))
  },
)
