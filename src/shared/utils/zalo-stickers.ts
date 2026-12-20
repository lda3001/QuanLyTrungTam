export function zaloStickerId(value: unknown): number | undefined {
  let data = value
  if (typeof data === 'string' && /^\d{1,16}$/.test(data)) data = Number(data)
  if (typeof data === 'number' && Number.isSafeInteger(data) && data > 0) return data
  return undefined
}

export function zaloMessageStickerId(content: unknown): number | undefined {
  let value = content
  if (typeof value === 'string' && value.length <= 4096) {
    try {
      value = JSON.parse(value)
    } catch {
      return undefined
    }
  }
  if (!value || typeof value !== 'object') return zaloStickerId(value)
  const data = value as Record<string, unknown>
  return zaloStickerId(data.stickerId ?? data.sticker_id ?? data.id)
}
export const ZALO_DEFAULT_STICKER_CATEGORY = 11901
export const ZALO_STICKER_KEYWORD_MAX = 80
