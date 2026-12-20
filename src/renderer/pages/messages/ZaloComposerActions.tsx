import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  CloseOutlined,
  PaperClipOutlined,
  PictureOutlined,
  SmileOutlined,
  TagsOutlined
} from '@ant-design/icons'
import { Alert, Button, Flex, Segmented, Typography } from 'antd'
import {
  ZALO_ATTACHMENT_MAX_BYTES,
  ZALO_ATTACHMENT_MAX_MB,
  ZALO_PHOTO_ACCEPT,
  zaloAttachmentKind
} from '@shared/utils/zalo-attachment'

const emojis = [
  '😀',
  '😄',
  '😊',
  '😂',
  '🤣',
  '😍',
  '🥰',
  '😎',
  '🤔',
  '😅',
  '😢',
  '😮',
  '🙈',
  '🙏',
  '👍',
  '👏',
  '🙌',
  '👋',
  '💪',
  '❤️',
  '💙',
  '💯',
  '✅',
  '⭐',
  '✨',
  '🎉',
  '🎂',
  '🎁',
  '🌷',
  '📚',
  '📝',
  '📌'
]

export function ZaloComposerActions({
  file,
  allowAttachments,
  disabled,
  keepDraft,
  stickerCatalog,
  textInput,
  sendButton,
  extraActions,
  onSelectFile,
  onEmoji
}: {
  file?: File
  allowAttachments: boolean
  disabled: boolean
  keepDraft: boolean
  stickerCatalog: (visible: boolean, close: () => void) => ReactNode
  textInput: ReactNode
  sendButton: ReactNode
  extraActions?: ReactNode
  onSelectFile: (file?: File) => void
  onEmoji: (emoji: string) => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const imageInput = useRef<HTMLInputElement>(null)
  const pickerTools = useRef<HTMLSpanElement>(null)
  const pickerPanel = useRef<HTMLDivElement>(null)
  const [picker, setPicker] = useState<'emoji' | 'sticker' | null>(null)
  const [fileError, setFileError] = useState('')
  const [preview, setPreview] = useState<string>()

  useEffect(() => {
    if (file && ['image', 'gif'].includes(zaloAttachmentKind(file.name))) {
      const url = URL.createObjectURL(file)
      setPreview(url)
      return () => URL.revokeObjectURL(url)
    }
    setPreview(undefined)
    return undefined
  }, [file])

  useEffect(() => {
    if (!picker || disabled) return
    const closeOutside = (event: PointerEvent) => {
      const target = event.target
      if (
        target instanceof Node &&
        !pickerTools.current?.contains(target) &&
        !pickerPanel.current?.contains(target)
      ) {
        setPicker(null)
      }
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [picker, disabled])

  const select = (input: HTMLInputElement) => {
    const chosen = input.files?.[0]
    input.value = ''
    if (!chosen) return
    if (!chosen.size || chosen.size > ZALO_ATTACHMENT_MAX_BYTES) {
      onSelectFile()
      setFileError(`Chọn một tệp có dung lượng từ 1 byte đến ${ZALO_ATTACHMENT_MAX_MB} MB.`)
      return
    }
    setFileError('')
    onSelectFile(chosen)
  }
  const closePicker = () => setPicker(null)
  const togglePicker = (next: 'emoji' | 'sticker') => setPicker(picker === next ? null : next)

  return (
    <Flex vertical gap={8} className="message-composer-content">
      {fileError && (
        <Alert
          type="warning"
          showIcon
          message={fileError}
          closable
          onClose={() => setFileError('')}
        />
      )}
      {file && (
        <Flex align="center" gap={8} className="message-attachment-preview">
          {preview ? <img src={preview} alt="Ảnh đang chọn" /> : <PaperClipOutlined />}
          <Flex vertical className="message-attachment-name">
            <Typography.Text ellipsis title={file.name}>
              {file.name}
            </Typography.Text>
            {keepDraft && (
              <Typography.Text type="secondary">
                Tệp được gửi riêng. Lời nhắn vẫn ở ô soạn.
              </Typography.Text>
            )}
          </Flex>
          <Button
            type="text"
            htmlType="button"
            icon={<CloseOutlined />}
            aria-label="Bỏ tệp đính kèm"
            disabled={disabled}
            onClick={() => {
              setFileError('')
              onSelectFile()
            }}
          />
        </Flex>
      )}
      <div className="message-composer-row">
        {textInput}
        <Flex align="center" gap={2} className="message-composer-tools">
          {allowAttachments && (
            <>
              <input
                ref={fileInput}
                type="file"
                hidden
                onChange={(event) => select(event.currentTarget)}
              />
              <input
                ref={imageInput}
                type="file"
                accept={ZALO_PHOTO_ACCEPT}
                hidden
                onChange={(event) => select(event.currentTarget)}
              />
              <Button
                type="text"
                htmlType="button"
                icon={<PictureOutlined />}
                aria-label="Chọn ảnh"
                title="Chọn ảnh"
                disabled={disabled}
                onClick={() => imageInput.current?.click()}
              />
              <Button
                type="text"
                htmlType="button"
                icon={<PaperClipOutlined />}
                aria-label="Đính kèm tệp"
                title={`Đính kèm tệp (tối đa ${ZALO_ATTACHMENT_MAX_MB} MB)`}
                disabled={disabled}
                onClick={() => fileInput.current?.click()}
              />
            </>
          )}
          <span className="message-composer-picker-tools" ref={pickerTools}>
            <Button
              type="text"
              htmlType="button"
              icon={<SmileOutlined />}
              aria-label="Chọn emoji"
              title="Emoji"
              aria-expanded={picker === 'emoji' && !disabled}
              disabled={disabled}
              onClick={() => togglePicker('emoji')}
            />
            <Button
              type="text"
              htmlType="button"
              icon={<TagsOutlined />}
              aria-label="Chọn nhãn dán"
              title="Nhãn dán"
              aria-expanded={picker === 'sticker' && !disabled}
              disabled={disabled}
              onClick={() => togglePicker('sticker')}
            />
          </span>
          {extraActions}
        </Flex>
        {sendButton}
      </div>
      <div
        ref={pickerPanel}
        className="message-reaction-panel"
        role="dialog"
        aria-label="Emoji và nhãn dán"
        hidden={picker === null || disabled}
      >
        <Flex
          vertical
          gap={10}
          className="message-reaction-picker"
          onKeyDown={(event) => {
            if (event.key === 'Escape') closePicker()
            if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
              event.preventDefault()
            }
          }}
        >
          <Segmented
            block
            value={picker ?? 'emoji'}
            aria-label="Loại biểu tượng"
            onChange={setPicker}
            options={[
              { label: 'Emoji', value: 'emoji' },
              { label: 'Nhãn dán', value: 'sticker' }
            ]}
          />
          <div hidden={picker === 'sticker'}>
            <div className="message-emoji-picker" role="group" aria-label="Emoji">
              {emojis.map((emoji) => (
                <Button
                  key={emoji}
                  type="text"
                  htmlType="button"
                  aria-label={`Chèn ${emoji}`}
                  onClick={() => {
                    closePicker()
                    onEmoji(emoji)
                  }}
                >
                  {emoji}
                </Button>
              ))}
            </div>
          </div>
          <div hidden={picker !== 'sticker'}>
            {stickerCatalog(picker === 'sticker' && !disabled, closePicker)}
          </div>
        </Flex>
      </div>
    </Flex>
  )
}
