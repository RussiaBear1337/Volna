type Art = { artist: string; name: string; cover?: string }
type Palette = { accent: string; shade: string; glow: string; mist: string }
const palettes = new Map<string, Palette>()
const memo = new Map<string, string>()
export const ambientPalette = (url: string) => palettes.get(url)

export function ambient(artist: string, album: string) {
  const key = (artist.trim() + '\0' + album.trim()).normalize('NFC').toLowerCase()
  const known = memo.get(key)
  if (known) return known
  let seed = 2166136261
  for (const char of key) seed = Math.imul(seed ^ char.codePointAt(0)!, 16777619)
  const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const families = [
    [28, 8, -17],
    [202, 221, 246],
    [147, 166, 185],
    [263, 281, 307],
    [334, 350, 371],
    [185, 205, 224],
  ]
  const offset = Math.round(rand() * 18) - 9
  const hues = families[Math.floor(rand() * families.length)].map((h) => (h + offset + 360) % 360)
  const tone = (i: number, l: number, s = 68) => 'hsl(' + hues[i] + ',' + s + '%,' + l + '%)'
  const bend = Math.round(150 + rand() * 200)
  const mid = (0.4 + rand() * 0.22).toFixed(2)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
  <defs>
    <linearGradient id="silk" x1="0" y1="0" x2="1" y2="1">
      <stop stop-color="${tone(0, 77, 82)}"/><stop offset="${mid}" stop-color="${tone(1, 51, 61)}"/>
      <stop offset="1" stop-color="${tone(2, 20, 60)}"/>
    </linearGradient>
    <linearGradient id="fold" x1="0" y1="0" x2=".7" y2="1">
      <stop stop-color="#fff" stop-opacity="0"/><stop offset=".46" stop-color="#fff" stop-opacity=".16"/>
      <stop offset=".65" stop-color="#fff" stop-opacity=".035"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <filter id="soft"><feGaussianBlur stdDeviation="30"/></filter>
    <filter id="grain" x="0%" y="0%" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="${seed >>> 16}" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>
    <pattern id="noise" width="96" height="96" patternUnits="userSpaceOnUse"><rect width="96" height="96" filter="url(#grain)"/></pattern>
  </defs>
  <rect width="600" height="600" fill="url(#silk)"/>
  <path d="M-100 400 C140 520 ${bend} 110 710 70 L690 280 C350 150 280 670 -100 620 Z" fill="url(#fold)" filter="url(#soft)"/>
  <rect width="600" height="600" fill="url(#noise)" opacity=".11"/>
  <path d="M3 17v6m6-12v18m6-24v30m6-22v14m6-18v22m6-27v32m6-24v16m5-10v4" transform="translate(211 224) scale(3.8)" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".30"/>
  </svg>`
  const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  if (memo.size >= 400) {
    const first = memo.keys().next().value!
    palettes.delete(memo.get(first)!)
    memo.delete(first)
  }
  memo.set(key, src)
  palettes.set(src, {
    accent: tone(0, 79, 90),
    shade: tone(0, 19, 60),
    glow: tone(1, 17, 60),
    mist: tone(2, 14, 57),
  })
  return src
}
export function artFor(item: Art) {
  return item.cover && item.cover !== '/volna.svg' ? item.cover : ambient(item.artist, item.name)
}

export async function jpeg(src: string) {
  const img = new Image()
  img.src = src
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 600
  canvas.getContext('2d')!.drawImage(img, 0, 0, 600, 600)
  return canvas.toDataURL('image/jpeg', 0.91)
}
