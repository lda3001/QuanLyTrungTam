const IMAGE_RESPONSE_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif'
])
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function imageContentType(bytes: Buffer): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png'
  const gif = bytes.toString('ascii', 0, 6)
  if (gif === 'GIF87a' || gif === 'GIF89a') return 'image/gif'
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp'
  }
  const brand = bytes.toString('ascii', 8, 12)
  if (bytes.toString('ascii', 4, 8) === 'ftyp' && (brand === 'avif' || brand === 'avis')) {
    return 'image/avif'
  }
  return undefined
}

export async function fetchImageData(url: URL, maxBytes: number): Promise<string | undefined> {
  try {
    const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(4500) })
    const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
    if (
      !response.ok ||
      !type ||
      !IMAGE_RESPONSE_TYPES.has(type) ||
      !response.body ||
      Number(response.headers.get('content-length')) > maxBytes
    ) {
      await response.body?.cancel()
      return undefined
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.length
        if (size > maxBytes) {
          await reader.cancel()
          return undefined
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock()
    }
    const bytes = Buffer.concat(chunks, size)
    const actualType = imageContentType(bytes)
    return actualType ? `data:${actualType};base64,${bytes.toString('base64')}` : undefined
  } catch {
    return undefined
  }
}
