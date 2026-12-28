import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
export const device = registerPlugin<{
  copy(options: { text: string }): Promise<void>
  open(options: { url: string }): Promise<void>
  backup(options: { json?: string }): Promise<{ json?: string; cancelled?: boolean } | undefined>
}>('VolnaDevice')
export const isFull = Capacitor.isPluginAvailable('Lossless')
export const converter = registerPlugin<{
  addListener(event: 'progress', cb: (value: { percent: number }) => void): Promise<PluginListenerHandle>
  convert(options: {
    url: string
    local?: string
    name: string
    cover: string
    bytes: number
  }): Promise<{ uri: string }>
}>('Lossless')
export type Receiver = { id: string; name: string }
export const casting = registerPlugin<{
  discover(): Promise<{ devices: Receiver[] }>
  send(options: {
    mode: 'url' | 'google' | 'dlna'
    id?: string
    url: string
    local?: string
    bytes: number
    mime: string
    cover: string
    artist: string
    album: string
    title: string
    position: number
  }): Promise<{ name?: string; url?: string }>
  control(options: { action: 'Play' | 'Pause' | 'Stop' }): Promise<void>
  addListener(event: 'ended', cb: () => void): Promise<PluginListenerHandle>
}>('VolnaCast')
export async function copyText(text: string) {
  if (Capacitor.isNativePlatform()) await device.copy({ text })
  else await navigator.clipboard.writeText(text)
}
