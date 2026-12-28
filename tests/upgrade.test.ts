import assert from 'node:assert/strict'
import { test } from 'node:test'
import { artFor, ambient, ambientPalette } from '../src/ambient'
import { parseListings } from '../src/htmlSearch'
import { swarm, bySeeds, audioTags, qualityName } from '../src/surround'
import { cleanTerm, releaseName } from '../src/names'
import { parseLrc } from '../src/Lyrics'
import { demo } from '../src/demo'
import { combine, findSong, keepLibrary, refFor, likeKey } from '../src/collection'
import { decodeBackup, exportLibrary } from '../src/storage'

test('BitSearch limits both counters independently and demotes results without a size', () => {
  const rows = parseListings(
    [-2, 100001, 100000, 19]
      .map(
        (n, i) =>
          '<div class="search-result"><a class="title" href="/torrent/' +
          String(i + 1).repeat(40) +
          '">Artist - Test FLAC</a>' +
          '<span class="seeders">' +
          n +
          '</span><span class="leechers">' +
          (i === 0 ? 17 : -1) +
          '</span></div>',
      )
      .join(''),
  )
  assert.deepEqual(
    rows.map((r) => [r.seeders, r.leechers]),
    [
      [0, 17],
      [0, 0],
      [100000, 0],
      [19, 0],
    ],
  )
  assert.equal(swarm(Number.MAX_VALUE), 0)
  assert.equal(swarm('100001'), 0)
  assert.deepEqual(
    [
      { size: 0, seeds: 125 },
      { size: 12, seeds: 3 },
      { size: 1, seeds: 19 },
    ]
      .sort(bySeeds)
      .map((r) => r.seeds),
    [19, 3, 125],
  )
})

test('incomplete final words and torrent tags are removed from artwork queries', () => {
  assert.equal(cleanTerm('Trench 320 K...'), 'Trench')
  assert.equal(cleanTerm('Breach 88'), 'Breach')
  assert.deepEqual(releaseName('Artist - Glass Ocean Remast…'), { artist: 'Artist', name: 'Glass Ocean' })
  assert.equal(cleanTerm('Glass Ocean...'), 'Glass')
  assert.equal(cleanTerm('Glass Ocean ...'), 'Glass Ocean')
})

test('ambient art and the theme share a deterministic three-color palette', () => {
  const src = ambient('A', 'Example')
  assert.equal(src, artFor({ artist: ' a ', name: 'EXAMPLE', cover: '/volna.svg' }))
  assert.notEqual(src, ambient('B', 'Example'))
  assert.notEqual(src, ambient('A', 'Next'))
  const p = ambientPalette(src)!
  assert.equal(new Set([p.shade, p.glow, p.mist]).size, 3)
  assert.match(decodeURIComponent(src), /feTurbulence/)
  assert.equal(artFor({ artist: 'A', name: 'Example', cover: '/demo/1.webp' }), '/demo/1.webp')
})

test('surround labels stay short and use measured channels where available', () => {
  const tags = audioTags('DOLBY ATMOS TrueHD 7.1ch DTS-HD MA / SACD')
  assert.deepEqual(tags, ['Dolby Atmos', 'TrueHD', '7.1 CH', 'DTS-HD MA', 'SACD'])
  assert.equal(qualityName({ codec: 'FLAC (FREE LOSSLESS AUDIO CODEC)', channels: 6 }), 'FLAC 5.1')
  assert.equal(qualityName({ codec: 'FLAC', channels: 2, tags: ['7.1 CH'] }), 'FLAC')
  assert.equal(qualityName({ codec: 'TrueHD', tags: tags.slice(0, 3) }), 'TrueHD Atmos 7.1')
})

test('LRC handles repeated timestamps, offsets, metadata and fractional seconds', () => {
  assert.deepEqual(parseLrc('[ar:Test]\n[offset:100]\n[01:00.10][00:00.10]A\n[00:02.60]B'), [
    { at: 0, text: 'A' },
    { at: 2.5, text: 'B' },
    { at: 60, text: 'A' },
  ])
})

function sample() {
  const r = demo[8],
    a = r.albums[1],
    t = a.tracks[0]
  const ref = refFor({ r, a, t })
  const entry = combine(undefined, r)
  entry.likes.push(likeKey({ r, a, t }))
  const records = { [r.id]: entry }
  return {
    records,
    playlists: [
      { id: 'p', name: 'Пример', items: [ref] },
      { id: 'q', name: 'Пример 2', items: [ref] },
    ],
  }
}
test('a playlist keeps a song after removing the last like, backup preserves both lists and track identity', () => {
  const saved = sample()
  const { data, config } = decodeBackup(exportLibrary(saved))
  assert.deepEqual(data, saved)
  assert.equal(config.torr, 'http://127.0.0.1:8090')
  const ref = data.playlists[0].items[0]
  const song = findSong(data.records, ref)!
  assert.equal(song.t.name, demo[8].albums[1].tracks[0].name)
  data.records[ref.release].likes = []
  assert.ok(keepLibrary(data.records, data.playlists)[ref.release])
  assert.deepEqual(keepLibrary(data.records, []), {})
})
test('JSON import refuses dangling tracks, duplicate list IDs and arbitrary file paths', () => {
  const bad = sample()
  bad.playlists[0].items[0].track = 'track:unknown'
  assert.throws(() => decodeBackup(exportLibrary(bad)))
  const dup = sample()
  dup.playlists[1].id = 'p'
  assert.throws(() => decodeBackup(exportLibrary(dup)))
  const file = sample()
  Object.values(file.records)[0].files['track:11'] = 'file:///storage/other.flac'
  assert.throws(() => decodeBackup(exportLibrary(file)))
})
