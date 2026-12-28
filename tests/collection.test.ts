import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { artwork, cleanTerm } from '../src/art'
import { albumId, combine, complete, likeKey, localAlbum, trackId } from '../src/collection'
import { demo } from '../src/demo'
import { codecTag } from '../src/quality'
import { search, initial } from '../src/api'
import { describe } from '../src/catalog'

test('shortens libVLC codec descriptions and rejects unbounded strings', () => {
  for (const [label, tag] of Object.entries({
    'FLAC (Free Lossless Audio Codec)': 'FLAC',
    'Apple Lossless Audio Codec': 'ALAC',
    'MPEG Audio layer III (mpga)': 'MP3',
    araw: 'WAV',
    mp4a: 'AAC',
    'Vorbis Audio': 'OGG',
    DSD64: 'DSD',
  }))
    assert.equal(codecTag(label), tag)
  assert.equal(codecTag('Unexpected verbose codec string', 'FLAC'), 'FLAC')
  assert.equal(codecTag('Unexpected verbose codec string'), '—')
})

test('liked releases, albums, songs and local files survive structured cloning independently', () => {
  const r = demo[8],
    a = r.albums[1],
    t = a.tracks[0]
  const entry = combine(undefined, r)
  entry.likes = [likeKey({ r }), likeKey({ r, a }), likeKey({ r, a, t })]
  assert.equal(new Set(entry.likes).size, 3)
  assert.notEqual(albumId(a), albumId(r.albums[0]))
  const restored = structuredClone(entry)
  restored.files[trackId(t)] = 'content://media/external_primary/audio/media/9'
  assert.equal(complete(restored, a), false)
  const updated = combine(restored, { ...r, albums: [], cover: undefined })
  assert.equal(updated.card.albums.length, 3)
  assert.equal(localAlbum(a, updated).tracks[0].local, restored.files[trackId(t)])
  assert.equal(localAlbum(a, updated).tracks[1].local, undefined)
  assert.equal(t.local, undefined)
  assert.equal(updated.likes.length, 3)
})

test('track identity survives a different TorrServe host and URL escaping', () => {
  const song = demo[0].albums[0].tracks[0]
  const key = (base: string, i: number) =>
    trackId({ ...song, url: base + '/stream/a%20b.flac?link=abcd&index=' + i + '&play' })
  assert.equal(key('http://127.0.0.1:8090', 5), key('http://server:8090', 5))
  assert.notEqual(key('http://server:8090', 3), key('http://server:8090', 5))
})
test('keeps APIBay results visible before the second provider finishes', async (ctx) => {
  let finish!: (r: Response) => void
  const delayed = new Promise<Response>((resolve) => {
    finish = resolve
  })
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.includes('thepiratebay.zone'))
      return Response.json([{ info_hash: 'f'.repeat(40), name: 'North - Blue [FLAC]', seeders: 20 }])
    return delayed
  })
  const counts: number[] = []
  const result = search(initial, 'North', new AbortController().signal, (rows) => counts.push(rows.length))
  await new Promise((resolve) => setTimeout(resolve, 30))
  assert.deepEqual(counts, [1])
  finish(Response.json({ torrents: [] }))
  assert.equal((await result).items.length, 1)
})

test('strips torrent labels and requests 600px artwork from iTunes', async (ctx) => {
  const { artist, name } = describe('Twenty One Pilots - 2018 - Trench [WEB] (tracks) FLAC')
  assert.equal(cleanTerm('01. Trench [FLAC] CD-Rip'), 'Trench')
  const seen: string[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    seen.push(url)
    if (url.startsWith('https://itunes.apple.com'))
      return Response.json({
        results: [
          {
            artistName: 'Twenty One Pilots',
            collectionName: 'Trench',
            artworkUrl100: 'https://is1-ssl.mzstatic.com/image/100x100bb.jpg',
          },
        ],
      })
    return new Response(await readFile('public/demo/0.webp'))
  })
  const result = await artwork(artist, name, new AbortController().signal)
  assert.equal(new URL(seen[0]).searchParams.get('term'), 'Twenty One Pilots Trench')
  assert.ok(seen[1].endsWith('600x600bb.jpg'))
  assert.match(result!, /^data:image\/webp;base64,/)
  assert.equal(seen.length, 2)
})

test('invalid images and failed HTTP responses fall through Deezer to Cover Art Archive', async (ctx) => {
  const seen: string[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    seen.push(new URL(url).hostname)
    if (url.includes('itunes.apple.com')) return new Response(null, { status: 503 })
    if (url.includes('deezer.com'))
      return Response.json({
        data: [{ artist: { name: 'Volna' }, title: 'Amber', cover_big: 'https://cdn.dzcdn.net/a.jpg' }],
      })
    if (url.includes('dzcdn.net')) return new Response('<html>')
    if (url.includes('musicbrainz.org'))
      return Response.json({
        releases: [
          {
            'artist-credit': [{ name: 'Volna' }],
            title: 'Amber',
            id: '10000000-0000-0000-0000-000000000001',
          },
        ],
      })
    return new Response(await readFile('public/demo/0.webp'))
  })
  assert.ok(await artwork('Volna', 'Amber', new AbortController().signal, 'global'))
  assert.deepEqual(seen, [
    'itunes.apple.com',
    'api.deezer.com',
    'cdn.dzcdn.net',
    'musicbrainz.org',
    'coverartarchive.org',
  ])
})
test('One UI monochrome layer is filled white without override or gradient', async () => {
  const xml = await readFile('android/app/src/main/res/drawable/ic_launcher_monochrome.xml', 'utf8')
  assert.match(xml, /android:fillColor="#FFFFFF"/)
  assert.doesNotMatch(xml, /gradient|strokeColor/i)
  for (const name of ['ic_launcher', 'ic_launcher_round'])
    await assert.rejects(readFile('android/app/src/main/res/mipmap-anydpi-v33/' + name + '.xml'), {
      code: 'ENOENT',
    })
})
