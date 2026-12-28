import { bySeeds, swarm, queries, audioTags } from './surround'
import { describe, safeTitle, type Candidate } from './catalog'
import { request } from './http'
import { bytes, parseListings, detailsHash } from './htmlSearch'

export type Region = 'ru' | 'global'
type Row = Record<string, unknown>
type Feed = { source: string; rows: Row[]; privateResult?: (row: Row) => Candidate | null }
type Source = { name: string; read: () => Promise<Row[]>; privateResult?: Feed['privateResult'] }
type Options = { region: Region; proxy?: string; extra?: Source; surround?: boolean }
const audio =
  /(?:^|[^a-z0-9])(?:flac|mp3|alac|atmos|5[.,]1|7[.,]1|truehd|dts|sacd|mlp|surround|wav|wavpack|aiff|m4a|ape|ds[fd]|dsd\d*|ogg|opus|music|lossless|discography|cd[ .-]?rip|vinyl[ .-]?rip|\d{2,3}\s*k(?:bps|bit\/s)|дискография|потреково)(?![a-z0-9])/i
const unrelated =
  /(?:^|[^a-z0-9])(?:\d{3,4}p|[xh][ .]?26[45]|hevc|mkv|mp4|avi|audiobooks?|аудиокниг[аи]?|apk|exe|web[ .-]?dlrip)(?![a-z0-9])/i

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
    'APIBay · Zone': 'https://thepiratebay.zone/apibay' + bay,
    'APIBay · Party': 'https://piratebay.party/apibay' + bay,
    SolidTorrents: 'https://solidtorrents.to/api/v1/search?' + q + '&sort=seeders&category=Audio',
    BitSearch: 'https://bitsearch.eu/search?' + q + '&sortBy=seeders&page=1',
  }
  if (region === 'global') urls.APIBay = 'https://apibay.org' + bay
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

function toCandidate(row: Row, source: string, title: string, hash?: string): Candidate | undefined {
  if (!hash || unrelated.test(title)) return
  const category = String(row.category ?? row.categoryId ?? '')
  const bay = source.startsWith('APIBay')
  if (bay && category && !['101', '104'].includes(category)) return
  const music = /(?:audio|music|lossless|^10[14]$|\b100[012]000\b)/i.test(category)
  if (!bay && !source.startsWith('Knaben') && source !== 'Прокси' && !music && !audio.test(title)) return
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

export function combinePublic(feeds: Feed[]) {
  const best = new Map<string, Candidate>()
  const blocked = new Set<string>()
  for (const { source, rows, privateResult } of feeds)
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
      if (!safeTitle(title)) {
        if (hash) {
          blocked.add(hash)
          best.delete(hash)
        }
        continue
      }
      if (hash && blocked.has(hash)) continue
      const hit = privateResult ? privateResult(row) : toCandidate(row, source, title, hash)
      if (!hit) continue
      const key = hash || hit.link
      const previous = best.get(key)
      if (!previous || previous.seeds < hit.seeds)
        best.set(key, { ...hit, hash, size: hit.size || previous?.size || 0 })
      else if (!previous.size && hit.size) previous.size = hit.size
    }
  return [...best.values()].sort(bySeeds)
}

export const searchTimeout = 4000
export async function publicSearch(
  query: string,
  signal: AbortSignal,
  publish?: (hits: Candidate[]) => void,
  options: Options = { region: 'ru' },
) {
  signal.throwIfAborted()
  const term = query.trim() || 'FLAC'
  const urls = publicUrls(query, options.region)
  urls.LimeTorrents = 'https://www.limetorrents.fun/search/music/' + encodeURIComponent(term) + '/seeders/1/'
  if (options.proxy) {
    const url = new URL(normalizeProxy(options.proxy, options.region))
    url.searchParams.set('q', term)
    urls['Прокси'] = url.href
  }
  if (options.surround) {
    const hosts = [
      'Torrents CSV',
      'APIBay · Zone',
      'APIBay · Party',
      'SolidTorrents',
      'Torrents CSV',
      'SolidTorrents',
    ]
    for (const [i, tag] of queries.entries()) {
      const name = hosts[i]
      const url = new URL(urls[name])
      url.searchParams.set('q', [query.trim(), tag].filter(Boolean).join(' '))
      urls[name + ' · ' + tag] = url.href
    }
  }
  const sources: Source[] = Object.entries(urls).map(([name, url]) => ({
    name,
    async read() {
      // Some SolidTorrents deployments redirect to the BitSearch HTML frontend.
      const text = ['BitSearch', 'LimeTorrents'].includes(name) || name.startsWith('SolidTorrents')
      const deadline = Date.now() + searchTimeout
      const result = await request<unknown>(url, signal, {}, undefined, false, searchTimeout, text)
      if (typeof result === 'string') {
        if (text && result.trimStart().startsWith('<')) {
          const rows = parseListings(result)
          if (name === 'LimeTorrents') {
            // Some tables only expose a hash on the detail page. Stay on this host and within
            // the original source deadline. Never request the .torrent or any media here.
            const missing = rows
              .filter((r) => r.path && !r.hash && !r.magnet && safeTitle(r.title))
              .sort((a, b) => b.seeders - a.seeders)
            await Promise.allSettled(
              missing.slice(0, 3).map(async (r) => {
                const remaining = deadline - Date.now()
                if (remaining <= 0 || !r.path) return
                const page = await request<string>(
                  new URL(url).origin + r.path,
                  signal,
                  {},
                  undefined,
                  false,
                  remaining,
                  true,
                )
                r.hash = detailsHash(page)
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
  for (const tag of options.surround ? ['', '5.1', 'Atmos'] : [''])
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
  const feeds: Feed[] = []
  const combined = () =>
    combinePublic(feeds).filter((h) => !options.surround || audioTags(h.title).length > 0)
  const results = await Promise.allSettled(
    sources.map(async ({ name, read, privateResult }) => {
      const rows = await read()
      signal.throwIfAborted()
      feeds.push({ source: name, rows, privateResult })
      if (rows.length) publish?.(combined())
    }),
  )
  signal.throwIfAborted()
  const unavailable = sources.filter((_, i) => results[i].status === 'rejected').map((s) => s.name)
  if (!feeds.length) throw Error('Нет доступных каталогов')
  return { candidates: combined(), unavailable }
}
