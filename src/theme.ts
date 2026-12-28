import { ambientPalette } from './ambient'
import ColorThief from 'colorthief/dist/color-thief.mjs'
import { createContext, useContext, useEffect, useState, type CSSProperties } from 'react'

type Palette = { accent: string; shade: string; glow: string; mist: string }
const idle: Palette = { accent: 'rgb(91,236,215)', shade: '#121212', glow: '#121212', mist: '#121212' }
import { largeMemory } from './native'
const cache = new Map<string, Palette>()
// Keep recent decoded images warm under a pixel budget. WebView remains free to evict under pressure.
const recent = new Map<string, HTMLImageElement>()
let pixels = 0
function remember(src: string, img: HTMLImageElement) {
  const count = img.naturalWidth * img.naturalHeight
  const limit = ((largeMemory ? 48 : 12) * 1024 * 1024) / 4
  if (!count || count > limit) return
  const existing = recent.get(src)
  if (existing) {
    recent.delete(src)
    pixels -= existing.naturalWidth * existing.naturalHeight
  }
  while (pixels + count > limit && recent.size) {
    const first = recent.keys().next().value!
    const oldest = recent.get(first)!
    pixels -= oldest.naturalWidth * oldest.naturalHeight
    recent.delete(first)
  }
  recent.set(src, img)
  pixels += count
}
const thief = new ColorThief()
function rgb(values: number[]) {
  return 'rgb(' + values.map(Math.round).join(',') + ')'
}
function lighten(values: number[], amount: number) {
  return values.map((x) => x + (255 - x) * amount)
}
function luminance(values: number[]) {
  return values.reduce(
    (n, x, i) =>
      n + [0.2126, 0.7152, 0.0722][i] * (x <= 10 ? x / 3294.6 : ((x / 255 + 0.055) / 1.055) ** 2.4),
    0,
  )
}
export function palette(img: HTMLImageElement) {
  const colors = thief.getPalette(img, 6, 8)
  const score = (c: number[]) => Math.max(...c) - Math.min(...c)
  const main = colors.slice(0, 4).reduce((a, b) => (score(b) > score(a) + 14 ? b : a))
  const others = colors.filter((c) => c !== main)
  const second = others.find((c) => score(c) > 45) ?? others[0] ?? main
  const third = others.find((c) => c !== second) ?? main
  const spread = score(main)
  const normalized = spread < 22 ? main : main.map((v) => 230 - (170 * (Math.max(...main) - v)) / spread)
  let highlight = lighten(normalized, 0.08)
  while (luminance(highlight) < 0.46) highlight = lighten(highlight, 0.1)
  const shade = normalized.map((v, i) => 6 + v * 0.19 + main[i] * 0.12)
  return {
    accent: rgb(highlight),
    shade: rgb(shade),
    glow: rgb(second.map((v) => 12 + v * 0.26)),
    mist: rgb(third.map((v) => 8 + v * 0.27)),
  }
}
export const DynamicContext = createContext(true)
export function useColors(src?: string) {
  const dynamic = useContext(DynamicContext)
  if (!dynamic) src = undefined
  const [value, set] = useState(ambientPalette(src || '') ?? cache.get(src || '') ?? idle)
  useEffect(() => {
    if (!src) {
      set(idle)
      return
    }
    const known = ambientPalette(src) ?? cache.get(src)
    if (known) {
      const warm = recent.get(src)
      if (warm) remember(src, warm)
      set(known)
      return
    }
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      try {
        const p = palette(image)
        remember(src, image)
        if (cache.size >= (largeMemory ? 144 : 80)) cache.delete(cache.keys().next().value!)
        cache.set(src, p)
        set(p)
      } catch {
        set(idle)
      }
    }
    image.onerror = () => set(idle)
    image.src = src
    return () => {
      image.onload = image.onerror = null
    }
  }, [src])
  return {
    '--accent': value.accent,
    '--shade': value.shade,
    '--glow': value.glow,
    '--mist': value.mist,
  } as CSSProperties
}
