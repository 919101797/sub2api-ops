import moonUrl from '../../assets/moon-lro.webp'
import earthUrl from '../../assets/earth-blue-marble.webp'
import nebulaUrl from '../../assets/nebula-material.webp'
import groundUrl from '../../assets/lunar-ground.webp'
import changeUrl from '../../assets/moon-story/change.png'
import palaceUrl from '../../assets/moon-story/moon-palace.png'
import rocketUrl from '../../assets/moon-story/crew-rocket.png'
import cloudUrl from '../../assets/moon-story/era-clouds.png'
import panguUrl from '../../assets/myth-stories/pangu.png'
import nuwaUrl from '../../assets/myth-stories/nuwa.png'
import veilUrl from '../../assets/myth-stories/star-veil.png'
import horizonsUrl from '../../assets/legends/horizons.webp'
import spiritsUrl from '../../assets/legends/spirits.webp'
import immortalsUrl from '../../assets/legends/immortals.webp'
import oceanUrl from '../../assets/legends/ocean.webp'
import springUrl from '../../assets/legends/spring.webp'
import type { CosmicStyle } from './cosmicMotion'
import type { LegendStyle } from './legendStory'

export function hash(x: number, y: number, seed = 0) {
  let n = Math.imul(x + seed * 71, 374761393) ^ Math.imul(y + seed * 137, 668265263)
  n = Math.imul(n ^ (n >>> 13), 1274126177)
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295
}
export function blend(a: [number, number, number], b: [number, number, number], t: number) {
  return a.map((v, i) => v + (b[i]! - v) * t) as [number, number, number]
}
const images = new Map<string, HTMLImageElement>()
const decoded = new WeakMap<HTMLImageElement, Promise<void>>()
function texture(url: string) {
  let image = images.get(url)
  if (!image) {
    image = new Image()
    image.decoding = 'async'
    image.src = url
    images.set(url, image)
  }
  return image
}
export const getMoonTexture = () => texture(moonUrl)
export const getEarthTexture = () => texture(earthUrl)
export const getNebulaTexture = () => texture(nebulaUrl)
export const getGroundTexture = () => texture(groundUrl)
export const getChangeTexture = () => texture(changeUrl)
export const getPalaceTexture = () => texture(palaceUrl)
export const getRocketTexture = () => texture(rocketUrl)
export const getMoonCloudTexture = () => texture(cloudUrl)
export const getPanguTexture = () => texture(panguUrl)
export const getNuwaTexture = () => texture(nuwaUrl)
export const getStarVeilTexture = () => texture(veilUrl)
export const getHorizonTexture = () => texture(horizonsUrl)
export const getSpiritsTexture = () => texture(spiritsUrl)
export const getImmortalsTexture = () => texture(immortalsUrl)
export const getOceanTexture = () => texture(oceanUrl)
export const getSpringTexture = () => texture(springUrl)

// 与 CosmicPreview 的取景进度对应，未入镜的角色、地形和桃树只在选用主题时加载。
const previews = {
  moon: [getMoonTexture, getEarthTexture, getRocketTexture],
  galaxy: [getStarVeilTexture],
  nebula: [getNebulaTexture, getNuwaTexture, getMoonCloudTexture],
  kunpeng: [getHorizonTexture, getOceanTexture, getSpiritsTexture, getMoonCloudTexture],
  kuafu: [getHorizonTexture, getImmortalsTexture],
  qixi: [getHorizonTexture, getImmortalsTexture, getMoonTexture, getMoonCloudTexture],
}
const sources = {
  ...previews,
  moon: [...previews.moon, getGroundTexture, getChangeTexture, getPalaceTexture, getMoonCloudTexture],
  galaxy: [...previews.galaxy, getPanguTexture],
  kuafu: [...previews.kuafu, getSpringTexture],
}

// 缩略图与主画面共享同一次解码，切换明暗、快速重选也不重复入队。
export function prepareCosmicTextures(style: CosmicStyle | LegendStyle, mode: 'scene' | 'preview' = 'scene') {
  const assets = mode === 'preview' ? previews[style] : sources[style]
  return Promise.all(assets.map((source) => {
    const image = source()
    let ready = decoded.get(image)
    if (!ready) {
      ready = image.decode().catch((error) => {
        decoded.delete(image)
        throw error
      })
      decoded.set(image, ready)
    }
    return ready
  }))
}
