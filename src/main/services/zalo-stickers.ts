import type { API } from 'zca-js'
import type { ZaloSticker, ZaloStickerQuery, ZaloStickerReference } from '@shared/types/zalo-chat'
import {
  ZALO_DEFAULT_STICKER_CATEGORY,
  ZALO_STICKER_KEYWORD_MAX,
  zaloStickerId
} from '@shared/utils/zalo-stickers'
import { AppError } from '../utils/errors'
import { zaloImageData } from './zalo-cdn-image'

const CATALOG_LIMIT = 24
const MAX_STICKER_IMAGE_BYTES = 256 * 1024

export function readStickerQuery(input: ZaloStickerQuery) {
  const keyword = typeof input.keyword === 'string' ? input.keyword.trim() : ''
  if (keyword.length > ZALO_STICKER_KEYWORD_MAX) {
    throw AppError.validation('Từ khóa tìm nhãn dán quá dài.')
  }
  if (input.ids === undefined) return { keyword }
  const values =
    typeof input.ids === 'string' && input.ids.length <= 850 ? input.ids.split(',') : []
  const ids = values.map(zaloStickerId)
  if (!ids.length || ids.length > 50 || ids.some((id) => id === undefined)) {
    throw AppError.validation('Danh sách mã nhãn dán không hợp lệ.')
  }
  return { ids: [...new Set(ids as number[])], keyword: '' }
}

export function validateSticker(sticker: ZaloStickerReference): ZaloStickerReference {
  if (
    !Number.isSafeInteger(sticker?.id) ||
    sticker.id <= 0 ||
    !Number.isSafeInteger(sticker.catId) ||
    sticker.catId < 0 ||
    !Number.isSafeInteger(sticker.type) ||
    sticker.type <= 0
  ) {
    throw AppError.validation('Nhãn dán Zalo không hợp lệ.')
  }
  return { id: sticker.id, catId: sticker.catId, type: sticker.type }
}

function stickerRows(payload: unknown): Record<string, unknown>[] {
  const wrapped = payload as { data?: unknown; stickers?: unknown } | null
  const rows = Array.isArray(payload) ? payload : (wrapped?.stickers ?? wrapped?.data)
  return Array.isArray(rows) ? rows.filter((row) => row && typeof row === 'object') : []
}

export async function stickerPreviews(payload: unknown, ids?: number[]): Promise<ZaloSticker[]> {
  const unique = new Map<number, { sticker: ZaloSticker; thumbnail?: unknown; webp?: unknown }>()
  const requested = ids && new Set(ids)
  for (const row of stickerRows(payload)) {
    const id = zaloStickerId(row.id ?? row.sticker_id)
    if (!id || unique.has(id) || (requested && !requested.has(id))) continue
    const catId = zaloStickerId(row.cateId ?? row.catId ?? row.cate_id) ?? 0
    const type = zaloStickerId(row.type) ?? 7
    const label =
      typeof row.text === 'string' ? row.text.trim().slice(0, 80) || undefined : undefined
    unique.set(id, {
      sticker: { id, catId, type, label },
      thumbnail: row.stickerUrl,
      webp: row.stickerWebpUrl
    })
    if (unique.size >= (ids?.length ?? CATALOG_LIMIT)) break
  }
  return Promise.all(
    [...unique.values()].map(async ({ sticker, thumbnail, webp }) => ({
      ...sticker,
      image:
        (await zaloImageData(thumbnail, MAX_STICKER_IMAGE_BYTES)) ??
        (await zaloImageData(webp, MAX_STICKER_IMAGE_BYTES))
    }))
  )
}

export async function directStickerPreviews(
  api: API,
  options: ReturnType<typeof readStickerQuery>
): Promise<ZaloSticker[]> {
  if (options.ids) return stickerPreviews(await api.getStickersDetail(options.ids), options.ids)
  if (!options.keyword) {
    return stickerPreviews(await api.getStickerCategoryDetail(ZALO_DEFAULT_STICKER_CATEGORY))
  }
  const matches = stickerRows(await api.searchSticker(options.keyword, CATALOG_LIMIT))
  const ids = [
    ...new Set(
      matches
        .map((row) => zaloStickerId(row.sticker_id ?? row.id))
        .filter((id): id is number => id !== undefined)
    )
  ].slice(0, CATALOG_LIMIT)
  if (!ids.length) return []
  const details = stickerRows(await api.getStickersDetail(ids))
  const byId = new Map(
    details.map((detail) => [zaloStickerId(detail.id ?? detail.sticker_id), detail])
  )
  return stickerPreviews(
    matches.map((row) => byId.get(zaloStickerId(row.sticker_id ?? row.id)) ?? row),
    ids
  )
}
