import { Fragment, useLayoutEffect, useRef, useState } from 'react'
import { SendOutlined, UpOutlined } from '@ant-design/icons'
import { Alert, Button, Empty, Flex, Input, Spin } from 'antd'
import type { TextAreaRef } from 'antd/es/input/TextArea'
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query'
import { ErrorCode } from '@shared/types/common'
import { PERMISSIONS } from '@shared/constants/permissions'
import type {
  ZaloAttachmentInput,
  ZaloChatMessage,
  ZaloChatTarget,
  ZaloRecipient,
  ZaloSticker,
  ZaloStickerReference
} from '@shared/types/zalo-chat'
import { zaloAttachmentKind } from '@shared/utils/zalo-attachment'
import { zaloMessageStickerId } from '@shared/utils/zalo-stickers'
import { api, ApiError, call } from '@/services/ipc-client'
import { usePermission } from '@/hooks/usePermission'
import { useAuthStore } from '@/store/auth.store'
import { dayjs, formatDateTime } from '@/utils/format'
import { MessageAvatar } from './MessageAvatar'
import { zaloMessageText } from './message-text'
import { ZaloComposerActions } from './ZaloComposerActions'
import { ZaloStickerCatalog } from './ZaloStickerPicker'
import { TuitionNoticeButton } from './TuitionNoticeButton'

function readAttachment(file: File): Promise<ZaloAttachmentInput> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    const failed = () => reject(new Error('Không đọc được tệp. Hãy chọn lại tệp đính kèm.'))
    reader.onerror = reader.onabort = failed
    reader.onload = () => {
      const base64 = typeof reader.result === 'string' ? reader.result.split(',', 2)[1] : undefined
      if (base64) resolve({ name: file.name, base64 })
      else failed()
    }
    reader.readAsDataURL(file)
  })
}

type MessageDraft = { content: string; file?: File; sticker?: ZaloStickerReference }

function messageStickerId(message: ZaloChatMessage) {
  if (!message.deleted && message.contentType === 'sticker')
    return zaloMessageStickerId(message.content)
  return undefined
}

function MessageBubble({
  message,
  contactName,
  contactAvatar,
  startsGroup,
  sticker
}: {
  message: ZaloChatMessage
  contactName: string
  contactAvatar?: string
  startsGroup: boolean
  sticker?: ZaloSticker
}) {
  const sender = message.senderName || contactName
  const time = dayjs(message.sentAt)
  const showIdentity = !message.outgoing && startsGroup

  return (
    <div
      className="message-bubble-row"
      data-outgoing={message.outgoing}
      data-group-start={startsGroup}
    >
      {!message.outgoing && (
        <div className="message-bubble-avatar" aria-hidden>
          {showIdentity && <MessageAvatar name={sender} avatar={contactAvatar} size={30} />}
        </div>
      )}
      <div className="message-bubble-stack">
        {showIdentity && <span className="message-bubble-sender">{sender}</span>}
        {sticker?.image ? (
          <img
            className="message-sticker-bubble"
            src={sticker.image}
            alt={sticker.label || 'Nhãn dán Zalo'}
          />
        ) : (
          <div className="message-bubble-content" data-recalled={message.deleted}>
            {zaloMessageText(message)}
          </div>
        )}
        {time.isValid() && (
          <time
            className="message-bubble-time"
            dateTime={message.sentAt}
            title={formatDateTime(time.valueOf())}
          >
            {time.format('HH:mm')}
          </time>
        )}
      </div>
    </div>
  )
}

type ThreadProps = {
  studentId: number
  recipient: ZaloRecipient
  userId: number | undefined
  target: ZaloChatTarget
  targetError: Error | null
  canSend: boolean
  contactName: string
  contactAvatar?: string
  refreshTarget: () => Promise<ZaloChatTarget | undefined>
  setConversation: (id: string) => void
}

function StudentZaloThread({
  studentId,
  recipient,
  userId,
  target,
  targetError,
  canSend,
  contactName,
  contactAvatar,
  refreshTarget,
  setConversation
}: ThreadProps) {
  const queryClient = useQueryClient()
  const { can } = usePermission()
  const [draft, setDraft] = useState('')
  const [file, setFile] = useState<File>()
  const [page, setPage] = useState(1)
  const input = useRef<TextAreaRef>(null)
  const scrollArea = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const historyKey = ['student-zalo-history', userId, studentId, recipient] as const
  const historyOptions = (conversationId: string | null, historyPage: number) => ({
    queryKey: [...historyKey, conversationId, historyPage],
    queryFn: () =>
      call(api().students.zaloHistory(studentId, recipient, conversationId!, historyPage)),
    retry: false
  })
  const historyQuery = useQuery({
    ...historyOptions(target.conversationId, page),
    enabled: !!target.conversationId,
    gcTime: 0,
    refetchOnWindowFocus: true,
    refetchInterval: page === 1 ? 10_000 : false
  })
  const checkHistory = useMutation({
    mutationFn: async () => {
      const conversationId = target.conversationId ?? (await refreshTarget())?.conversationId
      if (!conversationId) throw new Error('Chưa có lịch sử trong Message. Hãy kiểm tra trên Zalo.')
      followLatest.current = true
      setPage(1)
      await queryClient.fetchQuery(historyOptions(conversationId, 1))
    }
  })
  const send = useMutation({
    retry: false,
    onMutate: () => checkHistory.reset(),
    mutationFn: async ({ content, file, sticker }: MessageDraft) =>
      call(
        api().students.zaloSend(studentId, recipient, {
          contactId: target.contactId,
          conversationId: target.conversationId,
          content,
          attachment: file ? await readAttachment(file) : undefined,
          sticker
        })
      ),
    onSuccess: (conversationId, submitted) => {
      if (!submitted.sticker) {
        if (!submitted.file || submitted.content) setDraft('')
        setFile(undefined)
      }
      setConversation(conversationId)
      followLatest.current = true
      setPage(1)
      void queryClient.invalidateQueries({ queryKey: historyKey })
      void queryClient.invalidateQueries({ queryKey: ['zalo-inbox'] })
    },
    onError: () => {
      followLatest.current = true
      setPage(1)
      if (!target.conversationId) void refreshTarget()
      void queryClient.invalidateQueries({ queryKey: historyKey })
      void queryClient.invalidateQueries({ queryKey: ['zalo-inbox'] })
    }
  })
  const unconfirmed =
    send.error instanceof ApiError && send.error.code === ErrorCode.ZALO_SEND_UNCONFIRMED
  const keepDraft = !!file && zaloAttachmentKind(file.name) !== 'image'
  const content = keepDraft ? '' : draft.trim()
  const previousFile = send.variables?.file
  const blockedStickerId =
    unconfirmed && !checkHistory.isSuccess ? send.variables?.sticker?.id : undefined
  const retrying =
    unconfirmed &&
    !send.variables?.sticker &&
    send.variables?.content === content &&
    previousFile?.name === file?.name &&
    previousFile?.size === file?.size &&
    previousFile?.lastModified === file?.lastModified
  const insertEmoji = (emoji: string) => {
    const textArea = input.current?.resizableTextArea?.textArea
    const start = textArea?.selectionStart ?? draft.length
    const end = textArea?.selectionEnd ?? start
    setDraft(draft.slice(0, start) + emoji + draft.slice(end))
    requestAnimationFrame(() => {
      textArea?.focus()
      textArea?.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }
  const sendDisabled =
    !canSend ||
    (!content && !file) ||
    historyQuery.isError ||
    !!targetError ||
    checkHistory.isPending ||
    (retrying && !checkHistory.isSuccess)

  const messages = historyQuery.data?.messages
  const today = dayjs()
  const stickerIds = [...new Set(messages?.map(messageStickerId).filter((id) => id !== undefined))]
    .sort((a, b) => a - b)
    .join(',')
  const stickerHistory = useQuery({
    queryKey: [
      'student-zalo-stickers',
      userId,
      studentId,
      recipient,
      target.contactId,
      'history',
      stickerIds
    ],
    queryFn: () =>
      call(
        api().students.zaloStickers(studentId, recipient, {
          contactId: target.contactId,
          ids: stickerIds
        })
      ),
    enabled: canSend && !!stickerIds,
    staleTime: 5 * 60_000,
    gcTime: 60_000,
    retry: false
  })
  const stickers = new Map(stickerHistory.data?.map((item) => [item.id, item]))
  const stickerDisabled =
    !canSend || send.isPending || historyQuery.isError || !!targetError || checkHistory.isPending
  useLayoutEffect(() => {
    const panel = scrollArea.current
    if (panel && page === 1 && followLatest.current) panel.scrollTop = panel.scrollHeight
  }, [messages, page, stickerHistory.data])

  const changePage = (next: number) => {
    followLatest.current = next === 1
    if (scrollArea.current) scrollArea.current.scrollTop = 0
    setPage(next)
  }

  return (
    <Flex vertical className="message-thread">
      {(historyQuery.data?.hasOlder || page > 1) && (
        <Flex className="message-thread-pages" justify="center" gap={8} wrap="wrap">
          <Button
            size="small"
            shape="round"
            icon={<UpOutlined />}
            disabled={!historyQuery.data?.hasOlder}
            onClick={() => changePage(page + 1)}
          >
            Tin cũ hơn
          </Button>
          {page > 1 && (
            <>
              <Button size="small" onClick={() => changePage(page - 1)}>
                Tin mới hơn
              </Button>
              {page > 2 && (
                <Button size="small" onClick={() => changePage(1)}>
                  Tin mới nhất
                </Button>
              )}
            </>
          )}
        </Flex>
      )}

      <div
        ref={scrollArea}
        role="region"
        aria-label="Lịch sử tin nhắn Zalo"
        tabIndex={0}
        onScroll={(event) => {
          const panel = event.currentTarget
          followLatest.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 64
        }}
        className="message-thread-history"
      >
        {historyQuery.isLoading ? (
          <Flex justify="center" align="center" style={{ height: '100%' }}>
            <Spin />
          </Flex>
        ) : historyQuery.isError ? (
          <Alert type="error" showIcon message={historyQuery.error.message} />
        ) : messages?.length ? (
          <div className="message-thread-items">
            {messages.map((message, index) => {
              const previous = messages[index - 1]
              const date = dayjs(message.sentAt)
              const newDay = date.isValid() && (!previous || !date.isSame(previous.sentAt, 'day'))
              const startsGroup =
                !previous ||
                newDay ||
                previous.outgoing !== message.outgoing ||
                (!message.outgoing && previous.senderName !== message.senderName) ||
                date.diff(previous.sentAt, 'minute') >= 5
              const label = date.isSame(today, 'day')
                ? 'Hôm nay'
                : date.isSame(today.subtract(1, 'day'), 'day')
                  ? 'Hôm qua'
                  : date.format('DD/MM/YYYY')
              return (
                <Fragment key={message.id}>
                  {newDay && (
                    <div className="message-day-divider">
                      <time dateTime={date.format('YYYY-MM-DD')}>{label}</time>
                    </div>
                  )}
                  <MessageBubble
                    message={message}
                    contactName={contactName}
                    contactAvatar={contactAvatar}
                    startsGroup={startsGroup}
                    sticker={stickers.get(messageStickerId(message) ?? 0)}
                  />
                </Fragment>
              )
            })}
          </div>
        ) : (
          <div className="message-history-empty">
            <Empty description="Chưa có tin nhắn" image={Empty.PRESENTED_IMAGE_SIMPLE} />
          </div>
        )}
      </div>

      {targetError && <Alert type="warning" showIcon message={targetError.message} />}
      {send.isError && (
        <Alert
          type={unconfirmed ? 'warning' : 'error'}
          showIcon
          message={send.error.message}
          description={
            checkHistory.error?.message ??
            (checkHistory.isSuccess
              ? 'Đã làm mới lịch sử. Nếu chưa thấy tin, hãy đối chiếu trên điện thoại trước khi gửi lại.'
              : undefined)
          }
          action={
            unconfirmed && (
              <Button
                size="small"
                loading={checkHistory.isPending}
                onClick={() => checkHistory.mutate()}
              >
                Kiểm tra lịch sử
              </Button>
            )
          }
        />
      )}
      <form
        className="message-composer"
        onSubmit={(event) => {
          event.preventDefault()
          if (!sendDisabled && !send.isPending) {
            send.mutate({ content, file })
          }
        }}
      >
        <ZaloComposerActions
          file={file}
          allowAttachments={/^zd_\d{1,40}$/.test(target.contactId)}
          disabled={stickerDisabled}
          keepDraft={keepDraft && !!draft.trim()}
          extraActions={
            can(PERMISSIONS.PAYMENT_VIEW) && (
              <TuitionNoticeButton
                studentId={studentId}
                disabled={stickerDisabled}
                hasAttachment={!!file}
                onUse={(message, qrFile) => {
                  setDraft((current) => [current.trimEnd(), message].filter(Boolean).join('\n\n'))
                  if (qrFile) setFile(qrFile)
                  requestAnimationFrame(() => input.current?.focus({ cursor: 'end' }))
                }}
              />
            )
          }
          stickerCatalog={(visible, close) => (
            <ZaloStickerCatalog
              userId={userId}
              studentId={studentId}
              recipient={recipient}
              contactId={target.contactId}
              visible={visible}
              blockedStickerId={blockedStickerId}
              onSelect={(sticker) => {
                if (!stickerDisabled && blockedStickerId !== sticker.id) {
                  close()
                  send.mutate({ content: '', sticker })
                }
              }}
            />
          )}
          onSelectFile={setFile}
          onEmoji={insertEmoji}
          textInput={
            <Input.TextArea
              ref={input}
              className="message-composer-input"
              aria-label="Nội dung tin nhắn Zalo"
              placeholder={file && !keepDraft ? 'Thêm chú thích cho ảnh...' : 'Nhập tin nhắn...'}
              autoSize={{ minRows: 1, maxRows: 5 }}
              value={draft}
              disabled={send.isPending || !canSend}
              onChange={(event) => setDraft(event.target.value)}
              onPressEnter={(event) => {
                if (event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
                event.preventDefault()
                if (!retrying) event.currentTarget.form?.requestSubmit()
              }}
            />
          }
          sendButton={
            <Button
              type="primary"
              className="message-composer-send"
              htmlType="submit"
              icon={<SendOutlined />}
              aria-label={retrying ? 'Gửi lại' : 'Gửi'}
              title={retrying ? 'Gửi lại' : 'Gửi tin nhắn'}
              loading={send.isPending}
              disabled={sendDisabled}
            >
              {retrying ? 'Gửi lại' : undefined}
            </Button>
          }
        />
      </form>
    </Flex>
  )
}

export function ZaloConversation({
  studentId,
  recipient,
  canSend,
  contactName,
  contactAvatar,
  targetQuery
}: {
  studentId: number
  recipient: ZaloRecipient
  canSend: boolean
  contactName: string
  contactAvatar?: string
  targetQuery: UseQueryResult<ZaloChatTarget>
}) {
  const queryClient = useQueryClient()
  const userId = useAuthStore((state) => state.user?.id)
  const targetKey = ['student-zalo-target', userId, studentId, recipient] as const
  const refreshTarget = async () => {
    const result = await targetQuery.refetch()
    if (!result.isSuccess) return undefined
    void queryClient.invalidateQueries({
      queryKey: ['student-zalo-profile', userId, studentId, recipient, result.data.contactId]
    })
    return result.data
  }

  if (targetQuery.isPending) return <Spin />
  if (!targetQuery.data) {
    return (
      <Alert
        type="warning"
        showIcon
        message={targetQuery.error?.message ?? 'Không lấy được liên hệ Zalo.'}
        action={
          <Button size="small" loading={targetQuery.isFetching} onClick={refreshTarget}>
            Thử lại
          </Button>
        }
      />
    )
  }
  return (
    <StudentZaloThread
      key={targetQuery.data.contactId}
      studentId={studentId}
      recipient={recipient}
      userId={userId}
      target={targetQuery.data}
      targetError={targetQuery.error}
      canSend={canSend}
      contactName={contactName}
      contactAvatar={contactAvatar}
      refreshTarget={refreshTarget}
      setConversation={(conversationId) => {
        void queryClient.cancelQueries({ queryKey: targetKey, exact: true })
        queryClient.setQueryData<ZaloChatTarget>(targetKey, (previous) =>
          previous ? { ...previous, conversationId } : previous
        )
      }}
    />
  )
}
