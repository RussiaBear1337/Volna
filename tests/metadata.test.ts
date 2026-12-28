import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { describe, type Album } from '../src/catalog'
import { cleanTerm, identify, enrichAlbum, matches } from '../src/art'
import { trackName, matchTracks } from '../src/names'

test('cleans torrent and file labels without losing meaningful names or numbers', () => {
  assert.equal(cleanTerm('Trench 320 K...'), 'Trench')
  assert.equal(cleanTerm('01 - Trench [WEB] (2018) CD-Rip'), 'Trench')
  assert.equal(describe('Twenty One Pilots - Breach 88 [24-88.2] FLAC').name, 'Breach')
  assert.equal(describe('U2 - 1989 [FLAC]').name, '1989')
  assert.equal(describe('blink-182 - One More Time [WEB] 320 kbps').artist, 'blink-182')
  assert.equal(
    trackName('01. Twenty One Pilots - Overcompensate.flac', 'Twenty One Pilots'),
    'Overcompensate',
  )
  assert.equal(trackName('01 - Артист — Песня.mp3', 'АРТИСТ'), 'Песня')
  assert.equal(trackName('02. Song (Live).flac', 'Artist'), 'Song Live')
  assert.ok(!matches({ artist: 'Volna', name: 'Blue' }, 'Volna', 'Blue (Live)'))
})
const album: Album = {
  name: 'test title',
  artist: 'SAMPLE',
  tracks: ['01. Test Tra....flac', '02. LAST.flac'].map((file, i) => ({
    name: trackName(file, 'SAMPLE'),
    file,
    codec: 'FLAC',
    url: 'file:' + i,
    bytes: 123,
  })),
}
test('uses the specific iTunes release, rejects lookalikes and shares lookup work', async (ctx) => {
  const calls: string[] = []
  const copy = structuredClone(album)
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    if (url.includes('/search?'))
      return Response.json({
        results: [
          {
            artistName: 'Wrong',
            collectionName: 'Test Title',
            artworkUrl100: 'https://cdn.mzstatic.com/wrong',
          },
          {
            artistName: 'Sample',
            collectionName: 'Test Title (Live)',
            artworkUrl100: 'https://cdn.mzstatic.com/wrong',
          },
          {
            artistName: 'Sample',
            collectionName: 'Test Title',
            releaseDate: '2024-05-01',
            collectionId: 42,
            artworkUrl100: 'https://cdn.mzstatic.com/100x100bb.jpg',
          },
        ],
      })
    if (url.includes('/lookup?'))
      return Response.json({
        results: [
          { collectionId: 35, trackName: 'Wrong', trackNumber: 1 },
          { collectionId: 42, trackName: 'Test Track', trackNumber: 1 },
          { collectionId: 42, trackName: 'Last', trackNumber: 2 },
        ],
      })
    return new Response(await readFile('public/demo/0.webp'))
  })
  const signal = new AbortController().signal
  await Promise.all([identify('Sample', 'Test Title', signal), enrichAlbum(copy, signal, 'ru', () => {})])
  assert.equal(calls.length, 3)
  assert.ok(calls[1].endsWith('600x600bb.jpg'))
  assert.equal(new URL(calls[2]).searchParams.get('id'), '42')
  assert.equal(copy.artist, 'Sample')
  assert.equal(copy.name, 'Test Title')
  assert.equal(copy.year, '2024')
  assert.deepEqual(
    copy.tracks.map((t) => t.name),
    ['Test Track', 'Last'],
  )
  assert.deepEqual(
    copy.tracks.map((t) => t.url),
    ['file:0', 'file:1'],
  )
})
test('Russia mode skips Deezer and resolves the right MusicBrainz recording list', async (ctx) => {
  const copy = structuredClone(album)
  copy.artist = 'Wave'
  const id = '00000000-0000-0000-0000-000000000123'
  const release = { id, title: 'Test Title', 'artist-credit': [{ name: 'Wave' }], date: '2017-02-01' }
  const calls: string[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    if (url.includes('itunes.apple.com')) return Response.json({ results: [] })
    if (url.includes('coverartarchive.org')) return new Response(await readFile('public/demo/1.webp'))
    if (url.includes('/release/' + id))
      return Response.json({
        ...release,
        media: [
          {
            position: 1,
            tracks: [
              { position: 1, title: 'Test Track' },
              { position: 2, title: 'Last' },
            ],
          },
        ],
      })
    return Response.json({ releases: [{ ...release, title: 'Another', id: '1'.repeat(36) }, release] })
  })
  await enrichAlbum(copy, new AbortController().signal, 'ru', () => {})
  assert.equal(copy.year, '2017')
  assert.ok(calls.some((url) => url.includes('coverartarchive.org/release/' + id)))
  assert.ok(!calls.some((url) => url.includes('deezer') || url.includes('1'.repeat(36))))
  assert.deepEqual(
    copy.tracks.map((t) => t.name),
    ['Test Track', 'Last'],
  )
})
test('does not replace conflicting songs by their track numbers', () => {
  const files = [
    { file: '01. Original.flac', name: 'Original' },
    { file: '02. Two.mp3', name: 'Two' },
  ]
  matchTracks(files, [
    { number: 1, name: 'Wrong', disc: 1 },
    { number: 2, name: 'TWO', disc: 1 },
  ])
  assert.deepEqual(
    files.map((f) => f.name),
    ['Original', 'TWO'],
  )
})
