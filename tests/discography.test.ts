import test from 'node:test'
import assert from 'node:assert/strict'
import {
  artistFor,
  candidateFor,
  catalogQuery,
  discography,
  folderIndex,
  type Edition,
} from '../src/discography'
import { cachedArt, matches } from '../src/art'
import { cleanTerm, releaseName } from '../src/names'
import { describe, inspect, safeTitle } from '../src/catalog'
import { initial, preview, resolveRelease, search } from '../src/api'
import { combinePublic } from '../src/publicSearch'

const album: Edition = { name: 'Northern Lights', artist: 'Wave Project', images: [], formats: [] }
const hash = 'ab'.repeat(20)
const hit = {
  ...describe('Wave Project - Discography 1991-2024 FLAC'),
  tracker: 'Test',
  date: '',
  seeds: 23,
  peers: 1,
  size: 6000,
  link: 'magnet:?xt=urn:btih:' + hash,
}
test('album and folder suffix removal preserves the intended recording and exact artwork match', () => {
  for (const suffix of [
    ' - Sc4r3cr0w',
    ' - JWR',
    ' - FLAC',
    '-Sc4r3cr0w',
    ' - JWR [FLAC]',
    ' 24-bit Atmos - JWR',
  ]) {
    assert.equal(cleanTerm(album.name + suffix), album.name)
    assert.deepEqual(releaseName('Wave Project - Northern Lights' + suffix), {
      artist: album.artist,
      name: album.name,
    })
    assert.equal(releaseName('2018 - Northern Lights' + suffix).name, album.name)
  }
  assert.ok(!matches(album, 'Wave Project', 'Northern Lights (Deluxe)'))
  assert.ok(!matches(album, 'Wave Project', 'Most Popular'))
  assert.equal(artistFor('Wave Project Northern Lights', [album]), album.artist)
  assert.equal(artistFor('Wave Project - Northern Lights', []), album.artist)
})
test('cached fallback art from 1.4.1 and incorrect album labels are never reused', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const meta = { artist: album.artist, name: album.name, artistArt: true }
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: () => JSON.stringify({ meta, url: 'cached' }) },
  })
  try {
    assert.equal(cachedArt(album.artist, album.name, 'ru'), undefined)
    meta.artistArt = false
    meta.name = 'Incorrect'
    assert.equal(cachedArt(album.artist, album.name, 'ru'), undefined)
    meta.name = album.name
    assert.equal(cachedArt(album.artist, album.name, 'ru')?.url, 'cached')
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  }
})
test('album search streams official results, looks up the artist, merges formats and keeps groups without torrents', async (ctx) => {
  const calls: string[] = []
  const batches: Edition[][] = []
  const record = {
    title: album.name,
    id: 'a1234567-1234-1234-1234-123456789012',
    'artist-credit': [{ name: album.artist }],
  }
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    const u = new URL(url)
    calls.push(url)
    if (u.hostname === 'itunes.apple.com') {
      const apple = {
        artistId: 900,
        artistName: album.artist,
        collectionId: 52,
        collectionName: album.name,
        artworkUrl100: 'https://is1-ssl.mzstatic.com/test/100x100bb.jpg',
        releaseDate: '2022-01-03',
      }
      return Response.json({
        results:
          u.pathname === '/lookup'
            ? [{ ...apple, collectionName: 'Across', collectionId: 53 }]
            : [apple, { ...apple, artistName: 'Wrong Artist' }],
      })
    }
    assert.equal(u.hostname, 'musicbrainz.org')
    if (u.pathname.includes('release-group'))
      return Response.json({
        'release-groups': [
          { ...record, 'first-release-date': '2001-02-01' },
          { ...record, title: 'Rare Archive', id: '2'.repeat(36) },
        ],
      })
    return Response.json({
      releases: [
        { ...record, media: [{ format: 'SACD' }], tags: [{ name: 'surround' }, { name: '5.1' }] },
        { ...record, title: 'Another', media: [{ format: 'Blu-ray' }] },
      ],
    })
  })
  const results = await discography(album.artist, true, new AbortController().signal, (r) => batches.push(r))
  assert.ok(batches.length >= 3)
  assert.equal(results.length, 4)
  assert.equal(results[0].name, album.name)
  assert.equal(results[0].year, '2001')
  assert.equal(results[0].itunes, 52)
  assert.equal(results[0].mbid, record.id)
  assert.match(results[0].images[0], /600x600bb/)
  assert.deepEqual(results[0].formats, ['5.1', 'Surround', 'SACD'])
  assert.deepEqual(results.find((r) => r.name === 'Another')?.formats, ['Blu-ray'])
  assert.ok(results.some((r) => r.name === 'Rare Archive'))
  assert.ok(calls.some((s) => s.includes('lookup?id=900')))
  const q = decodeURIComponent(catalogQuery('Artist', 'release'))
  for (const tag of ['SACD', 'DVD-Audio', 'Blu-ray Audio', 'DualDisc', '5.1', 'surround', 'atmos'])
    assert.ok(q.includes(tag))
  await discography(album.artist, true, new AbortController().signal, () => {})
  assert.equal(calls.length, 4)
})
test('every configured indexer expands artist queries, matching a discography only with explicit surround metadata', async (ctx) => {
  const calls: string[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    const u = new URL(url)
    assert.notEqual(u.pathname, '/torrents')
    const query =
      u.searchParams.get('q') ||
      u.searchParams.get('query') ||
      u.searchParams.get('search') ||
      (opts.body ? JSON.parse(String(opts.body)).query : decodeURIComponent(u.pathname))
    calls.push(u.hostname + ' ' + query)
    if (u.hostname === 'torrents-csv.com' && query === album.artist + ' Discography')
      return Response.json([{ name: hit.title, info_hash: hash, seeders: 23 }])
    if (u.hostname === 'api.knaben.org' && query === album.artist + ' DTS')
      return Response.json({ hits: [{ title: hit.title, hash, seeders: 32, tags: ['DTS'] }] })
    return Response.json([])
  })
  const { items } = await search(
    {
      ...initial,
      region: 'global',
      proxy: 'https://worker/search',
      provider: 'Prowlarr',
      key: 'test',
      indexer: 'https://indexer',
    },
    album.artist + ' ' + album.name,
    new AbortController().signal,
    () => {},
    true,
    album.artist,
  )
  for (const name of [
    'api.knaben.org',
    'torrents-csv.com',
    'solidtorrents.to',
    'bitsearch.eu',
    '1337x.to',
    'www.limetorrents.fun',
    'torrentgalaxy.to',
    'glodls.to',
    'apibay.org',
    'thepiratebay10.info',
    'worker',
    'indexer',
  ]) {
    for (const tag of [album.name, '5.1', 'Atmos', 'SACD', 'DTS', 'Discography'])
      assert.ok(
        calls.some((s) => s.startsWith(name + ' ') && s.includes(album.artist + ' ' + tag)),
        name + ' ' + tag,
      )
  }
  assert.equal(items.length, 1)
  assert.equal(items[0].seeds, 32)
  assert.ok(candidateFor(items[0], album))
  const tree = inspect(
    hit,
    {
      hash,
      file_stats: ['Other', 'Other', '2001 - Northern Lights - JWR', '2001 - Northern Lights - JWR'].map(
        (folder, i) => ({ id: i + 1, path: folder + '/' + (i + 1) + '.flac', length: 200 }),
      ),
    },
    initial.torr,
  )!
  const index = folderIndex(tree.albums, album)
  assert.notEqual(index, -1)
  assert.match(tree.albums[index].tracks[0].url, /index=3&play/)
  assert.equal(folderIndex(tree.albums, { ...album, name: 'Other Live' }), -1)
})
test('discard corrupt names and distinguish a confirmed empty listing from a network error', async (ctx) => {
  for (const name of [
    '...',
    '???',
    'Demo - ...',
    'Wave Project - Unfin…',
    '[FLAC] [WEB]',
    'Demo - [FL',
    'undefined',
    '-----',
    '4K youtube',
    'a'.repeat(40),
  ]) {
    assert.equal(safeTitle(name), false, name)
    assert.deepEqual(combinePublic([{ source: 'Knaben', rows: [{ name, info_hash: hash }] }]), [])
  }
  assert.ok(safeTitle('Wave Project - 1989 [FLAC]'))
  let fail = false
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    if (fail) throw Error('network')
    if (url.endsWith('/echo')) return new Response('MatriX')
    return Response.json({ hash, file_stats: [] })
  })
  const signal = new AbortController().signal
  assert.equal(await resolveRelease(preview(hit), initial.torr, signal), null)
  fail = true
  await assert.rejects(resolveRelease(preview(hit), initial.torr, signal))
})
