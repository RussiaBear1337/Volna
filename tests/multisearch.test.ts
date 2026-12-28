import test from 'node:test'
import assert from 'node:assert/strict'
import { initial, restoreConfig, search } from '../src/api'
import { canonicalHash, normalizeProxy, searchTimeout, publicUrls } from '../src/publicSearch'
import { request } from '../src/http'
import { parseListings } from '../src/htmlSearch'
import { codecList, codecTag } from '../src/quality'

const alpha = 'a'.repeat(40)
const beta = 'b'.repeat(40)
const gamma = 'c'.repeat(40)
const delta = 'd'.repeat(40)
const encoded = 'f'.repeat(40)
const row = { name: 'Artist - Title [FLAC]', info_hash: alpha, seeders: 1, category: '104' }
test('short labels in every view, including old collection entries', () => {
  assert.equal(codecTag('Free Kossless Audio Codec'), 'FLAC')
  assert.equal(codecList('FLAC (Free Lossless Audio Codec) / MPEG Audio Layer III'), 'FLAC / MP3')
  assert.equal(codecTag('unknown encoding', 'FLAC (Free Lossless Audio Codec)'), 'FLAC')
  assert.equal(codecTag('Apple Lossless Audio Codec'), 'ALAC')
  assert.equal(codecTag('Direct Stream Digital'), 'DSD')
})
test('new and migrated users default to RU; explicit global settings survive', () => {
  assert.equal(initial.region, 'ru')
  assert.equal(restoreConfig({ ...initial, region: 'global' }).region, 'global')
  assert.equal(restoreConfig({ ...initial, region: undefined as never }).region, 'ru')
  const ru = Object.values(publicUrls('запрос'))
  assert.ok(ru.filter((u) => u.includes('/q.php')).length >= 2)
  assert.ok(ru.every((u) => new URL(u).hostname !== 'apibay.org'))
  assert.equal(new URL(publicUrls('запрос', 'global').APIBay).hostname, 'apibay.org')
  assert.throws(() => normalizeProxy('https://apibay.org/', 'ru'))
  assert.throws(() => normalizeProxy('file:///etc', 'ru'))
  assert.throws(() => normalizeProxy('https://user:pass@external', 'global'))
})
test('all public, proxy and Prowlarr searches run concurrently, with no credential leaks', async (ctx) => {
  let done!: () => void
  const gate = new Promise<void>((r) => {
    done = r
  })
  const calls: { url: URL; key: string | null; body?: string }[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const u = new URL(url)
    calls.push({ url: u, key: new Headers(opts.headers).get('X-Api-Key'), body: opts.body as string })
    await gate
    switch (u.hostname) {
      case 'indexer':
        return Response.json([
          { title: 'Artist - Private MP3', downloadUrl: '/item', seeders: 90, infoHash: alpha.toUpperCase() },
        ])
      case 'torrents-csv.com':
        return Response.json({ torrents: [row, { ...row, info_hash: delta }] })
      case 'thepiratebay.zone':
        return Response.json([{ ...row, info_hash: beta, seeders: 30 }])
      case 'piratebay.party':
        return new Response('unavailable', { status: 503 })
      case 'api.knaben.org':
        return Response.json({
          hits: [
            { title: 'Artist - Album', hash: gamma, seeders: 42, peers: 3, bytes: 1024, date: '2025-01-03' },
          ],
        })
      case 'solidtorrents.to':
        return Response.json({
          results: [
            {
              title: 'Artist - Album FLAC',
              swarm: { seeders: 45, leechers: 2 },
              magnet: 'magnet:?xt=urn:btih:' + beta,
            },
          ],
        })
      case 'worker':
        return Response.json([
          { ...row, info_hash: delta, name: 'Artist - Album (image + cue)' },
          { ...row, info_hash: encoded, seeders: 10 },
        ])
      case 'bitsearch.eu':
        return new Response(
          '<div class="torrent-result-card"><a href="/torrent/test">Artist - Studio MP3</a><a href="magnet:?xt=urn:btih:' +
            '7'.repeat(32) +
            '"></a><div><i class="fa-arrow-up"></i><span>19</span></div></div>',
        )
      default:
        return Response.json([])
    }
  })
  const pending = search(
    {
      ...initial,
      indexer: 'https://indexer',
      provider: 'Prowlarr',
      key: 'private',
      proxy: 'https://worker/search?keep=1',
    },
    'Море & звук',
    new AbortController().signal,
  )
  assert.equal(calls.length, 9)
  assert.ok(
    calls.every((c) =>
      c.url.hostname === 'indexer' ? c.key === 'private' : !c.key && !c.url.href.includes('private'),
    ),
  )
  assert.ok(calls.every((c) => c.url.hostname !== 'apibay.org'))
  assert.equal(calls.find((c) => c.url.hostname === 'worker')!.url.searchParams.get('q'), 'Море & звук')
  const knaben = JSON.parse(calls.find((c) => c.url.hostname === 'api.knaben.org')!.body!)
  assert.equal(knaben.query, 'Море & звук')
  assert.ok(knaben.categories.includes(1002000))
  done()
  const { items, unavailable } = await pending
  assert.deepEqual(unavailable, ['APIBay · Party'])
  assert.deepEqual(
    items.map((i) => i.id),
    [gamma, alpha, beta, encoded],
  )
  assert.deepEqual(
    items.map((i) => i.seeds),
    [42, 90, 45, 19],
  )
  assert.equal(items[0].size, 1024)
  assert.equal(items[0].peers, 3)
  assert.equal(items[0].albums.length, 0)
})
test('base32, escaped magnets, and inert LimeTorrents table parsing', () => {
  assert.equal(canonicalHash('magnet:?xt=urn%3Abtih%3A' + '7'.repeat(32)), encoded)
  const [r] = parseListings(
    '<table class="table2"><tr><td><div class="tt-name"><a href="/Artist-album-torrent-1.html">Artist &amp; Band - Test</a><a href="https://itorrents.net/torrent/' +
      alpha +
      '.torrent"></a></div></td><td>Music</td><td>1.5 GB</td><td class="tdseed">1,002</td><td class="tdleech">10</td></tr></table>',
  )
  assert.equal(r.title, 'Artist & Band - Test')
  assert.equal(r.hash, alpha)
  assert.equal(r.size, 1.5 * 1024 ** 3)
  assert.equal(r.seeders, 1002)
  assert.equal(r.leechers, 10)
})
test('the 4000 ms deadline holds even for a transport that ignores cancellation', async (ctx) => {
  assert.equal(searchTimeout, 4000)
  ctx.mock.method(globalThis, 'fetch', () => new Promise(() => {}))
  await assert.rejects(
    request('https://delayed', new AbortController().signal, {}, undefined, false, 15),
    /истекло/,
  )
})
