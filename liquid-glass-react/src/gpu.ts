import { vertex, fragment } from './shader.js'
import type { Material, railArc } from './optics.js'

// 应用在自己的 2D Canvas 完成一帧后通知。库不驱动场景循环，也不接触页面内容。
export function createGlassScene(kind: 'backdrop' | 'environment' = 'environment') {
  return {
    kind,
    canvas: null as HTMLCanvasElement | null,
    revision: 0,
    present(canvas: HTMLCanvasElement | null) {
      this.canvas = canvas
      this.revision++
      if (last?.scene === this) invalidate()
    },
  }
}
export type GlassScene = ReturnType<typeof createGlassScene>
type Frame = {
  lens: HTMLElement
  rail: HTMLElement
  x: number
  y: number
  width: number
  height: number
  radius: number
  arc?: ReturnType<typeof railArc>
  track?: { x: number; y: number; width: number; height: number }
  lift: number
  tilt: number
  lightX: number
  lightY: number
  curve: number
  material: Material
  scene?: GlassScene
}

export const glassStats = { draws: 0, uploads: 0, textureBytes: 0, contexts: 0, active: false }

function setup(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    premultipliedAlpha: true,
  })
  if (!gl) return null
  const program = gl.createProgram()!
  for (const [type, code] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const s = gl.createShader(type)!
    gl.shaderSource(s, code)
    gl.compileShader(s)
    gl.attachShader(program, s)
    gl.deleteShader(s)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('Glass WebGL2', gl.getProgramInfoLog(program))
    gl.deleteProgram(program)
    return null
  }
  gl.useProgram(program)
  const uniform = (key: string) => gl.getUniformLocation(program, key)
  const track = uniform('track'),
    arc = uniform('arc'),
    region = uniform('region'),
    box = uniform('box'),
    light = uniform('light'),
    optics = uniform('optics'),
    source = uniform('source')
  const texture = gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  let tw = 0,
    th = 0,
    stamp = '',
    image: HTMLCanvasElement | null = null
  function allocate(w: number, h: number) {
    if (w === tw && h === th) return
    gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA8, w, h, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, null)
    tw = w
    th = h
    glassStats.textureBytes = w * h * 4
  }
  allocate(1, 1)
  glassStats.contexts = 1
  let layout: ReturnType<typeof measure> | undefined
  function measure(frame: Frame) {
    const dst = frame.rail.getBoundingClientRect(),
      src = frame.scene?.canvas
    const rect = src?.getBoundingClientRect()
    if (!src || !rect?.width || !rect.height || !dst.width || !src.width) return
    const rx = src.width / rect.width,
      ry = src.height / rect.height
    const ox = (dst.left - rect.left) * rx,
      oy = (dst.top - rect.top) * ry
    const left = Math.max(0, Math.floor(ox - 40 * rx)),
      top = Math.max(0, Math.floor(oy - 40 * ry))
    const width = Math.min(src.width, Math.ceil(ox + (dst.width + 40) * rx)) - left
    const height = Math.min(src.height, Math.ceil(oy + (dst.height + 40) * ry)) - top
    if (width <= 0 || height <= 0) return
    return { rx, ry, ox, oy, left, top, width, height, src, sw: src.width, sh: src.height }
  }
  let blocked: HTMLCanvasElement | null = null
  function upload(frame: Frame) {
    const map = frame.scene
    if (!map?.canvas || blocked === map.canvas) return 0
    if (!layout || layout.src !== map.canvas || layout.sw !== map.canvas.width || layout.sh !== map.canvas.height)
      layout = measure(frame)
    if (!layout) return 0
    const { rx, ry, ox, oy, left, top, width, height, src } = layout
    const key = [map.revision, left, top, width, height].join('/')
    if (image !== src || stamp !== key) {
      allocate(width, height)
      // WebGL2 的子矩形上传只传送轨道周边，不做 readPixels 或整页拷贝。
      gl!.pixelStorei(gl!.UNPACK_SKIP_PIXELS, left)
      gl!.pixelStorei(gl!.UNPACK_SKIP_ROWS, top)
      try {
        gl!.texSubImage2D(gl!.TEXTURE_2D, 0, 0, 0, width, height, gl!.RGBA, gl!.UNSIGNED_BYTE, src)
      } catch {
        blocked = src
        layout = undefined
        return 0
      }
      image = src
      stamp = key
      glassStats.uploads++
    }
    gl!.uniform4f(region, (left - ox) / rx - frame.x, (top - oy) / ry - frame.y, width / rx, height / ry)
    return map.kind === 'backdrop' ? 2 : 1
  }
  return {
    invalidate() {
      layout = undefined
    },
    clear() {
      layout = undefined
      image = null
      blocked = null
      stamp = ''
    },
    draw(f: Frame) {
      const m = f.material
      gl!.viewport(0, 0, canvas.width, canvas.height)
      const kind = upload(f)
      if ((kind === 2) !== f.lens.hasAttribute('data-lg-backdrop'))
        f.lens.toggleAttribute('data-lg-backdrop', kind === 2)
      gl!.uniform1f(source, kind)
      const bend = f.arc
      if (bend) gl!.uniform4f(arc, bend.x - f.x, bend.left, bend.right, bend.depth)
      else gl!.uniform4f(arc, 0, 0, 0, 0)
      const rail = f.track
      if (rail) gl!.uniform4f(track, rail.x - f.x, rail.y - f.y, rail.width / 2, rail.height / 2)
      else gl!.uniform4f(track, 0, 0, 0, 0)
      gl!.uniform4f(box, f.width, f.height, f.radius, f.lift)
      gl!.uniform4f(light, f.lightX, f.lightY, f.tilt, m.reflection)
      gl!.uniform4f(optics, m.ior, m.thickness, Math.min(0.997, m.curvature * f.curve), m.dispersion)
      gl!.drawArrays(gl!.TRIANGLES, 0, 3)
      glassStats.draws++
    },
    dispose() {
      gl!.deleteTexture(texture)
      gl!.deleteProgram(program)
      gl!.getExtension('WEBGL_lose_context')?.loseContext()
    },
  }
}

let surface: HTMLCanvasElement | undefined
let renderer: ReturnType<typeof setup> | undefined
let last: Frame | undefined
let users = 0,
  scheduled = 0
function invalidate() {
  if (!last || scheduled || document.hidden) return
  scheduled = requestAnimationFrame(() => {
    scheduled = 0
    if (last) renderer?.draw(last)
  })
}
function resizeSurface(lens: HTMLElement) {
  if (!surface) return
  const density = Math.min(2.5, window.devicePixelRatio || 1)
  // 预留最大浮起尺寸，拖动变速期间只更新 uniform 和合成变换。
  const width = Math.ceil(lens.offsetWidth * 1.62 * density)
  const height = Math.ceil(lens.offsetHeight * 1.42 * density)
  if (surface.width !== width) surface.width = width
  if (surface.height !== height) surface.height = height
}
function reposition(event: Event) {
  if (last && event.type === 'resize') resizeSurface(last.lens)
  renderer?.invalidate()
  if (event.type === 'scroll' && !last?.scene?.canvas) return
  invalidate()
}

export function retainRenderer() {
  users++
  return () => {
    if (--users > 0) return
    if (last) releaseLens(last.lens)
    renderer?.dispose()
    surface?.remove()
    renderer = undefined
    surface = undefined
    glassStats.contexts = 0
    glassStats.textureBytes = 0
  }
}
export function warmRenderer() {
  if (renderer !== undefined || typeof WebGL2RenderingContext === 'undefined') return
  const canvas = (surface = document.createElement('canvas'))
  canvas.setAttribute('aria-hidden', 'true')
  canvas.className = 'lg-shader'
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    if (surface !== canvas) return
    renderer = null
    last?.lens.removeAttribute('data-lg-backdrop')
    canvas.hidden = true
    glassStats.contexts = 0
    glassStats.textureBytes = 0
  })
  canvas.addEventListener('webglcontextrestored', () => {
    if (surface !== canvas) return
    renderer = setup(canvas)
    canvas.hidden = false
    invalidate()
  })
  renderer = setup(canvas)
}
export function paintLens(frame: Frame) {
  warmRenderer()
  if (!surface || !renderer || document.hidden) return
  if (
    last?.rail.hasAttribute('data-lifted') &&
    last.lens !== frame.lens &&
    !frame.rail.hasAttribute('data-lifted')
  )
    return
  if (scheduled) {
    cancelAnimationFrame(scheduled)
    scheduled = 0
  }
  if (last?.lens !== frame.lens) {
    resizeSurface(frame.lens)
    last?.lens.removeAttribute('data-lg-backdrop')
    renderer.clear()
    frame.lens.appendChild(surface)
    window.addEventListener('scroll', reposition, true)
    window.addEventListener('resize', reposition)
    glassStats.active = true
  }
  last = frame
  renderer.draw(frame)
}
export function releaseLens(lens: HTMLElement) {
  if (last?.lens !== lens) return
  if (scheduled) cancelAnimationFrame(scheduled)
  scheduled = 0
  window.removeEventListener('scroll', reposition, true)
  window.removeEventListener('resize', reposition)
  lens.removeAttribute('data-lg-backdrop')
  surface?.remove()
  renderer?.clear()
  last = undefined
  glassStats.active = false
}
