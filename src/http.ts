import { Capacitor, CapacitorHttp } from '@capacitor/core'

export const native = Capacitor.getPlatform() === 'android'

export async function request<T>(
  url: string,
  signal: AbortSignal,
  headers: Record<string, string> = {},
  data?: object,
  binary = false,
  timeout = 20000,
): Promise<T> {
  signal.throwIfAborted()
  const method = data ? 'POST' : 'GET'
  if (data) headers['Content-Type'] = 'application/json'
  if (native) {
    const response = await CapacitorHttp.request({
      url,
      method,
      headers,
      data,
      connectTimeout: 8000,
      readTimeout: timeout,
      responseType: binary ? 'arraybuffer' : 'json',
    })
    signal.throwIfAborted()
    if (response.status < 200 || response.status >= 300) throw Error('HTTP ' + response.status)
    return response.data as T
  }
  const controller = new AbortController()
  const relay = () => controller.abort()
  const timer = setTimeout(relay, timeout)
  signal.addEventListener('abort', relay)
  try {
    const res = await fetch(url, {
      headers,
      method,
      signal: controller.signal,
      body: data ? JSON.stringify(data) : undefined,
    })
    if (!res.ok) throw Error('HTTP ' + res.status)
    if (!binary) return await res.json()
    const bytes = new Uint8Array(await res.arrayBuffer())
    let str = ''
    for (let i = 0; i < bytes.length; i += 8192) str += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(str) as T
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', relay)
  }
}
