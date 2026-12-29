import { artistFor } from './discography'
import { converter, isFull } from './native'
import { codecTag } from './quality'
import { swarm, ec3Box, profileFor } from './surround'
import { native, request } from './http'
import { publicSearch, canonicalHash, searchTimeout, type Region, type FeedCache } from './publicSearch'
export { native } from './http'
import { service } from './bridge'
import {
  describe,
  inspect,
  safeTitle,
  type Candidate,
  type Release,
  type Torrent,
  type Track,
  type Quality,
} from './catalog'

export interface Config {
  hideFakes?: boolean
  region: Region
  proxy: string
  demo: boolean
  provider: 'auto' | 'Jackett' | 'Prowlarr'
  indexer: string
  torr: string
  key: string
}
export const initial: Config = {
  hideFakes: false,
  region: 'ru',
  proxy: '',
  demo: false,
  provider: 'auto',
  indexer: '',
  torr: 'http://127.0.0.1:8090',
  key: '',
}
export function restoreConfig(config: Config): Config {
  const values = { ...initial, ...config }
  values.hideFakes = values.hideFakes === true
  if (values.region !== 'global') values.region = 'ru'
  if (typeof values.proxy !== 'string') values.proxy = ''
  if (!values.torr?.trim()) values.torr = initial.torr
  if (!values.key?.trim() || !values.indexer?.trim() || !['Jackett', 'Prowlarr'].includes(values.provider))
    values.provider = 'auto'
  return values
}

export function normalize(raw: string) {
  const value = raw.trim()
  const url = new URL(value.includes('://') ? value : 'http://' + value)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
    throw Error('Укажите адрес HTTP или HTTPS без логина и параметров.')
  return url.href.replace(/\/+$/, '')
}

export function searchParams(config: Config, query: string) {
  const { provider, indexer, key } = config
  if (provider === 'auto') throw Error('Автопоиск не использует частный индексатор')
  if (provider === 'Jackett') {
    const params = new URLSearchParams({ apikey: key, Query: query, 'Category[]': '3000' })
    return { url: indexer + '/api/v2.0/indexers/all/results?' + params, headers: undefined }
  }
  const params = new URLSearchParams({ query, type: 'search', categories: '3000' })
  return { url: indexer + '/api/v1/search?' + params, headers: { 'X-Api-Key': key } }
}

type Hit = Record<string, unknown>
export function candidate(item: Hit, config: Config): Candidate | null {
  if (String(item.protocol || '').toLowerCase() === 'usenet') return null
  const title = String(item.Title || item.title || '')
  if (!title || !safeTitle(title)) return null
  let link = String(item.MagnetUri || item.magnetUrl || item.magnetUri || '')
  if (!link.startsWith('magnet:?')) {
    const dl = String(item.Link || item.downloadUrl || '')
    if (!dl) return null
    if (dl.startsWith('magnet:?')) link = dl
    else {
      let url: URL
      try {
        url = new URL(dl, config.indexer + '/')
      } catch {
        return null
      }
      if (!['http:', 'https:'].includes(url.protocol)) return null
      if (
        config.provider === 'Prowlarr' &&
        url.origin === new URL(config.indexer).origin &&
        !url.searchParams.has('apikey') &&
        !url.searchParams.has('apiKey')
      )
        url.searchParams.set('apikey', config.key)
      link = url.href
    }
  }
  const date = new Date(String(item.PublishDate || item.publishDate || ''))
  const seeds = swarm(item.Seeders ?? item.seeders)
  return {
    ...describe(title),
    link,
    seeds,
    size: Math.max(0, Number(item.Size ?? item.size) || 0),
    tracker: String(item.Tracker || item.indexer || config.provider),
    peers: Math.max(0, swarm(item.Leechers ?? item.leechers ?? Number(item.Peers ?? item.peers) - seeds)),
    date: isNaN(+date) ? '—' : date.toLocaleDateString('ru-RU'),
  }
}

class ConnectionError extends Error {}

export async function verify(hit: Candidate, base: string, signal: AbortSignal) {
  async function post(body: object) {
    try {
      return await request<Torrent>(base + '/torrents', signal, {}, body)
    } catch (e) {
      signal.throwIfAborted()
      // A rejected magnet or missing torrent does not mean the server is offline.
      if (e instanceof Error && /^HTTP (?:400|404|409|422|5\d\d)$/.test(e.message)) throw e
      throw new ConnectionError('TorrServe недоступен')
    }
  }
  let info = await post({ action: 'add', link: hit.link, save_to_db: false, category: 'music' })
  if (!info.hash) throw Error('Нет хеша TorrServe')
  for (let i = 0; !info.file_stats?.length && i < 12; i++) {
    // TorrServe omits file_stats while resolving metadata (stat 0/1).
    if (Array.isArray(info.file_stats) && (info.stat == null || info.stat === 2 || info.stat === 3))
      return null
    await new Promise((resolve) => setTimeout(resolve, 900))
    signal.throwIfAborted()
    info = await post({ action: 'get', hash: info.hash })
  }
  if (!info.file_stats?.length) {
    if (Array.isArray(info.file_stats) && info.stat !== 0 && info.stat !== 1) return null
    throw Error('Нет списка файлов')
  }
  return inspect(hit, info, base)
}

async function findCandidates(
  config: Config,
  query: string,
  signal: AbortSignal,
  publish: (hits: Candidate[]) => void,
  surround = false,
  artist?: string,
  cache?: FeedCache,
) {
  const extra =
    config.provider === 'auto'
      ? undefined
      : {
          name: config.provider,
          privateResult: (row: Hit) => candidate(row, config),
          async read(term: string) {
            const { url, headers } = searchParams(config, term)
            const data = await request<Hit[] | { Results: Hit[] }>(
              url,
              signal,
              headers,
              undefined,
              false,
              searchTimeout,
            )
            const rows = Array.isArray(data) ? data : data.Results
            if (!Array.isArray(rows)) throw Error('Неверный ответ индексатора')
            return rows
          },
        }
  return publicSearch(query, signal, publish, {
    region: config.region,
    proxy: config.proxy,
    extra,
    surround,
    artist,
    cache,
  })
}

export function preview(hit: Candidate): Release {
  const hash = hit.hash || canonicalHash(hit.link)
  return {
    ...hit,
    id: hash?.toLowerCase() || JSON.stringify([hit.tracker, hit.title, hit.size]),
    reported: true,
    albums: [],
  }
}

// Searching never registers a torrent. File validation belongs to opening or playing a card.
export async function search(
  config: Config,
  query: string,
  signal: AbortSignal,
  onBatch: (items: Release[]) => void = () => {},
  surround = false,
  artist?: string,
  cache?: FeedCache,
) {
  function batch(hits: Candidate[]) {
    signal.throwIfAborted()
    const seen = new Set<string>()
    const cards = hits.map(preview).filter((r) => !seen.has(r.id) && seen.add(r.id))
    onBatch(cards)
    return cards
  }
  const { candidates, unavailable } = await findCandidates(
    config,
    query,
    signal,
    batch,
    surround,
    artist ?? artistFor(query, []),
    cache,
  )
  return { items: batch(candidates), unavailable }
}

export async function resolveRelease(card: Release, base: string, signal: AbortSignal) {
  if (card.demo || !card.link) return card
  const { id, albums, cover, link, ...meta } = card
  const verified = await verify({ ...meta, link }, base, signal)
  signal.throwIfAborted()
  if (!verified) return null
  for (const a of verified.albums) {
    a.cover =
      albums.find((previous) => previous.name === a.name)?.cover ||
      (verified.albums.length === 1 ? cover : undefined)
  }
  return { ...verified, id, hash: canonicalHash(verified.id) ?? verified.hash, link, cover }
}

const limit = 65536
async function readRange(url: string, offset: number, signal: AbortSignal) {
  if (native) {
    const { base64 } = await service.read({ url, offset })
    return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  }
  const response = await fetch(url, {
    headers: { Range: 'bytes=' + offset + '-' + (offset + limit - 1) },
    signal,
  })
  if (!response.ok || !response.body || (offset > 0 && response.status !== 206))
    throw Error('Поток недоступен')
  const reader = response.body.getReader()
  const bytes = new Uint8Array(limit)
  let used = 0
  try {
    while (used < limit) {
      const { value, done } = await reader.read()
      if (done) break
      const part = value.subarray(0, limit - used)
      bytes.set(part, used)
      used += part.length
    }
    return bytes.subarray(0, used)
  } finally {
    await reader.cancel()
  }
}
export async function probe(t: Track, signal: AbortSignal): Promise<Partial<Quality>> {
  const demux = (
    {
      mka: 'matroska',
      mkv: 'matroska',
      m4a: 'mov',
      mp4: 'mov',
      thd: 'truehd',
      truehd: 'truehd',
      mlp: 'mlp',
      dts: 'dts',
      dtshd: 'dts',
      ec3: 'eac3',
      eac3: 'eac3',
    } as Record<string, string>
  )[t.file.split('.').at(-1)!.toLowerCase()]
  signal.throwIfAborted()
  let nativeInfo: Partial<Quality> | undefined
  if (isFull && demux) {
    try {
      const data = await converter.inspect({ url: t.url, demux })
      const { codec, channels, kbps, duration, bits, hz } = data
      if (codec) {
        nativeInfo = {
          codec: codecTag(codec, t.codec),
          profile: profileFor(codec, data.profile),
          ...(channels && { channels }),
          ...(bits && { bits }),
          ...(hz && { hz }),
          ...(duration && { duration }),
          ...(kbps > 0 && { kbps, reported: false }),
        }
        if (demux !== 'mov' || nativeInfo.profile !== 'eac3') return nativeInfo
      }
    } catch {
      signal.throwIfAborted()
    }
  }
  const { parseFromTokenizer } = await import('music-metadata')
  const { AbstractRandomAccessTokenizer, EndOfStreamError } = await import('strtok3/core')
  signal.throwIfAborted()
  // The parser must see the real length, including when the MP4 index is at EOF.
  class Ranges extends AbstractRandomAccessTokenizer {
    fileInfo = { path: t.file, size: t.bytes }
    cache = new Map<number, Uint8Array>()
    constructor() {
      super({ maxBufferSize: limit * 4 })
    }
    protected async readAt(
      target: Uint8Array,
      { position, length, mayBeLess }: import('strtok3/core').INormalizedReadChunkOptions,
    ) {
      let copied = 0
      while (copied < length && position < t.bytes) {
        signal.throwIfAborted()
        const offset = Math.floor(position / limit) * limit
        let chunk = this.cache.get(offset)
        if (!chunk) {
          if (this.cache.size >= 4) throw Error('Превышен лимит чтения метаданных')
          chunk = await readRange(t.url, offset, signal)
          this.cache.set(offset, chunk)
        }
        const start = position - offset
        const part = chunk.subarray(start, start + Math.min(length - copied, t.bytes - position))
        if (!part.length) break
        target.set(part, copied)
        position += part.length
        copied += part.length
      }
      if (!mayBeLess && copied < length) throw new EndOfStreamError()
      return copied
    }
  }
  const tokenizer = new Ranges()
  function findBox() {
    if (demux === 'mov')
      for (const bytes of tokenizer.cache.values()) {
        const box = ec3Box(bytes)
        if (box) return box
      }
  }
  const { format: f } = await parseFromTokenizer(tokenizer, {
    skipCovers: true,
    skipPostHeaders: true,
  })
    .catch((error) => {
      if (!nativeInfo && !findBox()) throw error
      return { format: {} as import('music-metadata').IFormat }
    })
    .finally(() => tokenizer.close())
  const duration = f.duration && isFinite(f.duration) ? f.duration : undefined
  const kbps = /\.(?:mkv|mp4)$/i.test(t.file)
    ? undefined
    : f.bitrate && isFinite(f.bitrate)
      ? f.bitrate / 1000
      : duration
        ? (t.bytes * 8) / duration / 1000
        : undefined
  return {
    ...(duration && { duration }),
    ...(kbps && { kbps, reported: false }),
    ...(f.numberOfChannels && { channels: f.numberOfChannels }),
    ...(f.bitsPerSample && { bits: f.bitsPerSample }),
    ...(f.sampleRate && { hz: f.sampleRate }),
    ...(demux && f.codec && { codec: codecTag(f.codec, t.codec), profile: profileFor(f.codec, f.codec) }),
    ...nativeInfo,
    ...findBox(),
  }
}
