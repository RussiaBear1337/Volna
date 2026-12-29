import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, restoreConfig, resolveRelease, search } from '../src/api'
import { combinePublic, publicSearch, publicUrls } from '../src/publicSearch'
import { select, defaults, type Release } from '../src/catalog'
import { readFile } from 'node:fs/promises'

const a = 'a'.repeat(40)
const b = 'b'.repeat(40)
const c = 'c'.repeat(40)
const bay = {
  name: 'Volna — North & South [FLAC]',
  size: '820000000',
  info_hash: a.toUpperCase(),
  seeders: '31',
  leechers: '8',
  added: '1712345678',
  category: '104',
}
const csv = {
  name: 'Volna - Demo (MP3)',
  size_bytes: 5800000,
  infohash: b,
  seeders: 12,
  leechers: 2,
  created_unix: 1700000000,
}

test('fresh install uses auto with local TorrServe and no API key; explicit preferences survive', () => {
  assert.equal(initial.demo, false)
  assert.equal(initial.provider, 'auto')
  assert.equal(initial.torr, 'http://127.0.0.1:8090')
  assert.equal(initial.key, '')
  const saved = { ...initial, provider: 'Jackett' as const, indexer: 'http://server', key: 'private' }
  assert.deepEqual(restoreConfig(saved), saved)
  assert.equal(restoreConfig({ ...saved, key: '', torr: '' }).provider, 'auto')
  assert.equal(restoreConfig({ ...saved, key: '', torr: '' }).torr, initial.torr)
  assert.ok(restoreConfig({ ...initial, demo: true }).demo)
})

test('home searches both music formats and preserves Unicode, plus and ampersands in queries', () => {
  const text = 'Волна + & #1'
  for (const [source, url] of Object.entries(publicUrls(text, 'global'))) {
    const u = new URL(url)
    assert.equal(u.protocol, 'https:')
    assert.equal(u.searchParams.get('q'), text)
    assert.equal(u.searchParams.has('apikey'), false)
    if (source === 'APIBay') assert.equal(u.searchParams.get('cat'), '101,104')
  }
  assert.ok(Object.values(publicUrls('')).every((url) => new URL(url).searchParams.get('q')))
})

test('normalizes both responses, uses seed counts as numbers and keeps the best copy per hash', () => {
  const hits = combinePublic([
    { source: 'Torrents CSV', rows: [csv, { ...csv, infohash: a, seeders: 5 }] },
    { source: 'APIBay', rows: [bay] },
  ])
  assert.equal(hits.length, 2)
  assert.deepEqual(
    hits.map((h) => h.seeds),
    [31, 12],
  )
  assert.equal(hits[0].size, 820000000)
  assert.equal(hits[0].peers, 8)
  assert.equal(hits[1].size, csv.size_bytes)
  assert.notEqual(hits[1].date, '—')
  assert.equal(hits[0].tracker, 'APIBay')
  const magnet = new URL(hits[0].link)
  assert.equal(magnet.searchParams.get('xt'), 'urn:btih:' + a)
  assert.equal(magnet.searchParams.get('dn'), bay.name)
  assert.equal([...magnet.searchParams.keys()].length, 2)
})

test('rejects invalid hashes, video, cue aliases, placeholders and unrelated categories', () => {
  const hits = combinePublic([
    {
      source: 'APIBay',
      rows: [
        bay,
        { ...bay, category: '201', info_hash: b },
        { ...bay, info_hash: '0'.repeat(40) },
        { ...bay, info_hash: a + '&tr=other' },
      ],
    },
    {
      source: 'Torrents CSV',
      rows: [
        { ...csv, infohash: a, name: 'North (image + CUE)' },
        { ...csv, name: 'Film 1080p FLAC.mkv' },
        { ...csv, name: 'Linux desktop' },
        { ...csv, infohash: c, name: 'Album.FLAC.cue' },
      ],
    },
  ])
  assert.deepEqual(hits, [])
})

test('public search never sends Jackett credentials and tolerates a failed provider', async (ctx) => {
  const calls: string[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    calls.push(url)
    assert.equal(new Headers(opts.headers).has('X-Api-Key'), false)
    if (url.includes('apibay.org')) return new Response('offline', { status: 503 })
    return Response.json({ torrents: [csv], next: 123 })
  })
  const hits = await publicSearch('Море', new AbortController().signal, undefined, { region: 'global' })
  assert.ok(calls.length >= 15)
  assert.equal(hits.candidates[0].title, csv.name)
  assert.deepEqual(hits.unavailable, ['APIBay'])
})

test('clicking a result verifies the tree and suppresses cue and image torrents', async (ctx) => {
  const result: Release[] = []
  const calls: string[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    assert.ok(!JSON.stringify([url, opts]).includes('private'))
    if (url.includes('solidtorrents.to')) return Response.json([bay, { ...bay, info_hash: c, seeders: '41' }])
    if (url.includes('torrents-csv.com')) return Response.json({ torrents: [csv] })
    if (url.startsWith('https://')) return Response.json([])
    if (url === initial.torr + '/echo') return new Response('MatriX')
    assert.equal(url, initial.torr + '/torrents')
    const body = JSON.parse(opts.body as string)
    assert.equal(body.action, 'add')
    assert.equal(body.save_to_db, false)
    const hash = new URL(body.link).searchParams.get('xt')!.split(':').at(-1)!
    calls.push(hash)
    const paths =
      hash === a ? ['01.flac', '02.flac'] : hash === b ? ['01.mp3', '02.mp3', 'full.CUE'] : ['entire.flac']
    return Response.json({ hash, file_stats: paths.map((path, i) => ({ path, id: i + 4, length: 1024 })) })
  })
  const signal = new AbortController().signal
  const { items } = await search({ ...initial, key: 'private', indexer: 'http://private' }, 'Demo', signal)
  assert.deepEqual(calls, [])
  assert.deepEqual(
    items.map((item) => item.id),
    [c, a, b],
  )
  for (const item of items) {
    const checked = await resolveRelease(item, initial.torr, signal)
    if (checked) result.push(checked)
  }
  assert.deepEqual(calls, [c, a, b])
  assert.deepEqual(
    select(result, defaults).map((r) => r.id),
    [a],
  )
  assert.match(result[0].albums[0].tracks[0].url, /index=4&play$/)
})
test('unreachable TorrServe does not block the search list', async (ctx) => {
  const results: Release[] = []
  let requests = 0
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('solidtorrents.to'))
      return Response.json(
        Array.from({ length: 10 }, (_, i) => ({ ...bay, info_hash: i.toString() + a.slice(1) })),
      )
    if (url.startsWith('https://')) return Response.json([])
    requests++
    throw new TypeError('Network unavailable')
  })
  const signal = new AbortController().signal
  const { items } = await search(initial, 'demo', signal)
  assert.equal(items.length, 10)
  assert.equal(requests, 0)
  await assert.rejects(resolveRelease(items[0], initial.torr, signal), /TorrServe/)
  assert.equal(requests, 1)
})

test('cancellation and complete outage do not publish stale results', async (ctx) => {
  const controller = new AbortController()
  ctx.mock.method(globalThis, 'fetch', async () => Response.json({ error: 'offline' }))
  await assert.rejects(publicSearch('test', controller.signal), /Нет доступных каталогов/)
  const pending = publicSearch('test', controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
})

test('both Android launcher icons use only the three base vector drawables', async () => {
  const res = 'android/app/src/main/res/'
  const layers = ['background', 'foreground', 'monochrome']
  for (const name of ['ic_launcher', 'ic_launcher_round']) {
    const xml = await readFile(res + 'mipmap-anydpi-v26/' + name + '.xml', 'utf8')
    assert.match(xml, /<adaptive-icon\s/)
    assert.deepEqual(
      [...xml.matchAll(/<(\w+)\s+android:drawable="([^"]+)"/g)].map(([, tag, ref]) => [tag, ref]),
      layers.map((name) => [name, '@drawable/ic_launcher_' + name]),
    )
  }
  for (const layer of layers) {
    const xml = await readFile(res + 'drawable/ic_launcher_' + layer + '.xml', 'utf8')
    assert.match(xml, /<vector\s/)
    assert.match(xml, /android:pathData="[^"]+"/)
    assert.doesNotMatch(xml, /@mipmap|<bitmap/)
  }
})

test('one rejected magnet does not stop the remaining file checks', async (ctx) => {
  const results: Release[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    if (url.includes('solidtorrents.to'))
      return Response.json(
        Array.from({ length: 5 }, (_, i) => ({ ...bay, info_hash: i.toString() + a.slice(1) })),
      )
    if (url.startsWith('https://')) return Response.json([])
    if (url === initial.torr + '/echo') return new Response('MatriX')
    const hash = new URL(JSON.parse(opts.body as string).link).searchParams.get('xt')!.split(':').at(-1)!
    if (!hash.startsWith('4')) return new Response(null, { status: 400 })
    return Response.json({
      hash,
      file_stats: [
        { id: 1, path: '01.flac', length: 10 },
        { id: 2, path: '02.flac', length: 20 },
      ],
    })
  })
  const signal = new AbortController().signal
  const { items } = await search(initial, 'demo', signal)
  await assert.rejects(resolveRelease(items[0], initial.torr, signal), /400/)
  assert.ok(await resolveRelease(items[4], initial.torr, signal))
})
