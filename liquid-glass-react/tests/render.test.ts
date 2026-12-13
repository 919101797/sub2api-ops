import { afterEach, expect, it, vi } from 'vitest'
import { createGlassScene, glassStats, paintLens, releaseLens, retainRenderer } from '../src/gpu.js'
import * as optics from '../src/optics.js'
import { material, ray } from '../src/optics.js'
import { createField } from '../src/field.js'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('上下沿共用一个逆映射，光心不着色，轨道中心比肩部凹得深', () => {
  expect(ray(0, 0, 124, 72, material, true).mirror).toBeCloseTo(0)
  expect(ray(0, 12, 124, 72, material, true).mirror).toBeCloseTo(0)
  expect(ray(0, 26, 124, 72, material, true).y).toBeGreaterThan(ray(31, 26, 124, 72, material, true).y)
  expect(ray(0, 26, 124, 72, { ...material, ior: 1 }, true).y).toBe(0)
  for (const y of [-36, -35, -18, 0, 18, 35, 36]) {
    const vector = ray(0, y, 124, 72, { ...material, curvature: 1 }, true)
    expect(Object.values(vector).every(Number.isFinite)).toBe(true)
  }
})

it.each([
  [81, 35, false],
  [92, 42, true],
  [71.5, 39.5, true],
] as const)('位移图 %s × %s，动态 %s 只采样一个象限，编码结果逐字节一致', (w, h, moving) => {
  const density = moving ? 2 : 1
  const width = w * density
  const height = h * density
  const radius = h / 2
  const range = Math.max(2, radius * material.thickness * 2.1)
  const expected = new Uint8ClampedArray(width * height * 4)
  for (let j = 0; j < height; j++) {
    for (let i = 0; i < width; i++) {
      const p = ray(((i + 0.5) / width - 0.5) * w, ((j + 0.5) / height - 0.5) * h, w, h, material, moving, radius)
      expected.set([128 + (255 * p.x) / range, 128 + (255 * p.y) / range, 128 + (255 * p.mirror) / range, 255],
        (j * width + i) * 4)
    }
  }
  const actual = new Uint8ClampedArray(expected.length)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createImageData: () => ({ data: actual }),
    putImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  const sample = vi.spyOn(optics, 'ray')
  const field = createField(w, h, radius, material, moving)
  try {
    expect(actual.findIndex((value, index) => value !== expected[index])).toBe(-1)
    expect(sample).toHaveBeenCalledTimes(Math.ceil(width / 2) * Math.ceil(height / 2))
  } finally {
    field.dispose()
  }
})

it('色散限于背景，图文只有一次透射，位移图移位时不重建', () => {
  const toUrl = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA')
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: vi.fn(),
  } as unknown as CanvasRenderingContext2D)
  const plane = createField(96, 52, 26, material, true, true)
  const back = createField(96, 52, 26, material, true)
  try {
    for (const x of [54, 81, 208, 100]) {
      plane.place(x, 26, 96, 52, 1, 300, 52)
      back.place(0, 0, 96, 52, 1, 300, 52)
    }
    expect(toUrl).toHaveBeenCalledTimes(1)
    const [text, background] = [...document.querySelectorAll('filter')]
    // LG-02a 压缩倒影只保留柔和的环境色，不复制可辨认的字形。主透射保持清晰。
    expect(text?.querySelector('feGaussianBlur')?.getAttribute('in')).toBe('mirror')
    expect(text?.querySelector('feComposite[in2="rim"]')?.getAttribute('in')).toBe('reflectedLight')
    expect(text?.querySelector('feImage')?.getAttribute('x')).toBe('52')
    expect(text?.querySelectorAll('feDisplacementMap[yChannelSelector="G"]')).toHaveLength(1)
    const channels = Array.from(background!.querySelectorAll('feDisplacementMap[yChannelSelector="G"]'), (el) =>
      Number(el.getAttribute('scale')),
    )
    expect(channels).toHaveLength(3)
    expect(channels[0]).toBeLessThan(channels[1]!)
    expect(channels[2]).toBeGreaterThan(channels[1]!)
    expect(background?.querySelectorAll('feDisplacementMap[yChannelSelector="B"]')).toHaveLength(1)
  } finally {
    plane.dispose()
    back.dispose()
  }
  expect(document.querySelectorAll('filter')).toHaveLength(0)
})

it('两个交互共用上下文，静止不绘制，背景更新合帧，丢失上下文后恢复，最后一人释放资源', () => {
  const upload = vi.fn(),
    draw = vi.fn(),
    dispose = vi.fn(),
    lose = vi.fn()
  const gl = new Proxy(
    {
      createProgram: () => ({}),
      getProgramParameter: () => true,
      texSubImage2D: upload,
      drawArrays: draw,
      deleteTexture: dispose,
      getExtension: () => ({ loseContext: lose }),
    },
    { get: (object, key) => Reflect.get(object, key) ?? (() => undefined) },
  )
  vi.stubGlobal('WebGL2RenderingContext', class {})
  const init = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(gl as unknown as WebGL2RenderingContext)
  const queue = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(123)
  const first = retainRenderer(),
    second = retainRenderer()
  const canvas = document.createElement('canvas'),
    rail = document.createElement('div')
  canvas.width = 3200
  canvas.height = 1800
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1600, 900))
  vi.spyOn(rail, 'getBoundingClientRect').mockReturnValue(new DOMRect(600, 100, 400, 64))
  const scene = createGlassScene('backdrop')
  scene.present(canvas)
  const frame = {
    scene,
    rail,
    lens: document.createElement('span'),
    x: 90,
    y: 32,
    width: 120,
    height: 76,
    radius: 38,
    lift: 1,
    tilt: 0,
    lightX: 0.5,
    lightY: 0.5,
    curve: 1,
    material,
  }
  const another = document.createElement('span')
  try {
    paintLens(frame)
    paintLens({ ...frame, x: 100 })
    expect(init).toHaveBeenCalledOnce()
    expect(upload).toHaveBeenCalledOnce()
    expect(upload.mock.calls[0]!.slice(4, 6)).toEqual([960, 288])
    expect(queue).not.toHaveBeenCalled()
    scene.present(canvas)
    scene.present(canvas)
    expect(queue).toHaveBeenCalledOnce()
    queue.mock.calls[0]![0](16)
    expect(draw).toHaveBeenCalledTimes(3)
    const surface = frame.lens.querySelector('canvas')!
    paintLens({ ...frame, lens: another })
    expect(another.querySelector('canvas')).toBe(surface)
    expect(init).toHaveBeenCalledOnce()
    surface.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
    expect(glassStats.contexts).toBe(0)
    expect(another.hasAttribute('data-lg-backdrop')).toBe(false)
    surface.dispatchEvent(new Event('webglcontextrestored'))
    expect(glassStats.contexts).toBe(1)
    queue.mockClear()
    paintLens({ ...frame, lens: another })
    window.dispatchEvent(new Event('scroll'))
    expect(queue).toHaveBeenCalledOnce()
    const { scene: _scene, ...withoutCanvas } = frame
    paintLens({ ...withoutCanvas, lens: another })
    queue.mockClear()
    window.dispatchEvent(new Event('scroll'))
    expect(queue).not.toHaveBeenCalled()
    window.dispatchEvent(new Event('resize'))
    expect(queue).toHaveBeenCalledOnce()
    releaseLens(another)
    expect(glassStats.active).toBe(false)
  } finally {
    first()
    second()
  }
  expect(glassStats.contexts).toBe(0)
  expect(glassStats.textureBytes).toBe(0)
  expect(dispose).toHaveBeenCalledOnce()
  expect(lose).toHaveBeenCalledOnce()
})
