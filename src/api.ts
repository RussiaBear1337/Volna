import { Capacitor, CapacitorHttp } from '@capacitor/core'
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
  demo: boolean
  provider: 'Jackett' | 'Prowlarr'
  indexer: string
  torr: string
  key: string
}
export const initial: Config = { demo: true, provider: 'Jackett', indexer: '', torr: '', key: '' }
export const native = Capacitor.getPlatform() === 'android'
export function normalize(raw: string) {
  const value = raw.trim()
  const url = new URL(value.includes('://') ? value : 'http://' + value)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash)
    throw Error('Укажите адрес HTTP или HTTPS без логина и параметров.')
  return url.href.replace(/\/+$/, '')
}

async function request<T>(
  url: string,
  signal: AbortSignal,
  headers: Record<string, string> = {},
  data?: object,
  binary = false,
): Promise<T> {
  signal.throwIfAborted()
  const method = data ? 'POST' : 'GET'
  if (data) headers['Content-Type'] = 'application/json'
  if (native) {
    const response = await CapacitorHttp.request({
      url,
      method,
      headers,
      data,
      connectTimeout: 8000,
      readTimeout: 20000,
      responseType: binary ? 'arraybuffer' : 'json',
    })
    signal.throwIfAborted()
    if (response.status < 200 || response.status >= 300) throw Error('HTTP ' + response.status)
    return response.data as T
  }
  const controller = new AbortController()
  const relay = () => controller.abort()
  const timer = setTimeout(relay, 25000)
  signal.addEventListener('abort', relay)
  try {
    const res = await fetch(url, {
      headers,
      method,
      signal: controller.signal,
      body: data ? JSON.stringify(data) : undefined,
    })
    if (!res.ok) throw Error('HTTP ' + res.status)
    if (!binary) return await res.json()
    const bytes = new Uint8Array(await res.arrayBuffer())
    let str = ''
    for (let i = 0; i < bytes.length; i += 8192) str += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(str) as T
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', relay)
  }
}

export function searchParams(config: Config, query: string) {
  const { provider, indexer, key } = config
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
  const seeds = Number(item.Seeders ?? item.seeders) || 0
  return {
    ...describe(title),
    link,
    seeds,
    size: Number(item.Size ?? item.size) || 0,
    tracker: String(item.Tracker || item.indexer || config.provider),
    peers: Math.max(
      0,
      Number(item.Leechers ?? item.leechers ?? Number(item.Peers ?? item.peers) - seeds) || 0,
    ),
    date: isNaN(+date) ? '—' : date.toLocaleDateString('ru-RU'),
  }
}

async function verify(hit: Candidate, base: string, signal: AbortSignal) {
  const post = (body: object) => request<Torrent>(base + '/torrents', signal, {}, body)
  let info = await post({ action: 'add', link: hit.link, save_to_db: false, category: 'music' })
  if (!info.hash) throw Error('Нет хеша TorrServe')
  for (let i = 0; !info.file_stats?.length && i < 12; i++) {
    await new Promise((resolve) => setTimeout(resolve, 900))
    info = await post({ action: 'get', hash: info.hash })
  }
  if (!info.file_stats?.length) throw Error('Нет списка файлов')
  return inspect(hit, info, base)
}

export async function search(
  config: Config,
  query: string,
  signal: AbortSignal,
  onRelease: (result: Release) => void,
  onProgress: (done: number, total: number, failed: number) => void,
) {
  const { url, headers } = searchParams(config, query)
  const data = await request<Hit[] | { Results: Hit[] }>(url, signal, headers)
  const rows = Array.isArray(data) ? data : data.Results
  if (!Array.isArray(rows)) throw Error('Неверный ответ индексатора')
  const candidates = rows
    .map((r) => candidate(r, config))
    .filter((h): h is Candidate => !!h)
    .sort((a, b) => b.seeds - a.seeds)
  const seen = new Set<string>()
  const pending = candidates.filter((h) => !seen.has(h.link) && seen.add(h.link))
  const total = pending.length
  let done = 0,
    failed = 0
  onProgress(done, total, failed)
  async function worker() {
    while (pending.length && !signal.aborted) {
      const hit = pending.shift()!
      try {
        const r = await verify(hit, config.torr, signal)
        if (r && !signal.aborted) onRelease(r)
      } catch {
        failed++
      }
      if (!signal.aborted) onProgress(++done, total, failed)
    }
  }
  await Promise.all([worker(), worker(), worker()])
}

const art = new Map<string, string>()
export async function artwork(artist: string, name: string, signal: AbortSignal) {
  const query = [artist, name].filter(Boolean).join(' ')
  if (art.has(query)) return art.get(query)
  for (const term of [query, artist].filter(Boolean)) {
    const data = await request<{ data: { cover_big: string }[] }>(
      'https://api.deezer.com/search/album?limit=1&q=' + encodeURIComponent(term),
      signal,
    )
    const cover = data.data?.[0]?.cover_big
    if (!cover || !/^https:\/\/[a-z0-9.-]+\.dzcdn\.net\//i.test(cover)) continue
    const base64 = await request<string>(cover, signal, {}, undefined, true)
    const src = 'data:image/jpeg;base64,' + base64
    if (art.size >= 50) art.delete(art.keys().next().value!)
    art.set(query, src)
    return src
  }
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
  const { format: f } = await parseFromTokenizer(tokenizer, {
    skipCovers: true,
    skipPostHeaders: true,
  }).finally(() => tokenizer.close())
  const duration = f.duration && isFinite(f.duration) ? f.duration : undefined
  const kbps =
    f.bitrate && isFinite(f.bitrate)
      ? f.bitrate / 1000
      : duration
        ? (t.bytes * 8) / duration / 1000
        : undefined
  return {
    ...(duration && { duration }),
    ...(kbps && { kbps, reported: false }),
    ...(f.bitsPerSample && { bits: f.bitsPerSample }),
    ...(f.sampleRate && { hz: f.sampleRate }),
    ...(/^(M4A|ALAC)$/.test(t.codec) &&
      f.codec && { codec: /alac|lossless/i.test(f.codec) ? 'ALAC' : /aac/i.test(f.codec) ? 'AAC' : t.codec }),
  }
}
