import { Capacitor, CapacitorHttp } from '@capacitor/core'

export const native = Capacitor.getPlatform() === 'android'

// A native read timeout restarts on each chunk. Bound the total wait as well.
export async function request<T>(
  url: string,
  signal: AbortSignal,
  headers: Record<string, string> = {},
  data?: object,
  binary = false,
  timeout = 20000,
  text = false,
): Promise<T> {
  signal.throwIfAborted()
  const controller = new AbortController()
  const method = data ? 'POST' : 'GET'
  const fields = data ? { ...headers, 'Content-Type': 'application/json' } : headers
  async function send(): Promise<T> {
    if (native) {
      const response = await CapacitorHttp.request({
        url,
        method,
        headers: fields,
        data,
        connectTimeout: Math.min(timeout, 8000),
        readTimeout: timeout,
        responseType: binary ? 'arraybuffer' : text ? 'text' : 'json',
      })
      if (response.status < 200 || response.status >= 300) throw Error('HTTP ' + response.status)
      return response.data as T
    }
    const res = await fetch(url, {
      headers: fields,
      method,
      signal: controller.signal,
      body: data ? JSON.stringify(data) : undefined,
    })
    if (!res.ok) throw Error('HTTP ' + res.status)
    if (text) return (await res.text()) as T
    if (!binary) return await res.json()
    const bytes = new Uint8Array(await res.arrayBuffer())
    let str = ''
    for (let i = 0; i < bytes.length; i += 8192) str += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return btoa(str) as T
  }
  let cancel!: () => void
  const stop = new Promise<never>((_, reject) => {
    cancel = () => {
      controller.abort()
      reject(signal.reason ?? new Error('Время ожидания истекло'))
    }
  })
  const timer = setTimeout(cancel, timeout)
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await Promise.race([send(), stop])
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', cancel)
  }
}
