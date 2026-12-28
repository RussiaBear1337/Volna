import test from 'node:test'
import assert from 'node:assert/strict'
import { safeTitle, describe, inspect } from '../src/catalog'
import { combinePublic } from '../src/publicSearch'
import { candidate, initial } from '../src/api'
import { isRunning, transferFiles, type Transfer } from '../src/transfers'
import { readFile } from 'node:fs/promises'

test('reject software on public and private feeds, including normalized variants and aliases', () => {
  const hash = '1'.repeat(40)
  const link = 'magnet:?xt=urn:btih:' + hash
  const valid = { info_hash: hash, name: 'Wave - Sample 5.1 FLAC', seeders: 100 }
  for (const text of [
    '4K YouTube',
    '4k.Youtube',
    'MEDIA_Studio',
    'converter',
    'CRACK',
    'RePack',
    're-pack',
    'portable',
    'x64',
    'x86',
    'setup',
    'Installer',
    'archive.exe',
    'mac.dmg',
    'ｘ６４',
  ]) {
    const name = 'Volna - ' + text + ' FLAC 24-bit'
    assert.equal(safeTitle(name), false, name)
    assert.equal(candidate({ Title: name, MagnetUri: link }, initial), null)
    assert.deepEqual(combinePublic([{ source: 'Test', rows: [valid, { ...valid, name, seeders: 1 }] }]), [])
  }
  assert.ok(safeTitle('Studio Waves 4K • FLAC 24-bit'))
  assert.ok(safeTitle('Cracker - Songs WEB'))
  assert.ok(safeTitle('Live Concert Blu-ray Audio 5.1'))
  // A track name is not a software release.
  const hit = { ...describe(valid.name), link, tracker: 'Test', date: '', seeds: 1, peers: 1, size: 100 }
  assert.ok(
    inspect(
      hit,
      {
        hash,
        file_stats: [
          { id: 1, path: '01. Portable.flac', length: 50 },
          { id: 2, path: '02. Echo.flac', length: 50 },
        ],
      },
      initial.torr,
    ),
  )
})
test('completed file identities remain stable after cancelling a batch', () => {
  assert.deepEqual(transferFiles(['track:27', 'track:51'], ['content://media/1']), {
    'track:27': 'content://media/1',
  })
  assert.equal(isRunning(undefined), false)
  for (const phase of ['waiting', 'preload', 'download', 'local', 'encode', 'saving'])
    assert.ok(isRunning({ phase } as Transfer))
  for (const phase of ['done', 'error', 'cancelled']) assert.equal(isRunning({ phase } as Transfer), false)
})
test('Full encodes only the original six channels and Lite has no FFmpeg imports', async () => {
  const root = 'android/app/src/'
  const full = await readFile(root + 'full/java/com/volna/music/MkvExport.java', 'utf8')
  for (const field of ['"-vn"', '"0:a:0"', '"pcm_s24le"', 'MediaStore.Downloads', '"-threads"'])
    assert.ok(full.includes(field))
  assert.doesNotMatch(full, /"-ac"|"-ar"|"-vf"|"-c:v"|Bitmap|\\.jpg/)
  assert.doesNotMatch(
    await readFile(root + 'lite/java/com/volna/music/MkvExport.java', 'utf8'),
    /import .*ffmpegkit/,
  )
  const manifest = await readFile(root + 'main/AndroidManifest.xml', 'utf8')
  assert.match(manifest, /android:hardwareAccelerated="true"/)
  assert.match(manifest, /android:foregroundServiceType="dataSync"/)
})
