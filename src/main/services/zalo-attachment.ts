import { imageSize } from 'image-size'
import {
  ZALO_ATTACHMENT_MAX_BYTES,
  ZALO_ATTACHMENT_MAX_MB,
  zaloAttachmentKind
} from '@shared/utils/zalo-attachment'
import type { ZaloAttachmentInput } from '@shared/types/zalo-chat'
import { AppError } from '../utils/errors'

const MAX_BASE64_LENGTH = Math.ceil(ZALO_ATTACHMENT_MAX_BYTES / 3) * 4

export function decodeZaloAttachment(attachment: ZaloAttachmentInput) {
  const name = typeof attachment?.name === 'string' ? attachment.name.trim() : ''
  if (
    !/^.+\.[a-z0-9]{1,16}$/iu.test(name) ||
    name.length > 255 ||
    /[\\/:*?"<>|\p{Cc}]/u.test(name)
  ) {
    throw AppError.validation('Tên tệp không hợp lệ. Hãy chọn tệp có phần mở rộng.')
  }
  const encoded = attachment.base64
  if (typeof encoded !== 'string' || !encoded || encoded.length > MAX_BASE64_LENGTH) {
    throw AppError.validation(`Chọn tệp có dung lượng từ 1 byte đến ${ZALO_ATTACHMENT_MAX_MB} MB.`)
  }
  const data = Buffer.from(encoded, 'base64')
  if (
    data.toString('base64') !== encoded ||
    !data.length ||
    data.length > ZALO_ATTACHMENT_MAX_BYTES
  ) {
    throw AppError.validation('Dữ liệu tệp đính kèm không hợp lệ.')
  }

  const kind = zaloAttachmentKind(name)
  const metadata: { totalSize: number; width?: number; height?: number } = {
    totalSize: data.length
  }
  if (kind === 'image' || kind === 'gif') {
    const extension = name.split('.').at(-1)!.toLowerCase()
    const expected = extension === 'jpeg' ? 'jpg' : extension
    try {
      const { type, width, height } = imageSize(data)
      if (type !== expected || !width || !height) throw new Error('Invalid image format')
      Object.assign(metadata, { width, height })
    } catch {
      throw AppError.validation('Ảnh bị lỗi hoặc định dạng ảnh không khớp với tên tệp.')
    }
  }
  const filename = name.replace(/\.[a-z0-9]+$/i, (suffix) =>
    suffix.toLowerCase()
  ) as `${string}.${string}`
  return { source: { data, filename, metadata }, kind, name }
}
