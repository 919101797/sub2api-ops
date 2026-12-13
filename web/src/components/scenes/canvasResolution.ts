/** Bound backing-store memory while preserving native detail on common displays. */
export function cosmicCanvasResolution(width: number, height: number, devicePixelRatio: number) {
  const area = Math.max(width * height, 1)
  const budget = Math.min(4_200_000, Math.max(2_400_000, area))
  const ratio = Math.min(devicePixelRatio || 1, 2, Math.sqrt(budget / area))
  return { ratio, width: Math.max(1, Math.floor(width * ratio)), height: Math.max(1, Math.floor(height * ratio)) }
}
