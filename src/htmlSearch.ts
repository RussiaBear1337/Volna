import { swarm } from './surround'
import { parseDocument } from 'htmlparser2'
import { findAll, findOne, textContent } from 'domutils'

type Element = ReturnType<typeof findAll>[number]
const has = (el: Element, cls: string) => el.attribs.class?.split(/\s+/).includes(cls) ?? false
const content = (e?: Element | null) => (e ? textContent(e).trim().replace(/\s+/g, ' ') : '')
function count(raw: string) {
  return swarm(
    raw
      .trim()
      .match(/-?\d[\d,]*/)?.[0]
      ?.replaceAll(',', ''),
  )
}
export function bytes(raw: string) {
  const match = raw
    .replace(/([КМГТ])и?Б/gi, (_, prefix: string) => 'KMGT'['КМГТ'.indexOf(prefix.toUpperCase())] + 'B')
    .match(/([\d.,]+)\s*([KMGT])i?B\b/i)
  if (!match) return Number(raw) || 0
  return Math.round(Number(match[1].replace(',', '.')) * 1024 ** ('KMGT'.indexOf(match[2].toUpperCase()) + 1))
}

// Only detail pages on the original host are eligible for a follow-up request.
function detailsPath(raw?: string) {
  if (!raw || raw.length > 1000 || /[\\#\s]|(?:^|\/)\.\.?(?:\/|$)/.test(raw)) return
  const path = raw.startsWith('/') ? raw : '/' + raw
  if (
    /^\/(?:[^/?#]+-torrent-\d+\.html|torrent\/\d+(?:\/[^?#]*)?|(?:torrent-)?details\.php\?id=\d+|torrent-\d+-[^/?#]+\.html)$/i.test(
      path,
    )
  )
    return path
}
export function parseListings(html: string, source = '') {
  if (typeof html !== 'string' || html.length > 3000000) throw Error('Некорректная страница')
  const rows = findAll(
    (e) =>
      e.name === 'tr' || has(e, 'tgxtablerow') || has(e, 'torrent-result-card') || has(e, 'search-result'),
    parseDocument(html).children,
  )
  if (!rows.length && !/no (?:results|torrents)|nothing found/i.test(html))
    throw Error('Не найдена таблица раздач')
  const results = []
  for (const row of rows.slice(0, 100)) {
    const links = findAll((e) => e.name === 'a' && !!e.attribs.href, row.children)
    const field = (...classes: string[]) => findOne((e) => classes.some((c) => has(e, c)), row.children)
    const icon = (cls: string) => content(field(cls)?.parent as Element)
    const magnet = links.find((e) => e.attribs.href.startsWith('magnet:?'))?.attribs.href
    const hash = links
      .map((e) => e.attribs.href.match(/\/([a-f\d]{40})(?:\.torrent|[/?#]|$)/i)?.[1])
      .find(Boolean)
    const details = links.find(
      (e) =>
        /\/torrent\/|(?:^|\/)torrent-|(?:^|\/)details\.php\?|(?:^|\/)viewtopic\.php\?|-torrent-\d+\.html/.test(
          e.attribs.href,
        ) && content(e) !== '',
    )
    const path = detailsPath(details?.attribs.href)
    if (!magnet && !hash && !path) continue
    const title =
      content(field('title', 'detLink')) ||
      content(details) ||
      (magnet && new URLSearchParams(magnet.slice(8)).get('dn')) ||
      ''
    if (!title) continue
    const stats = field('stats')
    const cells = findAll((e) => e.name === 'td', row.children)
    const entries = stats ? stats.children.filter((e): e is Element => e.type === 'tag').map(content) : []
    const paint = (color: string) =>
      content(findOne((e) => e.attribs.color?.toLowerCase() === color, row.children))
    const seeds =
      content(field('tdseed', 'seeders', 'seeds', 'seed', 't_seed', 'green', 'sl', 'tul')) ||
      icon('fa-arrow-up') ||
      paint('green') ||
      entries[2] ||
      ''
    const peers =
      content(
        field(
          'tdleech',
          'leechers',
          'leeches',
          'leecher',
          'leecherCount',
          'leech',
          't_leech',
          'red',
          'dl',
          'tdl',
        ),
      ) ||
      icon('fa-arrow-down') ||
      paint('red') ||
      entries[3] ||
      ''
    const size =
      content(field('size', 'ts', 't_size')) ||
      cells.map(content).find((c) => /^[\d.,]+\s*(?:[KMGT]i?B|[КМГТ]и?Б)/i.test(c)) ||
      icon('fa-download') ||
      entries[1] ||
      content(row)
    results.push({
      title,
      magnet,
      hash,
      path,
      seeders: count(seeds),
      leechers: count(peers),
      size: bytes(size),
      category:
        /^(?:1337x · Music|Torlock|LimeTorrents|RuTor|The Pirate Bay)/.test(source) ||
        cells.some((c) => /^music$/i.test(content(c)))
          ? 'music'
          : undefined,
      date: icon('fa-calendar') || undefined,
    })
  }
  return results
}

export function detailsHash(html: string) {
  if (typeof html !== 'string' || html.length > 2000000) return
  const links = findAll((e) => e.name === 'a' && !!e.attribs.href, parseDocument(html).children)
  for (const a of links) {
    const href = a.attribs.href
    const hash = href.match(/(?:btih:|\/)([a-f\d]{40})(?:\.torrent|&|$)/i)?.[1]
    if (hash && (/^(?:https?:)?\/\/itorrents\./i.test(href) || href.startsWith('magnet:?'))) return hash
  }
}
