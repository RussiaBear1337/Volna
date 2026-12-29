import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { candidate, initial, normalize, probe, resolveRelease, search, searchParams } from '../src/api'
import type { Release } from '../src/catalog'
import { demo } from '../src/demo'

const config = {
  ...initial,
  provider: 'Jackett' as const,
  demo: false,
  key: 'test',
  indexer: 'http://indexer',
  torr: 'http://torr',
}
test('validates server addresses and scopes indexer credentials', () => {
  assert.equal(normalize('192.168.1.2:8090/'), 'http://192.168.1.2:8090')
  assert.equal(normalize('https://host/jackett/'), 'https://host/jackett')
  assert.throws(() => normalize('file:///etc'))
  const prowlarr = { ...config, provider: 'Prowlarr' as const }
  const { headers, url } = searchParams(prowlarr, 'Пример')
  assert.equal(headers?.['X-Api-Key'], 'test')
  assert.equal(new URL(url).searchParams.get('query'), 'Пример')
  const row = { title: 'New record', downloadUrl: 'https://remote/test.torrent', seeders: 5, leechers: 2 }
  assert.equal(candidate(row, prowlarr)?.link, row.downloadUrl)
  assert.match(candidate({ ...row, downloadUrl: '/download' }, prowlarr)!.link, /apikey=test/)
  assert.equal(candidate({ ...row, magnetUrl: 'magnet:?xt=test' }, prowlarr)?.link, 'magnet:?xt=test')
})
test('Jackett filters titles immediately and polls only the selected magnet', async (ctx) => {
  let added = 0
  ctx.mock.method(globalThis, 'fetch', async (url: string, opts: RequestInit) => {
    if (url.startsWith(config.indexer)) {
      assert.match(url, /\/api\/v2\.0\/indexers\/all\/results\?/)
      assert.equal(new URL(url).searchParams.get('Category[]'), '3000')
      return Response.json({
        Results: ['Tracks', 'Image+cue', 'Unclassified'].map((Title, i) => ({
          Title,
          Tracker: 'Test',
          Seeders: 2,
          Peers: 5,
          MagnetUri: 'magnet:?xt=' + i,
        })),
      })
    }
    if (url.startsWith('https://')) return Response.json([])
    if (url === config.torr + '/echo') return new Response('MatriX')
    assert.equal(url, config.torr + '/torrents')
    const body = JSON.parse(opts.body as string)
    if (body.action === 'add') {
      added++
      assert.equal(body.save_to_db, false)
      return body.link.endsWith('0')
        ? Response.json({ hash: 'ok' })
        : Response.json({ hash: 'bad', file_stats: [{ id: 1, path: '01.flac', length: 10 }] })
    }
    assert.deepEqual(body, { action: 'get', hash: 'ok' })
    return Response.json({
      hash: 'ok',
      file_stats: [
        { id: 2, path: '02.flac', length: 50 },
        { id: 1, path: '01.flac', length: 10 },
      ],
    })
  })
  const signal = new AbortController().signal
  const { items } = await search(config, '', signal)
  assert.equal(added, 0)
  assert.equal(items.length, 2)
  const valid = await resolveRelease(items[0], config.torr, signal)
  assert.equal(added, 1)
  assert.equal(valid?.peers, 3)
  assert.match(valid!.albums[0].tracks[0].url, /link=ok/)
  assert.equal(await resolveRelease(items[1], config.torr, signal), null)
})
test('uses full FLAC audio size and sample count without downloading the body', async (ctx) => {
  // A final STREAMINFO block with 100 s of 48 kHz, 24-bit stereo.
  const data = Buffer.alloc(65536)
  data.write('fLaC')
  data[4] = 128
  data[7] = 34
  data.writeBigUInt64BE((48000n << 44n) | (1n << 41n) | (23n << 36n) | 4800000n, 18)
  let calls = 0
  ctx.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
    calls++
    if (new Headers(opts.headers).get('Range') === 'bytes=15990784-16056319')
      return new Response(new Uint8Array(9258), { status: 206 })
    assert.equal(new Headers(opts.headers).get('Range'), 'bytes=0-65535')
    return new Response(data, { status: 206 })
  })
  const info = await probe(
    { name: 'Audio', file: '01.flac', codec: 'FLAC', bytes: 16000042, url: 'http://torr/test' },
    new AbortController().signal,
  )
  assert.equal(info.duration, 100)
  assert.equal(info.kbps, 1280)
  assert.equal(info.hz, 48000)
  assert.equal(info.bits, 24)
  assert.equal(calls, 2)
})
test('all packaged MP3 samples have the displayed duration and bitrate', async (ctx) => {
  for (const t of demo[0].albums[0].tracks) {
    const data = await readFile('public' + t.url)
    assert.equal(data.length, t.bytes)
    const mocked = ctx.mock.method(globalThis, 'fetch', async (_url: string, opts: RequestInit) => {
      const start = Number(new Headers(opts.headers).get('Range')?.slice(6).split('-')[0])
      return new Response(data.subarray(start, start + 65536), { status: 206 })
    })
    const info = await probe(t, new AbortController().signal)
    assert.equal(info.hz, t.hz)
    assert.ok(Math.abs(info.duration! - 18) < 0.1)
    assert.ok(Math.abs(info.kbps! - 320) < 1)
    mocked.mock.restore()
  }
})
test('excludes Usenet and refuses aborted requests before contacting an indexer', async (ctx) => {
  assert.equal(candidate({ protocol: 'usenet', title: 'Tracks', downloadUrl: '/item' }, config), null)
  const mocked = ctx.mock.method(globalThis, 'fetch', async () => Response.json([]))
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(search(config, '', controller.signal, () => {}))
  assert.equal(mocked.mock.callCount(), 0)
})
