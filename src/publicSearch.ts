import { bySeeds, swarm, queries, audioTags, hasSpatialTag } from './surround'
import { describe, brokenTitle, safeTitle, type Candidate } from './catalog'
import { request } from './http'
import { isBox } from './discography'
import { bytes, parseListings, detailsHash } from './htmlSearch'

export type Region = 'ru' | 'global'
type Row = Record<string, unknown>
type Feed = { source: string; rows: Row[]; privateResult?: (row: Row) => Candidate | null }
type Source = { name: string; read: (term: string) => Promise<Row[]>; privateResult?: Feed['privateResult'] }
export type FeedCache = Map<string, { time: number; rows: Row[] }>
type Options = {
  cache?: FeedCache
  region: Region
  proxy?: string
  extra?: Source
  surround?: boolean
  artist?: string
}
const audio =
  /(?:^|[^a-z0-9])(?:flac|mp3|alac|atmos|5[.,]1|7[.,]1|truehd|dts|sacd|mlp|surround|blu[ .-]?ray audio|pure audio|e[ .-]?ac-?3|joc|quad|wav|wavpack|aiff|m4a|ape|ds[fd]|dsd\d*|ogg|opus|music|lossless|discography|cd[ .-]?rip|vinyl[ .-]?rip|\d{2,3}\s*k(?:bps|bit\/s)|дискография|потреково)(?![a-z0-9])/i
const unrelated =
  /(?:^|[^a-z0-9])(?:\d{3,4}p|[xh][ .]?26[45]|hevc|avi|audiobooks?|аудиокниг[аи]?|apk|exe|web[ .-]?dlrip)(?![a-z0-9])/i

function count(value: unknown) {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

export function publicUrls(query: string, region: Region = 'ru') {
  const term = query.trim()
  const bay = '/q.php?' + new URLSearchParams({ q: term || 'FLAC', cat: '101,104' })
  const q = new URLSearchParams({ q: term || 'FLAC' })
  const urls: Record<string, string> = {
    'Torrents CSV':
      'https://torrents-csv.com/service/search?' + new URLSearchParams({ q: term || 'MP3', size: '50' }),
    'SolidTorrents · EU': 'https://solidtorrents.eu/api/v1/search?' + q + '&sort=seeders&category=Audio',
    SolidTorrents: 'https://solidtorrents.to/api/v1/search?' + q + '&sort=seeders&category=Audio',
    BitSearch: 'https://bitsearch.eu/search?' + q + '&sortBy=seeders&page=1',
  }
  if (region === 'global') urls.APIBay = 'https://apibay.org' + bay
  return urls
}
export function listingUrls(term: string, region: Region) {
  const path = encodeURIComponent(term)
  const slug = encodeURIComponent(term.replace(/\s+/g, '-'))
  const urls: Record<string, string> = {
    '1337x · Music': 'https://1337x.to/category-search/' + path + '/Music/1/',
    '1337x · Music (ST)': 'https://1337x.st/category-search/' + path + '/Music/1/',
    '1337x · Other': 'https://1337x.to/category-search/' + path + '/Other/1/',
    TorrentGalaxy: 'https://torrentgalaxy.to/torrents.php?search=' + path + '&sort=seeders&order=desc',
    GloDLS: 'https://glodls.to/search_results.php?search=' + path + '&sort=seeders&order=desc',
    LimeTorrents: 'https://www.limetorrents.fun/search/music/' + path + '/seeders/1/',
    Torlock: 'https://www.torlock.com/music/torrents/' + slug + '.html',
    RuTor: 'https://rutor.info/search/0/2/000/0/' + path,
    'RuTor · зеркало': 'https://rutor.is/search/0/2/000/0/' + path,
    'Knaben · Web': 'https://knaben.org/search/' + path + '/0/1/seeders',
    'The Pirate Bay · зеркало': 'https://thepiratebay10.info/search/' + path + '/0/7/101,104',
  }
  if (region === 'global')
    urls['The Pirate Bay'] = 'https://thepiratebay.org/search.php?q=' + path + '&cat=101,104'
  return urls
}
export function normalizeProxy(value: string, region: Region) {
  if (!value.trim()) return ''
  const url = new URL(value.trim())
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.hash)
    throw Error('Укажите HTTP(S) URL прокси без логина и фрагмента.')
  if (region === 'ru' && /(?:^|\.)(?:apibay\.org|deezer\.com)\.?$/i.test(url.hostname))
    throw Error('Этот адрес отключён для российского профиля.')
  return url.href
}
function unpack(data: unknown) {
  const obj = data as Row | null
  const rows = Array.isArray(data) ? data : (obj?.torrents ?? obj?.results ?? obj?.hits ?? obj?.data)
  if (!Array.isArray(rows)) throw Error('Неизвестный ответ каталога')
  return rows.filter((item): item is Row => !!item && typeof item === 'object').slice(0, 200)
}

// A v1 BTIH may be expressed as 32 base32 digits or 40 hexadecimal digits.
export function canonicalHash(value: unknown) {
  if (typeof value !== 'string') return
  let hash = value.trim()
  if (/^magnet:\?/i.test(hash)) {
    const xt = new URLSearchParams(hash.slice(8)).getAll('xt').find((x) => /^urn:btih:/i.test(x))
    hash = xt?.slice(9) ?? ''
  }
  if (/^[a-z2-7]{32}$/i.test(hash)) {
    let bits = 0,
      buffer = 0,
      out = ''
    for (const c of hash.toUpperCase()) {
      buffer = (buffer << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c)
      bits += 5
      if (bits >= 8) {
        bits -= 8
        out += ((buffer >>> bits) & 255).toString(16).padStart(2, '0')
      }
    }
    hash = out
  }
  if (/^[a-f\d]{40}$/i.test(hash) && !/^0+$/.test(hash)) return hash.toLowerCase()
}
export function infoHash(row: Row) {
  for (const field of [
    row.info_hash,
    row.infohash,
    row.infoHash,
    row.InfoHash,
    row.hash,
    row.magnet,
    row.magnetUrl,
    row.MagnetUri,
    row.magnetUri,
    row.Link,
    row.link,
    row.downloadUrl,
    ...(Array.isArray(row.magnetLinks) ? row.magnetLinks : []),
  ]) {
    const hash = canonicalHash(field)
    if (hash) return hash
  }
}

// Only indexer-provided audio fields contribute evidence. Search terms, URLs and generic categories do not.
function indexTags(row: Row) {
  function labels(data: Row) {
    const channels = data.channels ?? data.audioChannels
    return [
      data.tags,
      data.Tags,
      data.codec,
      data.audioCodec,
      data.audio_codec,
      data.format,
      data.audioFormat,
      data.audio_format,
      data.channelLayout,
      data.channel_layout,
      Number(channels) === 6 ? '5.1' : Number(channels) === 8 ? '7.1' : channels,
    ]
      .flat()
      .filter((v) => typeof v === 'string' || typeof v === 'number')
  }
  const fields = labels(row)
  for (const meta of [row.metadata, row.audio, row.mediaInfo]) {
    if (typeof meta === 'string') fields.push(meta)
    else if (meta && typeof meta === 'object') fields.push(...labels(meta as Row))
  }
  return audioTags(fields.join(' '))
}
function toCandidate(
  row: Row,
  source: string,
  title: string,
  hash: string | undefined,
  metadata: string[],
): Candidate | undefined {
  if (!hash || unrelated.test(title)) return
  if (/\b(?:mkv|mp4)\b/i.test(title) && !audioTags(title).length && !hasSpatialTag(metadata)) return
  const category = String(row.category ?? row.categoryId ?? '')
  const bay = source.startsWith('APIBay')
  if (bay && category && !['101', '104'].includes(category)) return
  const music = /(?:audio|music|lossless|^10[14]$|\b100[012]000\b)/i.test(category)
  const knabenAudio = source.startsWith('Knaben') && source !== 'Knaben · Web'
  if (
    !bay &&
    !knabenAudio &&
    source !== 'Прокси' &&
    !music &&
    !audio.test(title) &&
    !isBox(title) &&
    !hasSpatialTag(metadata)
  )
    return
  const detail = row.swarm as Row | undefined
  const dateValue = row.added ?? row.created_unix ?? row.created ?? row.date ?? row.imported ?? row.createdAt
  const seconds = count(dateValue)
  const date = new Date(seconds ? (seconds < 1e12 ? seconds * 1000 : seconds) : String(dateValue ?? ''))
  const description = describe(title)
  return {
    ...description,
    codec: description.codec || (category === '104' ? 'FLAC' : ''),
    seeds: swarm(row.seeders ?? row.seeds ?? detail?.seeders),
    peers: swarm(row.leechers ?? row.peers ?? detail?.leechers),
    size: count(bytes(String(row.size_bytes ?? row.bytes ?? row.size ?? ''))),
    date: Number.isFinite(+date) ? date.toLocaleDateString('ru-RU') : '—',
    tracker: source,
    link: 'magnet:?xt=urn:btih:' + hash + '&dn=' + encodeURIComponent(title),
  }
}

// Parse each response once, including when a slower mirror invalidates an earlier hash.
function mergeFeed(
  best: Map<string, Candidate>,
  blocked: Set<string>,
  { source, rows, privateResult }: Feed,
) {
  let changed = false
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue
    const hash = infoHash(row)
    const title = String(row.Title ?? row.name ?? row.title ?? '').trim()
    if (
      !title ||
      title.length > 1024 ||
      /[\ud800-\udfff]/u.test(title) ||
      /no results (returned|found)/i.test(title)
    )
      continue
    // A clipped caption is local to that indexer. A CUE or software tag invalidates the hash.
    if (brokenTitle(title)) continue
    if (!safeTitle(title)) {
      if (hash) {
        blocked.add(hash)
        if (best.delete(hash)) changed = true
      }
      continue
    }
    if (hash && blocked.has(hash)) continue
    const metadata = indexTags(row)
    const hit = privateResult ? privateResult(row) : toCandidate(row, source, title, hash, metadata)
    if (!hit) continue
    if (metadata.length) hit.tags = [...new Set([...(hit.tags || []), ...metadata])]
    const key = hash || hit.link
    const previous = best.get(key)
    const winner = previous && previous.seeds >= hit.seeds ? previous : hit
    if (
      previous &&
      winner === previous &&
      (previous.size || !hit.size) &&
      (!hit.caution || previous.caution) &&
      (hit.tags || []).every((t) => previous.tags?.includes(t))
    )
      continue
    changed = true
    best.set(key, {
      ...winner,
      hash,
      size: winner.size || previous?.size || hit.size || 0,
      caution: previous?.caution || hit.caution,
      tags: [...new Set([...(previous?.tags || []), ...(hit.tags || [])])],
    })
  }
  return changed
}

function ranked(best: Map<string, Candidate>, surround = false) {
  return [...best.values()].filter((h) => h.seeds > 0 && (!surround || hasSpatialTag(h.tags))).sort(bySeeds)
}
export function combinePublic(feeds: Feed[], surround = false) {
  const best = new Map<string, Candidate>()
  const blocked = new Set<string>()
  for (const feed of feeds) mergeFeed(best, blocked, feed)
  return ranked(best, surround)
}

export const searchTimeout = 4000
function sourcesFor(
  query: string,
  signal: AbortSignal,
  options: Options,
  details: Map<string, Promise<string | undefined>>,
) {
  signal.throwIfAborted()
  const term = query.trim() || 'FLAC'
  const urls = publicUrls(query, options.region)
  const listings = listingUrls(term, options.region)
  Object.assign(urls, listings)
  if (options.proxy) {
    const url = new URL(normalizeProxy(options.proxy, options.region))
    url.searchParams.set('q', term)
    urls['Прокси'] = url.href
  }
  if (options.surround) {
    const hosts = ['Torrents CSV', 'SolidTorrents', ...(options.region === 'global' ? ['APIBay'] : [])]
    for (const [i, tag] of queries.entries()) {
      const name = hosts[i % hosts.length]
      const url = new URL(urls[name])
      url.searchParams.set('q', [query.trim(), tag].filter(Boolean).join(' '))
      urls[name + ' · ' + tag] = url.href
    }
  }
  const sources: Source[] = Object.entries(urls).map(([name, url]) => ({
    name,
    async read() {
      // Some SolidTorrents deployments redirect to the BitSearch HTML frontend.
      const text = name in listings || name === 'BitSearch' || name.startsWith('SolidTorrents')
      const deadline = Date.now() + searchTimeout
      const result = await request<unknown>(url, signal, {}, undefined, false, searchTimeout, text)
      if (typeof result === 'string') {
        if (text && result.trimStart().startsWith('<')) {
          const rows = parseListings(result, name)
          if (name in listings) {
            // Some tables only expose a hash on the detail page. Stay on this host and within
            // the original source deadline. Never request the .torrent or any media here.
            const missing = rows
              .filter((r) => r.seeders > 0 && r.path && !r.hash && !r.magnet && safeTitle(r.title))
              .sort((a, b) => b.seeders - a.seeders)
            await Promise.allSettled(
              missing.slice(0, 3).map(async (r) => {
                const remaining = deadline - Date.now()
                if (remaining <= 0 || !r.path) return
                const path = new URL(url).origin + r.path
                let lookup = details.get(path)
                if (!lookup) {
                  lookup = request<string>(path, signal, {}, undefined, false, remaining, true).then(
                    detailsHash,
                  )
                  details.set(path, lookup)
                }
                r.hash = await lookup
              }),
            )
          }
          return rows
        }
        return unpack(JSON.parse(result))
      }
      return unpack(result)
    },
  }))
  for (const tag of options.surround ? ['', ...queries] : [''])
    sources.push({
      name: 'Knaben' + (tag ? ' · ' + tag : ''),
      async read() {
        return unpack(
          await request(
            'https://api.knaben.org/v1',
            signal,
            {},
            {
              query: tag ? [query.trim(), tag].filter(Boolean).join(' ') : term,
              search_type: '100%',
              search_field: 'title',
              categories: [1000000, 1001000, 1002000],
              order_by: 'seeders',
              order_direction: 'desc',
              from: 0,
              size: 50,
            },
            false,
            searchTimeout,
          ),
        )
      },
    })
  if (options.extra) sources.push(options.extra)
  return sources
}

export function additionalTerms(query: string, artist?: string) {
  if (!artist?.trim() || !query.trim()) return []
  return ['Discography', '5.1', 'Atmos', 'SACD', 'DTS']
    .map((tag) => artist.trim() + ' ' + tag)
    .filter((term) => term.toLowerCase() !== query.trim().toLowerCase())
}
export async function publicSearch(
  query: string,
  signal: AbortSignal,
  publish?: (hits: Candidate[]) => void,
  options: Options = { region: 'ru' },
) {
  signal.throwIfAborted()
  const details = new Map<string, Promise<string | undefined>>()
  const best = new Map<string, Candidate>()
  const blocked = new Set<string>()
  const combined = () => ranked(best, options.surround)
  const success = new Set<string>()
  const failed = new Set<string>()
  const primary = sourcesFor(query, signal, options, details)
  const extra = new Map<string, { source: Source; term: string }[]>()
  for (const term of additionalTerms(query, options.artist)) {
    for (const source of sourcesFor(term, signal, { ...options, surround: false }, details)) {
      const tasks = extra.get(source.name) || []
      tasks.push({ source, term })
      extra.set(source.name, tasks)
    }
  }
  async function run({ name, read, privateResult }: Source, term: string) {
    signal.throwIfAborted()
    try {
      const cache = options.cache
      const key = JSON.stringify([name, term])
      const cached = cache?.get(key)
      const fresh = cached && Date.now() - cached.time < 60000
      const rows = fresh ? cached.rows : await read(term)
      signal.throwIfAborted()
      if (cache && !fresh && rows.length <= 200) {
        if (cache.size >= 240) cache.delete(cache.keys().next().value!)
        cache.set(key, { time: Date.now(), rows })
      }
      success.add(name)
      if (rows.length && mergeFeed(best, blocked, { source: name, rows, privateResult }))
        publish?.(combined())
    } catch {
      signal.throwIfAborted()
      failed.add(name)
    }
  }
  // Start the literal query on every tracker. Two additional lanes per source
  // keep discography searches concurrent without flooding Android's HTTP pool.
  async function lane(tasks: { source: Source; term: string }[]) {
    while (tasks.length && !signal.aborted) {
      const next = tasks.shift()!
      await run(next.source, next.term)
      if (failed.has(next.source.name) && !success.has(next.source.name)) break
    }
  }
  await Promise.allSettled([
    ...primary.map((source) => run(source, query)),
    ...[...extra.values()].flatMap((tasks) => [lane(tasks), lane(tasks)]),
  ])
  signal.throwIfAborted()
  if (!success.size) throw Error('Нет доступных каталогов')
  return { candidates: combined(), unavailable: [...failed].filter((name) => !success.has(name)) }
}
