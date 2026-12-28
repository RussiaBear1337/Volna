import test from 'node:test'
import assert from 'node:assert/strict'
import { average, defaults, describe, inspect, quality, safeTitle, select } from '../src/catalog'
import { demo } from '../src/demo'

const hit = {
  ...describe('Solar - Forest [FLAC] [WEB] (tracks) 24-bit / 96 kHz'),
  tracker: 'Test',
  date: 'today',
  seeds: 10,
  peers: 2,
  link: 'magnet:?xt=a',
  size: 256,
}
function tree(...paths: string[]) {
  return inspect(
    hit,
    { hash: 'hash', file_stats: paths.map((path, i) => ({ path, id: i + 1, length: 1234 })) },
    'http://torr',
  )
}
test('rejects image tags before adding a torrent', () => {
  for (const title of [
    'CD image+.CUE',
    'FLAC [image]',
    'одним файлом',
    'образом',
    'альбом целиком',
    'single file',
    'tracks.wv + .cue',
  ]) {
    assert.equal(safeTitle(title), false, title)
  }
  assert.ok(safeTitle(hit.title))
})
test('rejects single files, ambiguous folders, side images and cues anywhere in the tree', () => {
  assert.equal(tree('live.flac', 'cover.jpg'), null)
  assert.equal(tree('a/01.mp3', 'b/02.mp3'), null)
  assert.equal(tree('album/01.flac', 'album/02.flac', 'other/one.wav'), null)
  assert.equal(tree('album/01.flac', 'album/02.flac', 'other/image.CuE'), null)
  assert.equal(tree('album/CD1.flac', 'album/CD2.flac'), null)
  assert.equal(tree('a/01.wv', 'a/02.wv', 'a/tracks.wv'), null)
  assert.equal(tree('Side A.wav', 'Side B.wav'), null)
  assert.equal(tree('image.flac', '02.flac'), null)
  assert.equal(tree('01.mp3', '02.mp3', 'full.iso'), null)
  assert.equal(tree('booklet.pdf'), null)
})
test('groups by parent path, keeps server indexes and escapes Unicode stream paths', () => {
  const r = tree(
    'B/10. End.flac',
    'cover.jpg',
    'A\\01. Начало #1.flac',
    'B/2. Second.flac',
    'A/05. Last.flac',
  )
  assert.ok(r)
  assert.equal(r.name, 'Forest')
  assert.equal(r.artist, 'Solar')
  assert.deepEqual(
    r.albums.map((a) => a.name),
    ['A', 'B'],
  )
  assert.deepEqual(
    r.albums[1].tracks.map((t) => t.name),
    ['Second', 'End'],
  )
  assert.equal(r.albums[1].tracks[0].url, 'http://torr/stream/2.%20Second.flac?link=hash&index=4&play')
  assert.match(r.albums[0].tracks[0].url, /%231\.flac\?link=hash&index=3&play$/)
  assert.ok(!('link' in r))
})
test('parses formats and weights the average by time', () => {
  assert.deepEqual(quality('FLAC 24-bit / 96 kHz, 2840 кбит/с'), { bits: 24, hz: 96000, kbps: 2840 })
  assert.deepEqual(quality('16/44,1'), { bits: 16, hz: 44100 })
  assert.equal(
    average([
      { codec: 'FLAC', kbps: 900, duration: 30 },
      { codec: 'FLAC', kbps: 1100, duration: 90 },
    ]),
    1050,
  )
  assert.equal(average([{ codec: 'FLAC', kbps: 900 }]), undefined)
})
test('sorts seeds first and supports search, quality, size and lossless filtering', () => {
  assert.equal(select([...demo].reverse(), defaults)[0].seeds, 128)
  assert.equal(select(demo, { ...defaults, sort: 'По качеству' })[0].codec, 'DSD')
  assert.equal(select(demo, { ...defaults, sort: 'По размеру' })[0].name, 'Solar Echoes')
  assert.equal(select(demo, defaults, 'MIRA').length, 1)
  assert.equal(select(demo, { ...defaults, codec: 'MP3' }).length, 2)
  assert.ok(select(demo, { ...defaults, lossless: true }).every((r) => r.codec !== 'MP3'))
})
test('rejects ambiguous indexes and multi-disc images even without a cue sheet', () => {
  assert.equal(tree('Studio - CD 1.flac', 'Studio - CD 2.flac'), null)
  assert.equal(tree('Record (image)/one.flac', 'Record (image)/two.flac'), null)
  assert.equal(
    inspect(
      hit,
      {
        hash: 'hash',
        file_stats: [
          { id: 2, path: '1.wav', length: 1 },
          { id: 2, path: '2.wav', length: 1 },
        ],
      },
      'http://torr',
    ),
    null,
  )
})
