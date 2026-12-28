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
  const h = Math.round(rand() * 360)
  const direction = rand() < 0.5 ? 1 : -1
  const hues = [
    h,
    h + direction * (30 + Math.round(rand() * 36)),
    h - direction * (45 + Math.round(rand() * 75)),
  ]
  const tone = (i: number, l: number, s = 74) => 'hsl(' + hues[i] + ',' + s + '%,' + l + '%)'
  const defs = hues
    .map(
      (_, i) =>
        '<radialGradient id="a' +
        i +
        '"><stop stop-color="' +
        tone(i, i === 0 ? 73 : 57) +
        '"/><stop offset=".46" stop-color="' +
        tone(i, 44) +
        '" stop-opacity=".85"/><stop offset="1" stop-color="' +
        tone(i, 31) +
        '" stop-opacity="0"/></radialGradient>',
    )
    .join('')
  const rot = Math.round(rand() * 360)
  const blobs = hues
    .map(
      (_, i) =>
        '<ellipse cx="' +
        Math.round(250 + rand() * 120) +
        '" cy="' +
        Math.round(94 + rand() * 65) +
        '" rx="' +
        Math.round(290 + 100 * rand()) +
        '" ry="' +
        Math.round(190 + rand() * 160) +
        '" transform="rotate(' +
        (rot + i * 120) +
        ' 300 300)" fill="url(#a' +
        i +
        ')"/>',
    )
    .join('')
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600"><defs>' +
    defs +
    '<filter id="grain" x="0%" y="0%" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".75" numOctaves="2" seed="' +
    (seed >>> 16) +
    '" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter><pattern id="noise" width="96" height="96" patternUnits="userSpaceOnUse"><rect width="96" height="96" filter="url(#grain)"/></pattern>' +
    '<linearGradient id="veil" x2="0.5" y2="1"><stop stop-color="white" stop-opacity=".15"/><stop offset=".5" stop-color="white" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".4"/></linearGradient></defs>' +
    '<rect width="600" height="600" fill="' +
    tone(0, 9) +
    '"/>' +
    blobs +
    '<rect width="600" height="600" fill="url(#veil)"/><rect width="600" height="600" fill="url(#noise)" opacity=".18"/></svg>'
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
