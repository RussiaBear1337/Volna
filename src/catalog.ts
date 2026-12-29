import { audioTags, bySeeds, mixFlag, type Caution, type Profile } from './surround'
import { releaseName, trackName } from './names'
export type Quality = {
  profile?: Profile
  caution?: Caution
  channels?: number
  tags?: string[]
  codec: string
  bits?: number
  hz?: number
  kbps?: number
  reported?: boolean
  duration?: number
}
export type Track = Quality & {
  ref?: import('./storage').TrackRef
  artist?: string
  albumName?: string
  art?: string
  local?: string
  name: string
  url: string
  bytes: number
  file: string
}
export type Album = {
  playlist?: boolean
  year?: string
  disc?: number
  origin?: ReleaseInfo
  name: string
  artist: string
  cover?: string
  tracks: Track[]
}
export type ReleaseInfo = Quality & {
  id: string
  hash?: string
  year?: string
  title: string
  name: string
  artist: string
  tracker: string
  seeds: number
  peers: number
  size: number
  date: string
  source?: string
  link?: string
  demo?: boolean
}
export type Release = ReleaseInfo & { albums: Album[]; cover?: string }
export function attachOrigin(r: Release) {
  const { albums, cover, ...origin } = r
  for (const a of albums) a.origin = origin
  return r
}
export type TorrentFile = { id: number; path: string; length: number }
export type Torrent = {
  hash: string
  total_peers?: number
  connected_seeders?: number
  stat?: number
  torrent_size?: number
  file_stats?: TorrentFile[]
}
export type Candidate = Omit<Release, 'albums' | 'id'> & { link: string }
export const formats = [
  'FLAC',
  'ALAC',
  'WAV',
  'MP3',
  'DSD',
  'WV',
  'APE',
  'AAC',
  'M4A',
  'OGG',
  'OPUS',
  'AIFF',
  'TrueHD',
  'EAC3',
  'DTS',
  'DTS-HD',
  'MLP',
  'MKA',
  'MKV',
  'MP4',
]
export const lossless = ['FLAC', 'ALAC', 'WAV', 'DSD', 'APE', 'AIFF', 'TrueHD', 'MLP']
export const sorts = ['По сидам', 'По качеству', 'По размеру'] as const
export type Sort = (typeof sorts)[number]
export type Filter = { sort: Sort; codec: string; lossless: boolean }
export const defaults: Filter = { sort: sorts[0], codec: '', lossless: false }

const byExt: Record<string, string> = {
  mka: 'MKA',
  mkv: 'MKV',
  mp4: 'MP4',
  ec3: 'EAC3',
  dts: 'DTS',
  dtshd: 'DTS-HD',
  ac3: 'AC3',
  eac3: 'EAC3',
  mlp: 'MLP',
  thd: 'TrueHD',
  truehd: 'TrueHD',
  flac: 'FLAC',
  alac: 'ALAC',
  m4a: 'M4A',
  wav: 'WAV',
  mp3: 'MP3',
  dff: 'DSD',
  dsf: 'DSD',
  wv: 'WV',
  ape: 'APE',
  aac: 'AAC',
  ogg: 'OGG',
  opus: 'OPUS',
  aiff: 'AIFF',
  aif: 'AIFF',
}
const imageTag =
  /(?:\bimage(?:s)?\b|\bcue\b|\b(?:full|continuous)[ ._-]*(?:album|mix)\b|\biso\b|whole\s*(?:disc|album)|single\s*(?:file|track)|one\s*file|образ(?:ом|ы)?(?:\s|$|[\],+.)])|(?:одн(?:им|ого)|1)\s*(?:аудио)?файл|сплошн|единым|не\s*разбит|целиком)/i
const imageFile =
  /^(?:(?:cd|disc|disk|диск|side|сторона)[ ._-]*[a-zа-я\d]*|album|tracks|full[ ._-]*album|[ab])$/i
const software =
  /(?:\b(?:4k[\s.-]*youtube|media[\s.-]*studio|converter|crack(?:ed)?|re[\s.-]?pack|portable|x64|x86|setup|installer)\b|\.(?:exe|dmg)\b)/i
export function brokenTitle(title: string) {
  const s = title.normalize('NFKC').replaceAll('_', ' ').trim()
  if (!s || s.length > 1024 || /[\u0000-\u001f\ufffd]|[\ud800-\udfff]/u.test(s)) return true
  if (
    /^(?:undefined|null|unknown|untitled|n\/a|no results.*|access denied|без названия|нет результатов)(?:\s*[\[(].*)?$/i.test(
      s,
    )
  )
    return true
  if (/^(?:https?:\/\/|magnet:|[a-f0-9]{32,64}$)|<[^>]*>|\s[-–—]\s*$|\.{3,}\s*$|\[[^\]]*$/i.test(s))
    return true
  const label = s
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(
      /\b(?:flac|mp3|wav|lossless|web|atmos|truehd|sacd|dts|alac|aac|dsd|aiff|m4a|kbps|khz|bit|rip|cd|stereo|surround|dolby)\b/gi,
      '',
    )
  if (!/\p{L}/u.test(label) && !/^\d{1,4}$/.test(s)) return true
  return /(?:^|\s)[–—-]\s*(?:\?+|\.{2,}|unknown|untitled|undefined|null)(?:\s+[\[(].*)?$/i.test(s)
}
export function safeTitle(title: string) {
  const name = title.normalize('NFKC').replaceAll('_', ' ')
  return !imageTag.test(name) && !software.test(name) && !brokenTitle(name)
}

export function quality(label: string): Partial<Quality> {
  const hz = label.match(
    /(?:\b(?:16|24|32)\s*(?:-?\s*(?:bit|бит))?\s*[/_-]\s*|\b)(44[.,]1|48|88[.,]2|96|176[.,]4|192|352[.,]8|384)(?=\s*(?:k|к)|\b)/i,
  )
  const bits = label.match(/\b(16|24|32)\s*(?=-?\s*(?:bit|бит)|[/_-]\s*\d)/i)
  const kbps = label.match(/\b(\d{2,5})\s*(?:kbps|kbit|kb\/s|кбит)/i)
  return {
    ...(bits && { bits: +bits[1] }),
    ...(hz &&
      (bits || /(?:khz|кгц)/i.test(label)) && { hz: Math.round(Number(hz[1].replace(',', '.')) * 1000) }),
    ...(kbps && { kbps: +kbps[1] }),
  }
}
export function describe(raw: string) {
  const title = raw.replaceAll('_', ' ')
  const source = /vinyl|винил/i.test(raw)
    ? 'Vinyl-Rip'
    : /\bcd(?:-?rip)?\b/i.test(raw)
      ? 'CD-Rip'
      : /\bweb\b/i.test(raw)
        ? 'WEB'
        : undefined
  return {
    title: raw,
    tags: audioTags(raw),
    caution: mixFlag(raw),
    ...releaseName(title),
    source,
    codec: /\btrue[ .-]?hd\b/i.test(title)
      ? 'TrueHD'
      : /\bdts[ .-]?hd\b/i.test(title)
        ? 'DTS-HD'
        : /\be[ .-]?ac-?3\b/i.test(title)
          ? 'EAC3'
          : (title
              .match(/\b(flac|alac|mp3|wav|aiff|dsd|aac|ape|wv|dts|mlp|ac3|m4a|mka|mkv|mp4)\b/i)?.[1]
              .toUpperCase() ?? ''),
    ...quality(raw),
  }
}

// Never infer torrent indices from the filtered or sorted position.
export function inspect(hit: Candidate, torrent: Torrent, base: string): Release | null {
  if (!safeTitle(hit.title) || !torrent.hash || !torrent.file_stats?.length) return null
  const groups = new Map<string, Track[]>()
  const ids = new Set<number>()
  for (const f of torrent.file_stats) {
    if (!f || typeof f.path !== 'string') return null
    const path = f.path.replaceAll('\\', '/')
    if (/\.(cue|iso|nrg|img|cue\.txt)$/i.test(path)) return null
    const ext = path.split('.').at(-1)?.toLowerCase() || ''
    if ((ext === 'mkv' || ext === 'mp4') && !hit.tags?.length && !audioTags(hit.title + ' ' + path).length)
      continue
    const codec = byExt[ext]
    if (typeof codec !== 'string') continue
    const folder = path.slice(0, path.lastIndexOf('/') + 1).replace(/\/$/, '')
    const file = path.split('/').at(-1)!
    const stem = file.slice(0, -ext.length - 1)
    if (
      imageTag.test(path.replaceAll('_', ' ')) ||
      imageFile.test(stem) ||
      /(?:^|[\s._-])(?:cd|disc|disk|диск|side|сторона)[ ._-]*[a-zа-я\d]{1,3}$/i.test(stem) ||
      !Number.isInteger(f.id) ||
      f.id <= 0 ||
      !(f.length > 0)
    )
      return null
    if (ids.has(f.id)) return null
    ids.add(f.id)
    const tracks = groups.get(folder) || []
    const info = quality(folder)
    tracks.push({
      file,
      name: trackName(stem, hit.artist),
      caution: hit.caution || mixFlag(path),
      tags: [...new Set([...(hit.tags || []), ...audioTags(hit.title + ' ' + path)])],
      bytes: f.length,
      codec: codec === 'M4A' && hit.codec === 'ALAC' ? 'ALAC' : codec,
      bits: info.bits ?? hit.bits,
      hz: info.hz ?? hit.hz,
      kbps: info.kbps ?? hit.kbps,
      reported: true,
      url:
        base +
        '/stream/' +
        encodeURIComponent(file) +
        '?link=' +
        encodeURIComponent(torrent.hash) +
        '&index=' +
        f.id +
        '&play',
    })
    groups.set(folder, tracks)
  }
  if (!groups.size) return null
  const albums: Album[] = []
  const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })
  for (const [path, tracks] of groups) {
    if (tracks.length < 2) return null
    tracks.sort((a, b) => collator.compare(a.file, b.file))
    const folders = path.split('/')
    const folder = folders.pop() || ''
    const number = folder.match(/^(?:cd|disc|disk|диск)\s*[-. ]?(\d+)$/i)?.[1]
    const sub = releaseName((number ? folders.pop() : folder) || '')
    const grouped = groups.size > 1 || /discography|дискография/i.test(hit.title)
    const artist = grouped && sub.artist ? sub.artist : hit.artist
    if (artist !== hit.artist) for (const track of tracks) track.name = trackName(track.file, artist)
    albums.push({
      name: grouped && sub.name ? sub.name : hit.name,
      artist,
      disc: Number(number) || undefined,
      tracks,
    })
  }
  albums.sort((a, b) => collator.compare(a.name, b.name))
  const { link: _link, ...metadata } = hit
  return {
    ...metadata,
    albums,
    reported: true,
    id: torrent.hash,
    size: torrent.torrent_size || hit.size,
    codec: [...new Set(albums.flatMap((a) => a.tracks.map((t) => t.codec)))].join(' / '),
  }
}

export function average(tracks: Quality[]) {
  if (!tracks.length || !tracks.every((t) => t.duration && t.kbps)) return undefined
  const total = tracks.reduce((n, t) => n + t.duration!, 0)
  return Math.round(tracks.reduce((n, t) => n + t.duration! * t.kbps!, 0) / total)
}
export function select(items: Release[], filter: Filter, query = '') {
  const rank = (r: Release) =>
    filter.sort === 'По сидам'
      ? r.seeds
      : filter.sort === 'По размеру'
        ? r.size
        : r.codec === 'DSD'
          ? 10000000
          : lossless.includes(r.codec)
            ? (r.bits || 16) * (r.hz || 44100)
            : r.kbps || 0
  return items
    .filter(
      (r) =>
        (!filter.lossless || r.codec.split(' / ').every((c) => lossless.includes(c))) &&
        (!filter.codec || r.codec.split(' / ').includes(filter.codec)) &&
        [r.title, r.artist, r.name, r.tracker, r.codec, ...r.albums.map((a) => a.name)]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => (filter.sort === 'По сидам' ? bySeeds(a, b) : rank(b) - rank(a) || bySeeds(a, b)))
}
export const sizeText = (n: number) =>
  n >= 2 ** 30 ? +(n / 2 ** 30).toFixed(2) + ' ГБ' : n ? Math.round(n / 2 ** 20) + ' МБ' : '—'
export const freq = (n?: number) => (n ? n / 1000 + ' kHz' : '')
export const resolution = (q: Quality) => [q.bits && q.bits + '-bit', freq(q.hz)].filter(Boolean).join(' / ')
export const rateText = (q: Quality) =>
  q.kbps ? (q.reported ? '≈ ' : '') + Math.round(q.kbps) + ' кбит/с' : '—'
export function time(n = 0) {
  return Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0')
}
