import { describe, safeTitle, type Candidate } from './catalog'
import { request } from './http'

type Source = 'APIBay' | 'Torrents CSV'
type Row = Record<string, unknown>
const audio =
  /(?:^|[^a-z0-9])(?:flac|mp3|alac|wav|wavpack|aiff|m4a|ape|ds[fd]|dsd\d*|ogg|opus|music|lossless|discography|cd[ .-]?rip|vinyl[ .-]?rip|\d{2,3}\s*k(?:bps|bit\/s)|дискография|потреково)(?![a-z0-9])/i
const unrelated =
  /(?:^|[^a-z0-9])(?:\d{3,4}p|[xh][ .]?26[45]|hevc|mkv|mp4|avi|audiobooks?|аудиокниг[аи]?|apk|exe|web[ .-]?dlrip)(?![a-z0-9])/i
function count(value: unknown) {
  const n = Number(value)
  return Number.isSafeInteger(n) && n > 0 ? n : 0
}

export function publicUrls(query: string) {
  const term = query.trim()
  const bay = new URLSearchParams({ q: term || 'FLAC', cat: '101,104' })
  const csv = new URLSearchParams({ q: term || 'MP3', size: '50' })
  return {
    APIBay: 'https://apibay.org/q.php?' + bay,
    'Torrents CSV': 'https://torrents-csv.com/service/search?' + csv,
  }
}

function unpack(data: unknown) {
  const rows = Array.isArray(data) ? data : (data as { torrents?: unknown } | null)?.torrents
  if (!Array.isArray(rows)) throw Error('Неизвестный ответ каталога')
  return rows.filter((item): item is Row => !!item && typeof item === 'object')
}

function infoHash(row: Row) {
  const hash = String(row.info_hash ?? row.infohash ?? row.infoHash ?? '')
    .trim()
    .toLowerCase()
  return /^[a-f0-9]{40}$/.test(hash) && !/^0+$/.test(hash) ? hash : undefined
}

export function combinePublic(feeds: { source: Source; rows: Row[] }[]) {
  const best = new Map<string, Candidate>()
  const blocked = new Set<string>()
  for (const { source, rows } of feeds)
    for (const row of rows) {
      const hash = infoHash(row)
      if (!hash || blocked.has(hash)) continue
      const title = typeof row.name === 'string' ? row.name.trim() : ''
      if (
        !title ||
        title.length > 1024 ||
        /[\ud800-\udfff]/u.test(title) ||
        /no results returned|no results found/i.test(title)
      )
        continue
      if (!safeTitle(title)) {
        blocked.add(hash)
        best.delete(hash)
        continue
      }
      const category = String(row.category ?? '')
      if (source === 'APIBay' && category && !['101', '104'].includes(category)) continue
      if (unrelated.test(title) || (source === 'Torrents CSV' && !audio.test(title))) continue
      const seeds = count(row.seeders)
      if ((best.get(hash)?.seeds ?? -1) >= seeds) continue
      const seconds = count(row.added ?? row.created_unix ?? row.created)
      const date = new Date(seconds < 1e12 ? seconds * 1000 : seconds)
      const description = describe(title)
      best.set(hash, {
        ...description,
        codec: description.codec || (category === '104' ? 'FLAC' : ''),
        seeds,
        peers: count(row.leechers),
        size: count(row.size_bytes ?? row.size),
        date: seconds && Number.isFinite(+date) ? date.toLocaleDateString('ru-RU') : '—',
        tracker: source,
        link: 'magnet:?xt=urn:btih:' + hash + '&dn=' + encodeURIComponent(title),
      })
    }
  return [...best.values()].sort((a, b) => b.seeds - a.seeds)
}

export async function publicSearch(
  query: string,
  signal: AbortSignal,
  publish?: (hits: Candidate[]) => void,
) {
  const urls = publicUrls(query)
  const providers = Object.keys(urls) as Source[]
  // No indexer URL, API key or user-supplied headers are passed to public services.
  const feeds: { source: Source; rows: Row[] }[] = []
  const results = await Promise.allSettled(
    providers.map(async (source) => {
      const feed = { source, rows: unpack(await request(urls[source], signal, {}, undefined, false, 8000)) }
      signal.throwIfAborted()
      feeds.push(feed)
      if (feeds.length < providers.length) publish?.(combinePublic(feeds))
      return feed
    }),
  )
  signal.throwIfAborted()
  const unavailable = providers.filter((_, i) => results[i].status === 'rejected')
  if (unavailable.length === providers.length) throw Error('Нет доступных каталогов')
  const candidates = combinePublic(
    results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : [])),
  )
  return { candidates, unavailable }
}
