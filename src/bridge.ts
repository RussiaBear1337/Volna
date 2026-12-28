import { registerPlugin } from '@capacitor/core'
import type { Album, Quality } from './catalog'

export interface Status extends Partial<Quality> {
  index: number
  playing: boolean
  loading: boolean
  position: number
  error: string
  token: string
  album?: Album
}
export type Action = 'play' | 'pause' | 'prev' | 'next' | 'seek' | 'volume' | 'stop'
export const service = registerPlugin<{
  ensureLocalServer(): Promise<void>
  storage(): Promise<{ legacy: boolean }>
  publish(x: { temp: string; title: string; file: string; bytes: number }): Promise<{ uri: string }>
  available(x: { uris: string[] }): Promise<{ uris: string[] }>
  tap(): Promise<void>
  loadQueue(x: { album: Album; index: number; token: string; volume: number; offset: number }): Promise<void>
  read(x: { url: string; offset: number }): Promise<{ base64: string }>
  command(x: { action: Action; value?: number }): Promise<void>
  status(x: { token: string }): Promise<Status>
}>('VolnaAudio')
