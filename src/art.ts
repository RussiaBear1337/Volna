import { get, set, del, createStore } from 'idb-keyval'
import { native, request } from './http'
import { cleanTerm, comparable, matchTracks, stripArtist, type Recording } from './names'
import type { Album } from './catalog'
import type { Region } from './publicSearch'
export { cleanTerm } from './names'

type Identity = { artist: string; name: string }
export type Metadata = Identity & {
  artistArt?: boolean
  year?: string
  cover?: string
  itunes?: number
  mbid?: string
}
type Match = Omit<Metadata, 'cover'> & { url?: string }
type Apple = {
  artistName: string
  collectionName: string
  collectionId: number
  releaseDate?: string
  artworkUrl100?: string
  trackName?: string
  trackNumber?: number
  discNumber?: number
}
type Credit = { name?: string; artist?: { name: string }; joinphrase?: string }
type MB = {
  title: string
  id: string
  date?: string
  'artist-credit'?: Credit[]
  'cover-art-archive'?: { front?: boolean }
  media?: { position: number; tracks: { position: number; title: string }[] }[]
}
const apple = 'https://itunes.apple.com/'
const brainz = 'https://musicbrainz.org/ws/2/'
const mbHeaders: Record<string, string> = native
  ? { 'User-Agent': 'Volna/1.4.2 (https://github.com/RussiaBear1337/Volna)' }
  : {}
import { largeMemory } from './native'
const cache = new Map<string, Metadata>()
const tracks = new Map<string, Recording[]>()
const inFlight = new WeakMap<AbortSignal, Map<string, Promise<Metadata | undefined>>>()
const pendingTracks = new WeakMap<AbortSignal, Map<string, Promise<Recording[]>>>()
function remember<T>(map: Map<string, T>, key: string, value: T) {
  if (map.size >= (largeMemory ? 96 : 56)) map.delete(map.keys().next().value!)
  map.set(key, value)
}

function clean(artist: string, name: string) {
  const who = cleanTerm(artist)
  return { artist: who, name: stripArtist(cleanTerm(name), who) }
}
const year = (date?: string) => date?.match(/^(?:19|20)\d{2}/)?.[0]
const term = (id: Identity) => encodeURIComponent([id.artist, id.name].filter(Boolean).join(' '))
export function matches(id: Identity, artist: string, name: string) {
  if (!artist || !name || !comparable(id.name)) return false
  if (!id.artist) return comparable(id.name) === comparable(artist + ' ' + name)
  return comparable(id.artist) === comparable(artist) && comparable(id.name) === comparable(name)
}
const fullArt = (url?: string) => url?.replace('100x100bb', '600x600bb')
async function itunes(id: Identity, signal: AbortSignal, song?: string) {
  const q = song ? { artist: id.artist, name: cleanTerm(song) } : id
  const result = await request<{ results: Apple[] }>(
    apple + 'search?entity=' + (song ? 'song' : 'album') + '&media=music&limit=18&term=' + term(q),
    signal,
    {},
    undefined,
    false,
    3500,
  )
  const row = result.results.find(
    (r) =>
      matches(id, r.artistName, r.collectionName) &&
      (!song || comparable(r.trackName || '') === comparable(cleanTerm(song))),
  )
  if (row)
    return {
      name: row.collectionName,
      artist: row.artistName,
      year: year(row.releaseDate),
      itunes: row.collectionId,
      url: fullArt(row.artworkUrl100),
    }
}
async function deezer(id: Identity, signal: AbortSignal) {
  type Item = { title: string; artist?: { name: string }; cover_big?: string; release_date?: string }
  const result = await request<{ data: Item[] }>(
    'https://api.deezer.com/search/album?limit=12&q=' + term(id),
    signal,
    {},
    undefined,
    false,
    3200,
  )
  const row = result.data.find((r) => matches(id, r.artist?.name || '', r.title))
  if (row)
    return { artist: row.artist!.name, name: row.title, year: year(row.release_date), url: row.cover_big }
}

let nextBrainz = 0
async function mbRequest<T>(path: string, signal: AbortSignal) {
  // Reserve only when sending. A cancelled search cannot leave a long queue of reservations.
  while (Date.now() < nextBrainz) {
    signal.throwIfAborted()
    await new Promise((resolve) => setTimeout(resolve, nextBrainz - Date.now()))
  }
  signal.throwIfAborted()
  nextBrainz = Date.now() + 1050
  return request<T>(brainz + path, signal, mbHeaders, undefined, false, 4000)
}
const credit = (r: MB) =>
  r['artist-credit']?.map((c) => (c.name || c.artist?.name || '') + (c.joinphrase || '')).join('') || ''
async function musicBrainz(id: Identity, signal: AbortSignal) {
  const query = id.artist
    ? 'release:"' + id.name.replace(/["\\]/g, '') + '" AND artist:"' + id.artist.replace(/["\\]/g, '') + '"'
    : id.name
  const data = await mbRequest<{ releases: MB[] }>(
    'release/?fmt=json&limit=15&query=' + encodeURIComponent(query),
    signal,
  )
  const rows = data.releases
    .filter((r) => matches(id, credit(r), r.title) && /^[\da-f-]{36}$/i.test(r.id))
    .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'))
  const row = rows.find((r) => r['cover-art-archive']?.front) ?? rows[0]
  if (row)
    return {
      artist: credit(row),
      name: row.title,
      year: year(rows[0].date),
      mbid: row.id,
      url: 'https://coverartarchive.org/release/' + row.id + '/front-1200',
    }
}
async function image(url: string | undefined, signal: AbortSignal) {
  if (!url || !/^https:\/\/(?:[a-z\d.-]+\.(?:mzstatic\.com|dzcdn\.net)|coverartarchive\.org)\//i.test(url))
    return
  const data = await request<string>(url, signal, {}, undefined, true, 5000)
  if (!data || data.length > 6000000 || !/^(?:\/9j\/|iVBOR|UklGR)/.test(data)) return
  const type = data.startsWith('/9j/') ? 'jpeg' : data.startsWith('iVBOR') ? 'png' : 'webp'
  return 'data:image/' + type + ';base64,' + data
}

const images = createStore('volna-images', 'covers')
type Cached = { url: string; meta: Metadata; expires?: number }
function address(region: Region, id: Identity) {
  return 'volna.art.' + region + ':' + comparable(id.artist) + ':' + comparable(id.name)
}
export function cachedArt(artist: string, name: string, region: Region): Cached | undefined {
  try {
    const hit = JSON.parse(
      localStorage.getItem(address(region, clean(artist, name))) || 'null',
    ) as Cached | null
    if (hit && (!hit.expires || hit.expires > Date.now())) return hit
  } catch {
    return
  }
}
function saveURL(id: Identity, region: Region, url: string, meta: Metadata) {
  try {
    const key = address(region, id)
    const keys = Object.keys(localStorage).filter((k) => k.startsWith('volna.art.'))
    if (keys.length >= 260 && !keys.includes(key)) {
      const old = keys[0]
      const prev = JSON.parse(localStorage.getItem(old) || 'null')
      localStorage.removeItem(old)
      if (prev?.url) for (const px of [300, 600]) void del(atSize(prev.url, px), images).catch(() => {})
    }
    const { cover, ...small } = meta
    localStorage.setItem(
      key,
      JSON.stringify({ url, meta: small, expires: meta.artistArt ? Date.now() + 86400000 : undefined }),
    )
  } catch {
    /* Only the artwork cache is optional. */
  }
}
function atSize(url: string, size: number) {
  return url
    .replace(/(?:100|300|600)x(?:100|300|600)bb/, size + 'x' + size + 'bb')
    .replace('/front-1200', size === 300 ? '/front-500' : '/front-1200')
}
async function loadCover(url: string, size: number, signal: AbortSignal) {
  const path = atSize(url, size)
  const stored =
    typeof indexedDB === 'undefined' ? undefined : await get<string>(path, images).catch(() => undefined)
  if (stored) return stored
  const data = await image(path, signal)
  if (data && typeof indexedDB !== 'undefined') void set(path, data, images).catch(() => {})
  return data
}
// Share one artist lookup for misses from the same search. Never inherit another album's ID or year.
const artists = new WeakMap<AbortSignal, Map<string, Promise<{ cover: string; url: string } | undefined>>>()
function artistArt(artist: string, region: Region, signal: AbortSignal, size: number) {
  const key = [region, size, comparable(artist)].join(':')
  let pending = artists.get(signal)
  if (!pending) {
    pending = new Map()
    artists.set(signal, pending)
  }
  async function lookup() {
    const who = encodeURIComponent(artist)
    if (region === 'global') {
      try {
        const data = await request<{ data: { name: string; picture_big?: string }[] }>(
          'https://api.deezer.com/search/artist?limit=6&q=' + who,
          signal,
          {},
          undefined,
          false,
          2600,
        )
        const url = data.data.find((a) => comparable(a.name) === comparable(artist))?.picture_big
        if (url) {
          const cover = await loadCover(url, size, signal)
          if (cover) return { url, cover }
        }
      } catch {
        signal.throwIfAborted()
      }
    }
    const rows = await request<{ results: Apple[] }>(
      apple + 'search?entity=song&attribute=artistTerm&media=music&limit=12&term=' + who,
      signal,
      {},
      undefined,
      false,
      3200,
    )
    const urls = new Set(
      rows.results
        .filter((a) => a.artistName && comparable(a.artistName) === comparable(artist))
        .map((a) => fullArt(a.artworkUrl100))
        .filter(Boolean),
    )
    for (const url of [...urls].slice(0, 2)) {
      if (!url) continue
      const cover = await loadCover(url, size, signal).catch(() => undefined)
      if (cover) return { url, cover }
      signal.throwIfAborted()
    }
  }
  if (!pending.has(key))
    pending.set(
      key,
      lookup().catch(() => {
        signal.throwIfAborted()
        return undefined
      }),
    )
  return pending.get(key)!
}
async function resolve(id: Identity, region: Region, signal: AbortSignal, size: number) {
  const album = !!id.name && !/^(?:discography|дискография)$/i.test(id.name)
  const cached = cachedArt(id.artist, id.name, region)
  if (cached) {
    try {
      const cover = await loadCover(cached.url, size, signal)
      if (cover) return { ...cached.meta, cover }
    } catch {
      signal.throwIfAborted()
    }
  }
  const sources: ((id: Identity, signal: AbortSignal) => Promise<Match | undefined>)[] = [itunes]
  if (region === 'global') sources.push(deezer)
  sources.push(musicBrainz)
  let result: Metadata | undefined
  for (const provider of album ? sources : []) {
    signal.throwIfAborted()
    try {
      const match = await provider(id, signal)
      if (!match) continue
      const { url, ...data } = match
      result = { ...data, ...result, year: result?.year ?? data.year }
      if (url) result.cover = await loadCover(url, size, signal)
      if (result.cover && url) {
        saveURL(id, region, url, result)
        break
      }
    } catch {
      signal.throwIfAborted()
    }
  }
  if (!result?.cover && comparable(id.artist) && !/^(?:various artists|va|сборник)$/i.test(id.artist)) {
    const fallback = await artistArt(id.artist, region, signal, size)
    if (fallback) {
      result = { ...(result || id), cover: fallback.cover, artistArt: true }
      saveURL(id, region, fallback.url, result)
    }
  }
  return result
}

export function identify(
  artist: string,
  name: string,
  signal: AbortSignal,
  region: Region = 'ru',
  size: 300 | 600 = 600,
) {
  const id = clean(artist, name)
  const key = [size, region, comparable(id.artist), comparable(id.name)].join(':')
  const known = cache.get(key)
  if (known) return Promise.resolve(known)
  let requests = inFlight.get(signal)
  if (!requests) {
    requests = new Map()
    inFlight.set(signal, requests)
  }
  const pending = requests.get(key)
  if (pending) return pending
  const task = resolve(id, region, signal, size).then((meta) => {
    signal.throwIfAborted()
    if (meta?.cover && !meta.artistArt) remember(cache, key, meta)
    return meta
  })
  requests.set(key, task)
  return task
}
export async function artwork(artist: string, name: string, signal: AbortSignal, region: Region = 'ru') {
  return (await identify(artist, name, signal, region))?.cover
}

async function officialTracks(meta: Metadata, signal: AbortSignal) {
  if (meta.itunes) {
    try {
      const data = await request<{ results: Apple[] }>(
        apple + 'lookup?id=' + meta.itunes + '&entity=song&limit=200',
        signal,
        {},
        undefined,
        false,
        4000,
      )
      const songs = data.results.flatMap((r) =>
        r.collectionId === meta.itunes && r.trackName && r.trackNumber
          ? [{ name: r.trackName, number: r.trackNumber, disc: r.discNumber || 1 }]
          : [],
      )
      if (songs.length) return songs
    } catch {
      signal.throwIfAborted()
    }
  }
  const mbid = meta.mbid ?? (await musicBrainz(meta, signal))?.mbid
  if (!mbid) return []
  const album = await mbRequest<MB>('release/' + mbid + '?inc=recordings+artist-credits&fmt=json', signal)
  if (album.id !== mbid || !matches(meta, credit(album), album.title)) return []
  return (
    album.media?.flatMap((d) =>
      d.tracks.map((t) => ({ name: t.title, number: t.position, disc: d.position })),
    ) ?? []
  )
}

export function labels({ artist, name, year, cover }: Metadata) {
  return { artist, name, year, ...(cover && { cover }) }
}
export async function enrichAlbum(album: Album, signal: AbortSignal, region: Region, update: () => void) {
  const id = clean(album.artist, album.name)
  let meta = await identify(id.artist, id.name, signal, region)
  if (!meta?.itunes && !meta?.mbid && id.artist && album.tracks.length) {
    // Song search can find releases omitted from the album search. Require the same collection.
    const match = await itunes(id, signal, album.tracks[0].name).catch(() => undefined)
    if (match) {
      const cover = match.url && (await loadCover(match.url, 600, signal).catch(() => undefined))
      meta = { ...match, cover: cover || meta?.cover, artistArt: !cover && meta?.artistArt }
      if (cover && match.url) saveURL(id, region, match.url, meta)
    }
  }
  signal.throwIfAborted()
  if (!meta) return
  Object.assign(album, labels(meta))
  update()
  if (meta.artistArt && !meta.itunes && !meta.mbid) return
  const key = [meta.itunes, meta.mbid, comparable(meta.artist), comparable(meta.name)].join(':')
  let list = tracks.get(key)
  if (!list) {
    let requests = pendingTracks.get(signal)
    if (!requests) {
      requests = new Map()
      pendingTracks.set(signal, requests)
    }
    const task = requests.get(key) ?? officialTracks(meta, signal)
    requests.set(key, task)
    list = await task
    signal.throwIfAborted()
    if (list.length) remember(tracks, key, list)
  }
  matchTracks(album.tracks, list, album.disc)
  update()
}
