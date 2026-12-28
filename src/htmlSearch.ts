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
  const match = raw.match(/([\d.,]+)\s*([KMGT])i?B\b/i)
  if (!match) return Number(raw) || 0
  return Math.round(Number(match[1].replace(',', '.')) * 1024 ** ('KMGT'.indexOf(match[2].toUpperCase()) + 1))
}

// htmlparser2 constructs an inert tree. No remote images, scripts or detail pages are loaded.
export function parseListings(html: string) {
  if (typeof html !== 'string' || html.length > 3000000) throw Error('Некорректная страница')
  const rows = findAll(
    (e) => e.name === 'tr' || has(e, 'torrent-result-card') || has(e, 'search-result'),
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
      (e) => /\/torrent\/|-torrent-\d+\.html/.test(e.attribs.href) && content(e) !== '',
    )
    const path = details?.attribs.href
    if (!magnet && !hash && (!path || !/^\/[^/?#]+-torrent-\d+\.html$/i.test(path))) continue
    const title = content(field('title')) || content(details)
    const stats = field('stats')
    const cells = findAll((e) => e.name === 'td', row.children)
    const entries = stats ? stats.children.filter((e): e is Element => e.type === 'tag').map(content) : []
    const seeds = content(field('tdseed', 'seeders', 'seeds')) || icon('fa-arrow-up') || entries[2] || ''
    const peers =
      content(field('tdleech', 'leechers', 'leeches')) || icon('fa-arrow-down') || entries[3] || ''
    const size = content(cells[2]) || icon('fa-download') || entries[1] || content(row)
    results.push({
      title,
      magnet,
      hash,
      path,
      seeders: count(seeds),
      leechers: count(peers),
      size: bytes(size),
      category: cells.length ? 'music' : undefined,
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
