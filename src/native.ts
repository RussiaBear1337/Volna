import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
export const device = registerPlugin<{
  edition(): Promise<{ full: boolean; version: string }>
  copy(options: { text: string }): Promise<void>
  open(options: { url: string }): Promise<void>
  backup(options: { json?: string }): Promise<{ json?: string; cancelled?: boolean } | undefined>
}>('VolnaDevice')
export let isFull = Capacitor.isPluginAvailable('Lossless')
export let version = '1.4.1'
export async function readEdition() {
  if (!Capacitor.isNativePlatform()) return
  try {
    const result = await device.edition()
    if (typeof result?.full === 'boolean') isFull = result.full
    if (result?.version) version = result.version
  } catch {
    /* Older native hosts only advertise the plugin list. */
  }
}
export const converter = registerPlugin<{
  addListener(event: 'progress', cb: (value: { percent: number }) => void): Promise<PluginListenerHandle>
  inspect(options: { url: string; demux: string }): Promise<{
    codec: string
    profile: string
    channels: number
    bits: number
    kbps: number
    hz: number
    duration: number
  }>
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
