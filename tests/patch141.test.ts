import test from 'node:test'
import assert from 'node:assert/strict'
import { ambient } from '../src/ambient'
import { initial, restoreConfig } from '../src/api'
import { identify } from '../src/art'
import { describe, inspect, type Quality, type Release } from '../src/catalog'
import { cleanTerm, releaseName } from '../src/names'
import { combinePublic, publicSearch } from '../src/publicSearch'
import { parseListings } from '../src/htmlSearch'
import {
  audioTags,
  caution,
  compactTags,
  ec3Box,
  mixFlag,
  profileFor,
  queries,
  releaseCaution,
  soundBadge,
} from '../src/surround'

const hash = 'ab'.repeat(20)
const link = 'magnet:?xt=urn:btih:' + hash
const sample = { link, tracker: 'Test', date: '', seeds: 12, peers: 3, size: 1024 }
test('remove studio tags on either side while preserving artist and numeric titles', () => {
  assert.deepEqual(releaseName('AIFF 5.1 Artist - 2023 - Ocean Atmos M4A 768 kbps'), {
    artist: 'Artist',
    name: 'Ocean',
  })
  for (const suffix of [
    'Blu-ray Audio',
    'EAC3 JOC',
    'TrueHD Atmos',
    'MLP Surround',
    'AIFF 24-bit',
    '768 M4A',
    '5.1 FLAC',
    'SACD 5.1',
    '2021 - Dolby Atmos',
  ]) {
    assert.equal(cleanTerm('Ocean ' + suffix), 'Ocean')
  }
  assert.equal(cleanTerm('1989 [FLAC]'), '1989')
  const svg = decodeURIComponent(ambient('A', 'Ocean'))
  assert.match(svg, /linearGradient id="silk"/)
  assert.match(svg, /stroke="#fff".*opacity=".30"/)
  assert.doesNotMatch(svg, /radialGradient/)
})
test('artist fallback uses a matching artist only, without copying another release or track list', async (ctx) => {
  const calls: string[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url)
    const u = new URL(url)
    if (u.hostname === 'musicbrainz.org') return Response.json({ releases: [] })
    if (u.hostname === 'itunes.apple.com') {
      const art = {
        artistName: 'Volna Project',
        collectionId: 789,
        collectionName: 'Other Album',
        releaseDate: '2007-12-01',
        artworkUrl100: 'https://is1-ssl.mzstatic.com/sample/100x100bb.jpg',
      }
      return Response.json({
        results: [
          {
            ...art,
            artistName: 'Not Volna',
            artworkUrl100: 'https://is1-ssl.mzstatic.com/wrong/100x100bb.jpg',
          },
          art,
        ],
      })
    }
    if (u.hostname.endsWith('mzstatic.com')) return new Response(Uint8Array.from([255, 216, 255, 1]))
    throw new Error('unexpected network')
  })
  const info = await identify(
    'Volna Project',
    'Rare Album [24-bit] Atmos 5.1',
    new AbortController().signal,
    'ru',
    300,
  )
  assert.equal(info?.name, 'Rare Album')
  assert.equal(info?.artistArt, true)
  assert.equal(info?.itunes, undefined)
  assert.equal(info?.year, undefined)
  assert.match(info!.cover!, /^data:image\/jpeg/)
  assert.ok(calls.some((url) => url.includes('/sample/300x300bb')))
  assert.ok(!calls.some((url) => url.includes('/wrong/') || url.includes('deezer')))
  assert.ok(
    calls.findIndex((url) => url.includes('artistTerm')) >
      calls.findIndex((url) => url.includes('musicbrainz')),
  )
})
test('distinguish MP4 JOC extension from plain EC-3, TrueHD and DTS-HD MA', () => {
  const box = Uint8Array.of(0, 0, 0, 15, 100, 101, 99, 51, 24, 0, 0, 0, 0, 1, 16)
  assert.deepEqual(ec3Box(box), { codec: 'EAC3', kbps: 768, profile: 'joc', reported: false })
  assert.equal(soundBadge(ec3Box(box) as Quality, '01.m4a')?.label, 'Atmos • Apple/WEB (M4A 768)')
  box[13] = 0
  assert.equal(ec3Box(box)?.profile, 'eac3')
  assert.equal(ec3Box(box.slice(0, 13)), undefined)
  assert.equal(profileFor('eac3', 'Dolby Digital Plus + Dolby Atmos'), 'joc')
  const tags = audioTags('5.1 TrueHD Atmos')
  const plain = { tags, codec: 'TrueHD', profile: profileFor('truehd', ''), kbps: 3100 }
  assert.doesNotMatch(soundBadge(plain)!.label, /Atmos/)
  assert.equal(
    soundBadge({ ...plain, profile: profileFor('truehd', 'Dolby TrueHD + Dolby Atmos') })?.label,
    'Atmos • TrueHD (Blu-ray Lossless)',
  )
  assert.equal(
    soundBadge({ ...plain, profile: profileFor('dts', 'DTS-HD MA') })?.label,
    'DTS-HD MA • Lossless',
  )
  assert.match(soundBadge({ tags, codec: 'MLP', reported: true, kbps: 3000 })!.label, /Заявлено/)
  assert.doesNotMatch(soundBadge({ tags, codec: 'MLP', kbps: 2400 })!.label, /Blu-ray Lossless/)
  assert.equal(soundBadge({ channels: 4, codec: 'WAV' })?.tone, 'classic')
})
test('warnings use measured audio, respect both exact thresholds and keep a weaker duplicate warning', () => {
  assert.equal(restoreConfig(initial).hideFakes, false)
  assert.equal(restoreConfig({ ...initial, hideFakes: true }).hideFakes, true)
  for (const text of ['Headphone', 'Binaural', 'Spatial Stereo', 'Upmix', 'AI 5.1', 'Fake', 'AI_5.1'])
    assert.equal(mixFlag(text), 'mix')
  const tags = audioTags('5.1')
  for (const codec of ['AAC', 'M4A', 'FLAC', 'WAV', 'AIFF']) {
    const kbps = ['AAC', 'M4A'].includes(codec) ? 450 : 1400
    assert.equal(caution({ codec, kbps, tags, reported: false }), undefined)
    assert.equal(caution({ codec, kbps: kbps - 1, tags, reported: false }), 'low')
    assert.equal(caution({ codec, kbps: kbps - 1, tags, reported: true }), undefined)
    assert.equal(caution({ codec, kbps: kbps - 1, reported: false }), undefined)
  }
  const [item] = combinePublic([
    {
      source: 'Test',
      rows: ['FLAC 5.1', 'FLAC Upmix 5.1'].map((name, i) => ({ name, hash, seeders: 20 - i })),
    },
  ])
  assert.equal(item.seeds, 20)
  assert.equal(item.caution, 'mix')
  assert.equal(caution({ codec: 'FLAC', channels: 2, tags }), 'stereo')
})
test('MLP badge is unique, MKV and MP4 require audio context, a low measured rate flags the whole release', () => {
  const hit = { ...sample, ...describe('Volna - Ocean MLP 5.1') }
  assert.deepEqual(
    compactTags({ ...hit, id: hash, albums: [] } as Release).filter((v) => v === 'MLP'),
    ['MLP'],
  )
  const torrent = {
    hash,
    file_stats: ['mkv', 'mp4', 'mka', 'm4a', 'flac'].map((ext, i) => ({
      id: i + 1,
      path: '01' + i + '.' + ext,
      length: 100,
    })),
  }
  const verified = inspect(hit, torrent, initial.torr)!
  assert.equal(verified.albums[0].tracks.length, 5)
  Object.assign(verified.albums[0].tracks.at(-1)!, { reported: false, kbps: 800 })
  assert.equal(releaseCaution(verified), 'low')
  const warning = soundBadge(verified.albums[0].tracks.at(-1)!)!
  assert.ok(!compactTags(verified, warning.label).includes('5.1 CH'))
  assert.equal(
    inspect(
      { ...sample, ...describe('Volna - Ocean') },
      { hash, file_stats: torrent.file_stats.slice(0, 2) },
      initial.torr,
    ),
    null,
  )
})
test('parse tracker tables without following external links and query every specialty tag in parallel', async (ctx) => {
  const rows = parseListings(
    '<tr><td><a href="/torrent/213/album/">Artist - Ocean SACD 5.1</a></td><td class="seeds">47</td><td class="leeches">6</td><td class="size">2.3 GB</td></tr><tr><td><a href="//other/torrent/11/test">bad</a></td></tr>',
  )
  assert.equal(rows.length, 1)
  assert.equal(rows[0].seeders, 47)
  assert.equal(rows[0].leechers, 6)
  const [ru] = parseListings(
    '<tr><td><a href="' +
      link +
      '"></a><a href="/torrent/321/a">Artist - Ocean DTS-HD 5.1</a></td><td>512 МБ</td><td><span class="green">32</span><span class="red">12</span></td></tr>',
    'RuTor',
  )
  assert.equal(ru.size, 512 * 1024 ** 2)
  assert.equal(ru.seeders, 32)
  const calls: URL[] = []
  ctx.mock.method(globalThis, 'fetch', async (url: string) => {
    const u = new URL(url)
    calls.push(u)
    if (u.hostname === '1337x.st')
      return new Response(
        u.pathname.startsWith('/torrent/')
          ? '<a href="' + link + '">magnet</a>'
          : '<tr><td><a href="/torrent/213/album/">Artist - Ocean SACD 5.1</a></td><td class="seeds">47</td></tr>',
      )
    return Response.json([])
  })
  const pending = publicSearch('Ocean', new AbortController().signal, undefined, {
    region: 'global',
    surround: true,
  })
  for (const tag of queries)
    assert.ok(
      calls.some((u) => u.searchParams.get('q') === 'Ocean ' + tag),
      tag,
    )
  for (const host of [
    'solidtorrents.to',
    '1337x.to',
    'torrentgalaxy.to',
    'glodls.to',
    'www.torlock.com',
    'api.knaben.org',
    'rutor.info',
    'apibay.org',
  ])
    assert.ok(
      calls.some((u) => u.hostname === host),
      host,
    )
  const results = await pending
  assert.equal(results.candidates[0].hash, hash)
  assert.equal(results.candidates[0].seeds, 47)
})
