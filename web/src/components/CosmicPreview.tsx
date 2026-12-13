import { prepareCosmicTextures } from './scenes/cosmicTextures'
import { useEffect, useRef } from 'react'
import { drawMoon, drawGalaxy, drawNebula } from './scenes/cosmic'
import { legendScenes } from './scenes/legends'
import { isLegend, legendFrame, type LegendStyle } from './scenes/legendStory'
import { type CosmicStyle } from './scenes/cosmicMotion'
const previewProgress = { kunpeng: 0.06, kuafu: 0.16, qixi: 0.96, galaxy: 0.7, nebula: 0.58, moon: 0.64 }
const scenes = { ...legendScenes, moon: drawMoon, galaxy: drawGalaxy, nebula: drawNebula }
export function CosmicPreview({ style }: { style: CosmicStyle | LegendStyle }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (typeof CanvasRenderingContext2D === 'undefined') return
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    let disposed = false
    const paint = () => {
      if (disposed) return
      ctx.clearRect(0, 0, 200, 120)
      ctx.save()
      const legend = isLegend(style)
      const width = legend ? 1200 : 300, height = legend ? 800 : 225
      if (legend) {
        const center = legendFrame(width, height)
        ctx.translate(100, 60)
        ctx.scale(0.34, 0.34)
        ctx.translate(-center.x, -center.y)
      } else {
        ctx.scale(5 / 6, 5 / 6)
        ctx.translate(-95, 12)
      }
      scenes[style](
        ctx,
        {
          x: 0.5,
          y: 0.5,
          targetX: 0.5,
          targetY: 0.5,
          energy: 0.3,
          focus: false,
          eclipse: 0.46,
          sceneProgress: previewProgress[style],
        },
        width,
        height,
        0,
        {
          dark: true,
          accent: [170, 200, 239],
          secondary: [137, 110, 199],
          tertiary: [225, 230, 249],
          ink: [245, 245, 250],
        },
      )
      ctx.restore()
    }
    void prepareCosmicTextures(style, 'preview')
      .then(paint)
      .catch(() => {})
    return () => {
      disposed = true
    }
  }, [style])
  return <canvas ref={ref} width={200} height={120} />
}
