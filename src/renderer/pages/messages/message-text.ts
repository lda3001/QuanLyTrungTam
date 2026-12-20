const attachmentLabels: Record<string, string> = {
  image: 'Hình ảnh',
  video: 'Video',
  voice: 'Tin nhắn thoại',
  file: 'Tệp đính kèm',
  gif: 'Ảnh GIF',
  link: 'Liên kết',
  sticker: 'Nhãn dán'
}

export function zaloMessageText(message: {
  deleted: boolean
  content: string | null
  contentType: string
}): string {
  if (message.deleted) return 'Tin nhắn đã thu hồi'
  if (message.contentType === 'sticker') return '[Nhãn dán]'
  const label = attachmentLabels[message.contentType]
  if (label) return message.content ? `[${label}] ${message.content}` : `[${label}]`
  return message.content ?? '[Tin nhắn Zalo]'
}
