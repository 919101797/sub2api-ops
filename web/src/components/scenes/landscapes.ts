import { rgba, type DrawScene } from './types'

const folds = new Float64Array(29)
const ribbons = new Float64Array(42 * 29)

export const drawAurora: DrawScene = (ctx, motion, width, height, time, palette) => {
  const opening = motion.sceneProgress
  const drift = time * 0.00018
  const offset = (motion.x - 0.5) * width * 0.09
  // 丝带的起伏在五层光幕间相同，同一光幕内的折痕也只需算一次。
  for (let filament = 0; filament < 42; filament++) {
    for (let step = 0; step <= 28; step++) {
      ribbons[filament * 29 + step] = Math.cos(filament * 0.1 + step * 0.08 + drift) * width * 0.025
        + (filament - 21) * width * 0.0026 + offset
    }
  }
  for (let curtain = 0; curtain < 5; curtain++) {
    const base = width * (0.68 - opening * 0.3 + curtain * (0.06 + opening * 0.11))
    const color = curtain % 2 ? palette.secondary : palette.accent
    const glow = ctx.createLinearGradient(0, 0, 0, height)
    glow.addColorStop(0, rgba(color, 0))
    glow.addColorStop(0.28, rgba(color, palette.dark ? 0.055 : 0.045))
    glow.addColorStop(0.62, rgba(color, palette.dark ? 0.22 + opening * 0.4 : 0.17 + opening * 0.18))
    glow.addColorStop(1, rgba(palette.tertiary, 0))
    ctx.strokeStyle = glow
    for (let step = 0; step <= 28; step++) {
      folds[step] = base + Math.sin(step * 0.13 + drift + curtain) * width * (0.025 + opening * 0.09)
    }
    for (let filament = 0; filament < 42; filament++) {
      ctx.beginPath()
      for (let step = 0; step <= 28; step++) {
        const y = height * (step / 28 - 0.1)
        const x = folds[step]! + ribbons[filament * 29 + step]!
        if (step === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.lineWidth = 1.3 + Math.sin((filament / 42) * Math.PI) * 2
      ctx.stroke()
    }
  }
  for (let star = 0; star < 56; star++) {
    const x = (star * 167.31) % width
    const y = (star * star * 43.7) % height
    ctx.fillStyle = rgba(palette.tertiary, 0.12 + (1 + Math.sin(drift + star)) * 0.13)
    ctx.fillRect(x, y, star % 9 === 0 ? 2 : 1, 1)
  }
}
