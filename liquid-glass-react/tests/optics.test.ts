import { describe, it, expect } from 'vitest'
import { material, ray, advance, shape, railArc, railOutline } from '../src/optics.js'

describe('曲面取样', () => {
  it('LG-02a 弯入和接回轨道均用水平切线，宽窄轨道的弧线不穿过端部', () => {
    for (const [width, height, lens] of [[408, 63, 130], [300, 62, 72], [260, 38, 94]] as const) {
      for (const x of [22, 48, width / 2, width - 48, width - 22]) {
        const arc = railArc(width, height, x, lens, 1, material)
        expect(arc.x - arc.left).toBeGreaterThanOrEqual(height / 2 - 0.001)
        expect(arc.x + arc.right).toBeLessThanOrEqual(width - height / 2 + 0.001)
        expect(arc.depth).toBeGreaterThan(height * 0.062)
        expect(arc.depth).toBeLessThan(height * 0.13)
        expect(railArc(width, height, x, lens, 0.5, material).depth).toBeCloseTo(arc.depth / 2)
        const outline = railOutline(width, height, arc)
        const curves = [...outline.matchAll(/C([0-9., -]+)/g)]
        expect(curves).toHaveLength(8)
        for (const [i, match] of curves.entries()) {
          const [, y1, , y2, , end] = match[1]!.trim().split(/[, ]+/).map(Number)
          expect(y2).toBe(end)
          expect(Math.abs(y1! - end!)).toBeCloseTo(arc.depth, 2)
          expect(Math.sign(end! - y1!)).toBe([1, -1, -1, 1][i % 4])
        }
      }
    }
    expect(railArc(408, 63, 200, 130, 1, { ...material, ior: 1 }).depth).toBe(0)
  })
  it('LG-04a 短胶囊按稳后小幅浮起，拖动和折返时仍保留平直段', () => {
    const still = shape(46, 34, 0, 0, 0, true)
    const held = shape(46, 34, 1, 0, 0, true)
    expect(still).toMatchObject({ width: 46, height: 34 })
    expect(held.width).toBeGreaterThan(still.width)
    expect(held.width).toBeLessThan(52)
    expect(held.height).toBeGreaterThan(still.height)
    expect(held.height).toBeLessThan(39)
    for (const v of [-1800, 0, 1800]) {
      const moving = shape(46, 34, 1, v, -13500, true)
      expect(moving.width / moving.height).toBeGreaterThan(1.25)
    }
  })
  it('LG-03a 同宽的短 Tab 与图文菜单按住、快滑和折返时横向展开一致', () => {
    for (const [v, a] of [[0, 0], [1250, 12000], [-940, -21000]] as const) {
      const menu = shape(90, 54, 1, v, a)
      for (const height of [33, 38, 42, 45]) {
        const tab = shape(90, height, 1, v, a)
        expect(tab.width).toBeCloseTo(menu.width)
        expect(tab.height / height).toBeCloseTo(menu.height / 54)
        expect(tab.curve).toBe(menu.curve)
      }
    }
    expect(shape(90, 54, 1, 0, 0).width).toBeCloseTo(120.24)
    expect(shape(26, 26, 1, 0, 0).width).toBeCloseTo(36.4)
  })
  it('中心无位移，上沿向上取样、下沿向下取样，反射回看镜片内部', () => {
    const mid = ray(0, 0, 110, 72, material, true)
    expect(mid.x).toBeCloseTo(0)
    expect(mid.y).toBeCloseTo(0)
    expect(mid.reflection).toBe(0)
    const up = ray(0, -25, 110, 72, material, true)
    const down = ray(0, 25, 110, 72, material, true)
    expect(up.y).toBeLessThan(-3)
    expect(up.y).toBeCloseTo(-down.y)
    expect(ray(0, -34, 110, 72, material, true).mirror).toBeGreaterThan(0)
    expect(ray(53, 0, 110, 72, material, true).reflection).toBeGreaterThan(0)
    expect(Math.abs(ray(0, -25, 110, 72, { ...material, ior: 1.1 }, true).y)).toBeLessThan(-up.y)
  })
  it('变速和折返不跳位，60/120 Hz 在相同时刻位置相同，释放收敛', () => {
    const move = (hz: number) => {
      const state = { x: 0, v: 0 }
      for (let i = 0; i < hz / 4; i++) advance(state, 100, 1 / hz, 24)
      return state
    }
    const a = move(60)
    expect(a.x).toBeCloseTo(move(120).x, 3)
    const before = a.x
    advance(a, 0, 1 / 120, 24)
    expect(Math.abs(before - a.x)).toBeLessThan(6)
    for (let i = 0; i < 100; i++) advance(a, 0, 1 / 60, 24)
    expect(a.x).toBeCloseTo(0)
    expect(shape(80, 54, 1, 1400, 0).width).toBeGreaterThan(shape(80, 54, 1, 0, 0).width)
    expect(shape(80, 54, 0, 0, 0).width).toBe(80)
  })
})
