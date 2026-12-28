import { attachOrigin } from './catalog'
import type { Album, Release } from './catalog'
const rows: [string, string, string, number, number, string, number, number, number, number][] = [
  ['Tidal', 'NØRTH', 'FLAC', 24, 96000, 'WEB', 2840, 128, 12, 1434],
  ['Red Shift', 'Mira Vale', 'FLAC', 16, 44100, 'CD-Rip', 986, 96, 8, 426],
  ['Lunar Drift', 'Astral Echo', 'ALAC', 24, 192000, 'WEB', 4620, 84, 6, 2355],
  ['Form', 'Kinetic', 'MP3', 0, 44100, 'WEB', 320, 67, 5, 158],
  ['Blue Hour', 'Ellis Lane', 'WAV', 24, 96000, 'Vinyl-Rip', 4608, 54, 9, 1920],
  ['Solar Echoes', 'Sahara Club', 'FLAC', 24, 192000, 'Vinyl-Rip', 5412, 49, 7, 2591],
  ['Night Drive', 'Daydream FM', 'MP3', 0, 48000, 'WEB', 320, 38, 4, 125],
  ['Afterimage', 'Noah Wells', 'DSD', 1, 2822400, 'SACD', 5645, 36, 6, 2048],
  ['Дискография', 'Fenwood', 'FLAC', 16, 44100, 'CD-Rip', 924, 25, 3, 1218],
]
const titles = [
  ['Undertow', 'High Tide', 'Sea Glass'],
  ['Ember', 'Velvet', 'Echo'],
  ['Moonrise', 'Orbit', 'Gravity'],
  ['Phase', 'Pulse', 'Liquid'],
  ['Azure', 'Late Train', 'Dawn'],
  ['Dunes', 'Solstice', 'Heat'],
  ['Neon Lights', 'Downtown', 'Mirage'],
  ['Silver', 'In Motion', 'Parallel'],
  ['Portal', 'Pines', 'Daylight'],
]
export const demo: Release[] = rows
  .map(([name, artist, codec, bits, hz, source, kbps, seeds, peers, mb], i) => {
    function album(label: string, index: number): Album {
      return {
        name: label,
        artist,
        cover: '/demo/' + index + '.webp',
        tracks: titles[index].map((name, k) => {
          const file = ((index + k) % 3) + '.mp3'
          return {
            name,
            file,
            url: '/demo/' + file,
            bytes: 721964,
            codec: 'MP3',
            hz: 48000,
            kbps: 320,
            duration: 18,
          }
        }),
      }
    }
    return {
      demo: true,
      id: 'demo-' + i,
      title: artist + ' — ' + name,
      artist,
      name,
      codec,
      bits,
      hz,
      source,
      kbps,
      seeds,
      peers,
      size: mb * 2 ** 20,
      date: 24 - i * 2 + '.05.2026',
      tracker: i % 2 ? 'NNM-Club' : 'RuTracker',
      albums: i === 8 ? [album('Evergreen', 8), album('Dunes', 5), album('Nocturne', 4)] : [album(name, i)],
    }
  })
  .map(attachOrigin)
