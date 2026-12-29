import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { combinePublic, publicSearch } from '../src/publicSearch'
import { ConnectionError, PeerTimeout, metadataTimeout, initial, preview, resolveRelease } from '../src/api'
import { soundBadge } from '../src/surround'
import { describe } from '../src/catalog'
import { ambient, artworkProps } from '../src/ambient'

const hash = '1234'.repeat(10)
const title = 'Volna - Discography FLAC'
const base = { name: title, info_hash: hash, seeders: 9, size: 2048 }
const card = preview({
  ...describe(title),
  seeds: 9,
  peers: 1,
  tracker: 'Test',
  date: '',
  size: base.size,
  link: 'magnet:?xt=urn:btih:' + hash,
})
const signal = () => new AbortController().signal
const tree = {
  hash,
  file_stats: [
    { id: 7, path: 'One.flac', length: 1024 },
    { id: 9, path: 'Two.flac', length: 1024 },
  ],
}

test('live-only results apply to partial and final batches without hiding an active copy of the same hash', async (ctx) => {
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    const u = new URL(url)
    if (u.hostname === 'solidtorrents.to')
      return Response.json([
        { ...base, seeders: 0 },
        { ...base, info_hash: 'b'.repeat(40), seeders: 100001 },
      ])
    if (u.hostname === 'api.knaben.org') return Response.json([base])
    return Response.json([])
  })
  const published: number[][] = []
  const result = await publicSearch('Volna', signal(), (rows) => published.push(rows.map((r) => r.seeds)))
  assert.ok(published.flat().every((n) => n > 0))
  assert.deepEqual(
    result.candidates.map((c) => c.seeds),
    [9],
  )
  for (const n of [undefined, 0, -1, '0', Number.MAX_SAFE_INTEGER])
    assert.deepEqual(combinePublic([{ source: 'Test', rows: [{ ...base, seeders: n }] }]), [])
})

test('surround mode rejects generic box sets, accepts explicit audio fields and shows a badge', () => {
  function filter(row: Record<string, unknown>) {
    return combinePublic([{ source: 'Test', rows: [{ ...base, ...row }] }], true)
  }
  for (const name of [
    'Volna - Дискография FLAC',
    'Volna - Discography AAC',
    'Volna - Pure Audio FLAC',
    'Volna - Collection MLP',
    'Volna - Anthology WEB 24/96',
    'Volna - Complete FLAC',
  ]) {
    assert.equal(filter({ name }).length, 0, name)
  }
  for (const marker of [
    'Atmos',
    '5.1',
    '7.1',
    'TrueHD',
    'EAC3',
    'E-AC-3',
    'DTS',
    'DTS-HD MA',
    'SACD',
    'Surround',
    'Blu-ray Audio',
    'Quad',
  ]) {
    const [item] = filter({ name: title + ' ' + marker })
    assert.ok(item, marker)
    assert.ok(soundBadge(item, item.title)?.label, marker)
  }
  assert.deepEqual(filter({ metadata: { channels: 6 } })[0].tags, ['5.1 CH'])
  assert.deepEqual(filter({ audio: { codec: 'EAC3' } })[0].tags, ['EAC3'])
  assert.deepEqual(filter({ tags: ['SACD', 'FLAC'] })[0].tags, ['SACD'])
  assert.equal(
    filter({ tags: ['FLAC'], audio: { channels: 2 }, link: 'https://example.net/atmos' }).length,
    0,
  )
  assert.equal(filter({ name: title + ' 5.1', seeders: 0 }).length, 0)
})

test('TorrServe retries start from echo and add; unavailable or HTML echo never receives a magnet', async (ctx) => {
  const requests: string[] = []
  let echo = '<!doctype html>'
  let attempts = 0
  ctx.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    if (url.endsWith('/echo')) {
      assert.equal(opts.method, 'GET')
      requests.push('echo')
      return new Response(echo)
    }
    const body = JSON.parse(String(opts.body))
    requests.push(body.action)
    assert.equal(body.link, card.link)
    return ++attempts === 1 ? new Response(null, { status: 409 }) : Response.json(tree)
  })
  await assert.rejects(resolveRelease(card, initial.torr, signal()), ConnectionError)
  echo = 'MatriX'
  await assert.rejects(resolveRelease(card, initial.torr, signal()), /409/)
  const fresh = await resolveRelease(card, initial.torr, signal())
  assert.equal(fresh?.albums[0].tracks.length, 2)
  assert.deepEqual(requests, ['echo', 'echo', 'add', 'echo', 'add'])
})

test('metadata arriving after the old limit is accepted and every poll uses the original hash', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  const events: string[] = []
  let polls = 0
  ctx.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    if (url.endsWith('/echo')) return new Response('MatriX')
    const body = JSON.parse(String(opts.body))
    if (body.action === 'add') return Response.json({ hash, stat: 1, file_stats: [] })
    assert.equal(body.hash, hash)
    if (++polls === 20) return Response.json(tree)
    return Response.json({ stat: 1, total_peers: 4 })
  })
  const pending = resolveRelease(card, initial.torr, signal(), (status) =>
    events.push(status.phase + ' ' + status.peers),
  )
  await flush()
  for (let n = 0; n < 20; n++) {
    ctx.mock.timers.tick(900)
    await flush()
  }
  assert.equal((await pending)?.albums.length, 1)
  assert.ok(events.includes('waiting 4'))
  assert.equal(polls, 20)
})

test('the 20 s metadata deadline covers add plus a stalled get and Back stops further polling', async (ctx) => {
  ctx.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 })
  let gets = 0
  ctx.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    if (url.endsWith('/echo')) return new Response('MatriX')
    if (JSON.parse(String(opts.body)).action === 'add') return Response.json({ hash })
    gets++
    return new Promise<Response>(() => {})
  })
  assert.equal(metadataTimeout, 20000)
  const deadline = assert.rejects(resolveRelease(card, initial.torr, signal()), PeerTimeout)
  await flush()
  ctx.mock.timers.tick(900)
  await flush()
  ctx.mock.timers.tick(19100)
  await deadline
  const stop = new AbortController()
  const cancelled = assert.rejects(resolveRelease(card, initial.torr, stop.signal), { name: 'AbortError' })
  await flush()
  stop.abort()
  await cancelled
  ctx.mock.timers.tick(20000)
  assert.equal(gets, 1)
})

test('CSS covers reuse a single overlay across albums', () => {
  const a = artworkProps(ambient('Wave', 'One')),
    b = artworkProps(ambient('Wave', 'Two'))
  assert.equal(a.src, b.src)
  assert.notEqual(a.style?.backgroundImage, b.style?.backgroundImage)
  assert.match(a.style!.backgroundImage, /^linear-gradient\(/)
  assert.doesNotMatch(decodeURIComponent(a.src), /filter|feTurbulence|feGaussianBlur/)
})
