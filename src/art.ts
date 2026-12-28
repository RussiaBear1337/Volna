import { native, request } from './http'

export function cleanTerm(value: string) {
  const original = value
    .replaceAll('_', ' ')
    .replace(/\[[^\]]*]|\([^)]*\)|\{[^}]*}/g, ' ')
    .trim()
  return (
    original
      .replace(/^\s*(?:\d{1,3}[\s.)_-]+|(?:19|20)\d{2}\s*[-–—. ]+)+/, '')
      .replace(/\b(?:19|20)\d{2}\b/g, ' ')
      .replace(
        /(?:^|[\s,./–—-])(?:web(?:-dl)?|cd[ -]?rip|vinyl[ -]?rip|flac|mp3|alac|wav|lossless|tracks|потреково|(?:16|24|32)[-/ ]|\d{2,4}\s*k(?:hz|bps)).*$/i,
        ' ',
      )
      .replace(/^[\s.\-–—]+|[\s.\-–—]+$/g, '')
      .replace(/\s+/g, ' ') || original
  )
}

const cache = new Map<string, string>()
let nextBrainz = 0
async function brainz(artist: string, album: string, signal: AbortSignal) {
  const wait = Math.max(Date.now(), nextBrainz)
  nextBrainz = wait + 1100
  if (wait > Date.now()) await new Promise((resolve) => setTimeout(resolve, wait - Date.now()))
  signal.throwIfAborted()
  const query = [
    'release:"' + album.replaceAll('"', '') + '"',
    artist && 'artist:"' + artist.replaceAll('"', '') + '"',
  ]
    .filter(Boolean)
    .join(' AND ')
  const headers: Record<string, string> = {}
  if (native) headers['User-Agent'] = 'Volna/1.2 (https://github.com/RussiaBear1337/Volna)'
  const result = await request<{ releases: { id: string; 'cover-art-archive'?: { front: boolean } }[] }>(
    'https://musicbrainz.org/ws/2/release/?fmt=json&limit=5&query=' + encodeURIComponent(query),
    signal,
    headers,
    undefined,
    false,
    5000,
  )
  const id = (result.releases.find((r) => r['cover-art-archive']?.front) ?? result.releases[0])?.id
  if (id && /^[a-f\d-]{36}$/i.test(id)) return 'https://coverartarchive.org/release/' + id + '/front-500'
}
export async function artwork(rawArtist: string, rawName: string, signal: AbortSignal) {
  const artist = cleanTerm(rawArtist)
  let name = cleanTerm(rawName)
  if (artist && name.toLowerCase().startsWith(artist.toLowerCase() + ' - '))
    name = name.slice(artist.length + 3)
  const term = [artist, name].filter(Boolean).join(' ')
  if (!term) return
  const key = term.toLowerCase()
  if (cache.has(key)) return cache.get(key)
  const q = encodeURIComponent(term)
  const providers = [
    async () => {
      const rows = await request<{ results: { artworkUrl100?: string; collectionName?: string }[] }>(
        'https://itunes.apple.com/search?entity=album&media=music&limit=6&term=' + q,
        signal,
        {},
        undefined,
        false,
        4500,
      )
      const row =
        rows.results.find((r) => r.collectionName?.toLowerCase() === name.toLowerCase()) ?? rows.results[0]
      return row?.artworkUrl100?.replace('100x100bb', '600x600bb')
    },
    async () => {
      const res = await request<{ data: { cover_big?: string; title?: string }[] }>(
        'https://api.deezer.com/search/album?limit=5&q=' + q,
        signal,
        {},
        undefined,
        false,
        4500,
      )
      return (res.data.find((r) => r.title?.toLowerCase() === name.toLowerCase()) ?? res.data[0])?.cover_big
    },
    () => brainz(artist, name, signal),
  ]
  for (const provider of providers) {
    signal.throwIfAborted()
    try {
      const url = await provider()
      if (
        !url ||
        !/^https:\/\/(?:[a-z\d.-]+\.(?:mzstatic\.com|dzcdn\.net)|coverartarchive\.org)\//i.test(url)
      )
        continue
      const data = await request<string>(url, signal, {}, undefined, true, 6000)
      if (!data || data.length > 6000000 || !/^(?:\/9j\/|iVBOR|UklGR)/.test(data)) continue
      const src =
        'data:image/' +
        (data.startsWith('/9j/') ? 'jpeg' : data.startsWith('iVBOR') ? 'png' : 'webp') +
        ';base64,' +
        data
      if (cache.size >= 64) cache.delete(cache.keys().next().value!)
      cache.set(key, src)
      return src
    } catch {
      signal.throwIfAborted()
    }
  }
}
