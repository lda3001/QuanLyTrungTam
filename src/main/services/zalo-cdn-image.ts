import { fetchImageData } from '../utils/image-data'

const imageCache = new Map<string, { value: Promise<string | undefined>; expiresAt: number }>()
const ZALO_DOMAINS = ['zadn.vn', 'zalo.me', 'zaloapp.com', 'zdn.vn']
const MAX_IMAGE_BYTES = 1024 * 1024

function imageUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string' || value.length > 4096) return undefined
  const url = URL.parse(value)
  if (
    !url ||
    url.username ||
    url.password ||
    url.port ||
    !['http:', 'https:'].includes(url.protocol)
  ) {
    return undefined
  }
  if (
    !ZALO_DOMAINS.some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain))
  ) {
    return undefined
  }
  url.protocol = 'https:'
  url.hash = ''
  return url
}

export function zaloImageData(
  value: unknown,
  maxBytes = MAX_IMAGE_BYTES
): Promise<string | undefined> {
  const url = imageUrl(value)
  if (!url) return Promise.resolve(undefined)
  const key = `${url.href}:${maxBytes}`
  const existing = imageCache.get(key)
  const now = Date.now()
  if (existing && existing.expiresAt > now) return existing.value
  if (imageCache.size >= 24) imageCache.delete(imageCache.keys().next().value!)
  const entry = { value: fetchImageData(url, maxBytes), expiresAt: now + 5 * 60_000 }
  imageCache.set(key, entry)
  void entry.value.then((image) => {
    if (!image && imageCache.get(key) === entry) imageCache.delete(key)
  })
  return entry.value
}
