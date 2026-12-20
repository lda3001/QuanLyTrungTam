export const ZALO_ATTACHMENT_MAX_MB = 6
export const ZALO_ATTACHMENT_MAX_BYTES = ZALO_ATTACHMENT_MAX_MB * 1024 * 1024
export const ZALO_PHOTO_ACCEPT = '.jpg,.jpeg,.png,.webp,.gif'

export function zaloAttachmentKind(name: string): 'image' | 'gif' | 'video' | 'file' {
  if (/\.(jpe?g|png|webp)$/i.test(name)) return 'image'
  if (/\.gif$/i.test(name)) return 'gif'
  if (/\.mp4$/i.test(name)) return 'video'
  return 'file'
}
