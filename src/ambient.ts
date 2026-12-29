type Art = { artist: string; name: string; cover?: string }
type Palette = { accent: string; shade: string; glow: string; mist: string }
const palettes = new Map<string, Palette>()
const memo = new Map<string, string>()
export function ambientPalette(url: string) {
  if (!url.startsWith('linear-gradient(')) return
  const cached = palettes.get(url)
  if (cached) return cached
  // A playlist may outlive the in-memory artwork cache.
  const hues = Array.from(url.matchAll(/hsl\((\d+),/g), (m) => Number(m[1]))
  if (hues.length !== 3) return
  const palette = {
    accent: 'hsl(' + hues[0] + ',90%,79%)',
    shade: 'hsl(' + hues[0] + ',60%,19%)',
    glow: 'hsl(' + hues[1] + ',60%,17%)',
    mist: 'hsl(' + hues[2] + ',57%,14%)',
  }
  if (palettes.size >= 400) palettes.delete(palettes.keys().next().value!)
  palettes.set(url, palette)
  return palette
}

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
  const src =
    'linear-gradient(' +
    (120 + Math.floor(rand() * 31)) +
    'deg, ' +
    [tone(0, 77, 82), tone(1, 51, 61), tone(2, 20, 60)].join(', ') +
    ')'
  if (memo.size >= 400) {
    const first = memo.keys().next().value!
    memo.delete(first)
  }
  memo.set(key, src)
  return src
}
export function artFor(item: Art) {
  return item.cover && item.cover !== '/volna.svg' ? item.cover : ambient(item.artist, item.name)
}

// Share a single transparent wave image. The compositor paints the cover color with CSS.
const wave =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><path d="M3 17v6m6-12v18m6-24v30m6-22v14m6-18v22m6-27v32m6-24v16m5-10v4" transform="translate(211 224) scale(3.8)" stroke="#fff" stroke-width="4" stroke-linecap="round" fill="none" opacity=".30"/></svg>',
  )
export function artworkProps(src: string) {
  return src.startsWith('linear-gradient(') ? { src: wave, style: { backgroundImage: src } } : { src }
}
export async function jpeg(src: string) {
  const img = new Image()
  img.src = artworkProps(src).src
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 600
  const ctx = canvas.getContext('2d')!
  if (src.startsWith('linear-gradient(')) {
    const gradient = ctx.createLinearGradient(0, 0, 600, 600)
    src
      .match(/hsl\([\d,%]+\)/g)
      ?.slice(0, 3)
      .forEach((color, i) => gradient.addColorStop(i / 2, color))
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, 600, 600)
  }
  ctx.drawImage(img, 0, 0, 600, 600)
  return canvas.toDataURL('image/jpeg', 0.91)
}
