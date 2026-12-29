import { mbRequest, type Metadata } from './art'
import { comparable, releaseName, cleanTerm } from './names'
import { request } from './http'
import type { Album, Release } from './catalog'

export type Edition = Omit<Metadata, 'cover'> & {
  images: string[]
  formats: string[]
}
type AppleAlbum = {
  collectionId: number
  collectionName: string
  artistName: string
  releaseDate?: string
  artworkUrl100?: string
  artistId?: number
}
type BrainzRecord = {
  id: string
  title: string
  date?: string
  'first-release-date'?: string
  'artist-credit'?: { name?: string; artist?: { name?: string }; joinphrase?: string }[]
  media?: { format?: string; title?: string }[]
  tags?: { name?: string }[]
  disambiguation?: string
  'release-group'?: { 'first-release-date'?: string }
}
const year = (s?: string) => s?.match(/^(?:19|20)\d{2}/)?.[0]
const identity = (e: Edition) => comparable(e.artist) + ':' + comparable(e.name)
const apple = 'https://itunes.apple.com/'
const archive = 'https://coverartarchive.org/'
const spatial = ['SACD', 'Hybrid SACD', 'DVD-Audio', 'Blu-ray', 'Blu-ray Audio', 'DualDisc']
const tags = ['5.1', 'surround', 'atmos', 'dolby atmos', 'multichannel', 'quadraphonic']
const quote = (s: string) => '"' + s.replace(/["\\]/g, ' ') + '"'

export function catalogQuery(term: string, kind: 'release' | 'release-group') {
  const { artist, name } = releaseName(term)
  const titleField = kind === 'release' ? 'release' : 'releasegroup'
  const who = artist
    ? '(artist:' + quote(artist) + ' AND ' + titleField + ':' + quote(name) + ')'
    : '(artist:' +
      quote(name) +
      ' OR ' +
      titleField +
      ':' +
      quote(name) +
      ' OR ' +
      name.split(/\s+/).slice(0, 12).map(quote).join(' AND ') +
      ')'
  const filter =
    kind === 'release-group'
      ? 'primarytype:Album'
      : '(' +
        [
          ...spatial.map((s) => 'format:' + quote(s)),
          ...tags.map((s) => 'tag:' + quote(s)),
          ...['5.1', 'surround', 'atmos'].map((s) => 'comment:' + quote(s)),
        ].join(' OR ') +
        ')'
  return kind + '/?fmt=json&limit=100&query=' + encodeURIComponent(who + ' AND ' + filter)
}

function editionFormats(row: BrainzRecord) {
  const fields = [
    row.disambiguation,
    ...(row.media || []).flatMap((m) => [m.format, m.title]),
    ...(row.tags || []).map((t) => t.name),
  ].join(' ')
  return [
    /\batmos\b/i.test(fields) && 'Atmos',
    /\b5[.,]1\b/.test(fields) && '5.1',
    /\b(?:surround|multichannel)\b/i.test(fields) && 'Surround',
    /\bquad(?:raphonic)?\b/i.test(fields) && 'Quad',
    /\bsacd\b/i.test(fields) && 'SACD',
    /\bdvd[- ]?audio\b/i.test(fields) && 'DVD-Audio',
    /\bblu[- ]?ray\b/i.test(fields) && 'Blu-ray',
    /\bdualdisc\b/i.test(fields) && 'DualDisc',
  ].filter((f): f is string => !!f)
}
function brainzAlbum(row: BrainzRecord, group: boolean): Edition[] {
  const artist = row['artist-credit']
    ?.map((c) => (c.name || c.artist?.name || '') + (c.joinphrase || ''))
    .join('')
    .trim()
  if (!artist || !row.title || !/^[\da-f-]{36}$/i.test(row.id)) return []
  return [
    {
      artist,
      name: row.title,
      year: year(row['first-release-date'] || row['release-group']?.['first-release-date'] || row.date),
      ...(!group && { mbid: row.id }),
      images: [archive + (group ? 'release-group/' : 'release/') + row.id + '/front-1200'],
      formats: editionFormats(row),
    },
  ]
}
function appleAlbum(r: AppleAlbum): Edition[] {
  if (!r.artistName || !r.collectionName || !Number.isSafeInteger(r.collectionId)) return []
  return [
    {
      artist: r.artistName,
      name: r.collectionName,
      year: year(r.releaseDate),
      itunes: r.collectionId,
      images: r.artworkUrl100 ? [r.artworkUrl100.replace('100x100bb', '600x600bb')] : [],
      formats: [],
    },
  ]
}

export function mergeEditions(rows: Edition[], query: string, surround: boolean) {
  const albums = new Map<string, Edition>()
  const key = comparable(query)
  const hasArtist = rows.some((r) => comparable(r.artist) === key)
  for (const row of rows) {
    const artist = comparable(row.artist),
      title = comparable(row.name)
    if (!artist || !title) continue
    if (hasArtist ? artist !== key : !(artist + title).includes(key) && !(title + artist).includes(key))
      continue
    const id = identity(row)
    const prev = albums.get(id)
    if (!prev) albums.set(id, row)
    else {
      const first = row.itunes && !prev.itunes ? row : prev
      const second = first === row ? prev : row
      albums.set(id, {
        ...first,
        mbid: first.mbid || second.mbid,
        year: [first.year, second.year].filter(Boolean).sort()[0],
        images: [...new Set([...first.images, ...second.images])].slice(0, 3),
        formats: [...new Set([...first.formats, ...second.formats])],
      })
    }
  }
  const score = (a: Edition) =>
    Number(comparable(a.name) === key || comparable(a.artist + a.name) === key) * 10 +
    (surround && a.formats.length
      ? a.formats.some((s) => ['Atmos', '5.1', 'Surround', 'Quad'].includes(s))
        ? 4
        : 2
      : 0)
  return [...albums.values()].sort(
    (a, b) =>
      score(b) - score(a) || (b.year || '').localeCompare(a.year || '') || a.name.localeCompare(b.name),
  )
}

// The discography is independent of tracker availability. Only the search metadata is cached here.
const recent = new Map<string, { time: number; rows: Edition[] }>()
export async function discography(
  raw: string,
  surround: boolean,
  signal: AbortSignal,
  publish: (albums: Edition[]) => void,
  refresh = false,
) {
  const { artist, name } = releaseName(raw)
  const query = [artist, name === 'Дискография' ? '' : name].filter(Boolean).join(' ')
  const key = Number(surround) + ':' + comparable(query)
  if (!comparable(query)) return []
  const cached = recent.get(key)
  if (cached && !refresh && Date.now() - cached.time < 600000) {
    signal.throwIfAborted()
    publish(cached.rows)
    return cached.rows
  }
  const rows: Edition[] = []
  const add = (next: Edition[]) => {
    signal.throwIfAborted()
    if (!next.length) return
    rows.push(...next)
    publish(mergeEditions(rows, query, surround))
  }
  async function itunes() {
    const search = await request<{ results: AppleAlbum[] }>(
      apple + 'search?media=music&entity=album&limit=200&term=' + encodeURIComponent(query),
      signal,
      {},
      undefined,
      false,
      4000,
    )
    add(search.results.flatMap(appleAlbum))
    const id = search.results.find(
      (r) => r.artistName && comparable(r.artistName) === comparable(query),
    )?.artistId
    if (id && Number.isSafeInteger(id)) {
      const albums = await request<{ results: AppleAlbum[] }>(
        apple + 'lookup?id=' + id + '&entity=album&limit=200',
        signal,
        {},
        undefined,
        false,
        4000,
      )
      add(albums.results.filter((r) => r.artistId === id).flatMap(appleAlbum))
    }
  }
  async function brainz(group: boolean) {
    const data = await mbRequest<{ releases?: BrainzRecord[]; 'release-groups'?: BrainzRecord[] }>(
      catalogQuery(raw, group ? 'release-group' : 'release'),
      signal,
    )
    add(((group ? data['release-groups'] : data.releases) || []).flatMap((row) => brainzAlbum(row, group)))
  }
  const requests = await Promise.allSettled([itunes(), ...(surround ? [brainz(false)] : []), brainz(true)])
  signal.throwIfAborted()
  const albums = mergeEditions(rows, query, surround)
  if (albums.length) {
    if (recent.size >= 10) recent.delete(recent.keys().next().value!)
    recent.set(key, { time: Date.now(), rows: albums })
  } else if (requests.every((r) => r.status === 'rejected')) throw Error('Каталог альбомов недоступен')
  return albums
}

export function artistFor(raw: string, rows: Edition[]) {
  const { artist, name } = releaseName(raw)
  if (artist) return artist
  const exact = rows.find(
    (r) => comparable(r.artist + r.name) === comparable(name) || comparable(r.artist) === comparable(name),
  )
  return exact?.artist || cleanTerm(name)
}

export function isBox(title: string) {
  return /(?:discograph(?:y|ies)|дискограф|дискографи[яи]|box[ ._-]*set|anthology|collection|собрани[ея]|сборник|\d+[ ._-]*(?:albums|альбом)|(?:19|20)\d{2}\s*[-–—]\s*(?:19|20)\d{2})/i.test(
    title,
  )
}
export function folderIndex(albums: Album[], target: Edition) {
  return albums.findIndex(
    (a) =>
      comparable(cleanTerm(a.name)) === comparable(target.name) &&
      (!a.artist || comparable(a.artist) === comparable(target.artist)),
  )
}
export function candidateFor(r: Release, target: Edition) {
  if (folderIndex(r.albums, target) >= 0) return true
  const title = comparable(r.title)
  const who = comparable(target.artist)
  const name = comparable(target.name)
  if (r.artist ? comparable(r.artist) !== who : !title.startsWith(who)) return false
  return (
    isBox(r.title) ||
    comparable(r.name) === name ||
    title.includes(who + name) ||
    (!!r.tags?.length &&
      (comparable(r.name) === who ||
        /^(?:[57][.,]1|sacd|atmos|dts)(?:\b|$)/i.test(r.title.split(/\s+[-–—]\s+/)[1] || '')))
  )
}
