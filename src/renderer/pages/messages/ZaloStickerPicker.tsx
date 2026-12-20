import { useState } from 'react'
import { TagsOutlined } from '@ant-design/icons'
import { Alert, Button, Empty, Flex, Input, Spin } from 'antd'
import { useQuery } from '@tanstack/react-query'
import type { ZaloRecipient, ZaloStickerReference } from '@shared/types/zalo-chat'
import { ZALO_STICKER_KEYWORD_MAX } from '@shared/utils/zalo-stickers'
import { useDebounce } from '@/hooks/useDebounce'
import { api, call } from '@/services/ipc-client'

const suggestions = [
  { label: 'Phổ biến', keyword: '' },
  { label: 'Vui vẻ', keyword: 'vui vẻ' },
  { label: 'Cảm ơn', keyword: 'cảm ơn' },
  { label: 'Yêu thương', keyword: 'yêu thương' },
  { label: 'Xin chào', keyword: 'xin chào' },
  { label: 'Chúc mừng', keyword: 'chúc mừng' }
]

export function ZaloStickerCatalog({
  userId,
  studentId,
  recipient,
  contactId,
  visible,
  blockedStickerId,
  onSelect
}: {
  userId?: number
  studentId: number
  recipient: ZaloRecipient
  contactId: string
  visible: boolean
  blockedStickerId?: number
  onSelect: (sticker: ZaloStickerReference) => void
}) {
  const [keyword, setKeyword] = useState('')
  const search = useDebounce(keyword.trim(), 250)
  const catalog = useQuery({
    queryKey: ['student-zalo-stickers', userId, studentId, recipient, contactId, 'catalog', search],
    queryFn: () =>
      call(api().students.zaloStickers(studentId, recipient, { contactId, keyword: search })),
    enabled: visible,
    staleTime: 5 * 60_000,
    gcTime: 60_000,
    retry: false
  })
  const loading = keyword.trim() !== search || catalog.isLoading
  return (
    <Flex vertical gap={8} className="message-sticker-picker">
      <Input
        allowClear
        aria-label="Tìm nhãn dán"
        placeholder="Tìm nhãn dán"
        value={keyword}
        maxLength={ZALO_STICKER_KEYWORD_MAX}
        onChange={(event) => setKeyword(event.target.value)}
      />
      <Flex wrap gap={4}>
        {suggestions.map((item) => (
          <Button
            key={item.label}
            type={keyword === item.keyword ? 'primary' : 'default'}
            size="small"
            onClick={() => setKeyword(item.keyword)}
          >
            {item.label}
          </Button>
        ))}
      </Flex>
      {loading ? (
        <Flex justify="center" className="message-sticker-feedback">
          <Spin size="small" />
        </Flex>
      ) : catalog.isError ? (
        <Alert
          type="warning"
          message={catalog.error.message}
          action={
            <Button size="small" onClick={() => void catalog.refetch()}>
              Thử lại
            </Button>
          }
        />
      ) : catalog.data?.length ? (
        <div className="message-sticker-grid" role="group" aria-label="Kết quả nhãn dán">
          {catalog.data.map(({ id, catId, type, label, image }) => (
            <Button
              key={id}
              type="text"
              disabled={blockedStickerId === id}
              title={blockedStickerId === id ? 'Kiểm tra lịch sử trước khi gửi lại' : label}
              aria-label={`Gửi nhãn dán ${label || id}`}
              onClick={() => onSelect({ id, catId, type })}
            >
              {image ? <img src={image} alt="" loading="lazy" /> : <TagsOutlined />}
            </Button>
          ))}
        </div>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Không tìm thấy nhãn dán" />
      )}
    </Flex>
  )
}
