import { useState, type CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  ArrowLeftOutlined,
  CloseOutlined,
  ContactsOutlined,
  LogoutOutlined,
  MessageOutlined,
  QrcodeOutlined,
  ReloadOutlined,
  SearchOutlined
} from '@ant-design/icons'
import {
  Alert,
  Button,
  Drawer,
  Empty,
  Flex,
  Input,
  Segmented,
  Spin,
  Tag,
  Typography,
  theme
} from 'antd'
import {
  useInfiniteQuery,
  useIsFetching,
  useMutation,
  useQuery,
  useQueryClient
} from '@tanstack/react-query'
import type { Student } from '@shared/types/entities'
import type {
  ZaloConnectionStatus,
  ZaloContactProfile,
  ZaloInboxEntry,
  ZaloInboxQuery
} from '@shared/types/zalo-chat'
import { useDebounce } from '@/hooks/useDebounce'
import { studentService } from '@/services/academic.service'
import { api, call } from '@/services/ipc-client'
import { useAuthStore } from '@/store/auth.store'
import { dayjs } from '@/utils/format'
import { messagePath, studentMessageRecipients } from '@/utils/zalo-links'
import { zaloMessageText } from './message-text'
import { MessageAvatar } from './MessageAvatar'
import { ZaloConversation } from './ZaloConversation'
import { ZaloFriendRequest } from './ZaloFriendRequest'
import { ZaloSetupPanel } from './ZaloSetupPanel'
import './messages.css'

type Recipient = ReturnType<typeof studentMessageRecipients>[number]

function InboxRow({ row, active }: { row: ZaloInboxEntry; active: boolean }) {
  const message = row.lastMessage
  const timestamp = message && dayjs(message.sentAt)
  const time = timestamp && timestamp.isValid() ? timestamp : null
  const preview = message
    ? (message.outgoing ? 'Bạn: ' : '') + zaloMessageText(message)
    : row.recipient === 'guardian'
      ? `Giám hộ của ${row.studentName}`
      : `${row.studentCode} · ${row.phone}`
  return (
    <Link
      className="message-list-row"
      to={messagePath(row.studentId, row.recipient)}
      aria-current={active ? 'true' : undefined}
      aria-label={
        row.recipient === 'guardian' ? `${row.name}, giám hộ của ${row.studentName}` : undefined
      }
    >
      <MessageAvatar name={row.name} avatar={row.avatar} />
      <div className="message-list-copy">
        <Flex align="center" gap={6} className="message-list-title">
          <Typography.Text ellipsis strong>
            {row.name}
          </Typography.Text>
          {time && (
            <time className="message-list-time" dateTime={time.toISOString()}>
              {time.isSame(dayjs(), 'day') ? time.format('HH:mm') : time.format('DD/MM')}
            </time>
          )}
        </Flex>
        <Typography.Text ellipsis type="secondary" className="message-list-preview">
          {preview}
        </Typography.Text>
      </div>
    </Link>
  )
}

function Inbox({
  userId,
  selectedId,
  selectedRecipient,
  connection,
  onConnect
}: {
  userId?: number
  selectedId?: number
  selectedRecipient?: Recipient['recipient']
  connection?: ZaloConnectionStatus
  onConnect: () => void
}) {
  const [mode, setMode] = useState<ZaloInboxQuery['mode']>('recent')
  const [search, setSearch] = useState('')
  const keyword = useDebounce(search)
  const inbox = useInfiniteQuery({
    queryKey: [
      'zalo-inbox',
      userId,
      mode,
      keyword,
      mode === 'recent' ? connection?.provider : undefined
    ],
    queryFn: ({ pageParam }) =>
      call(api().zalo.inbox({ mode, keyword, page: pageParam, pageSize: 30 })),
    initialPageParam: 1,
    getNextPageParam: ({ total, page, pageSize }) =>
      page * pageSize < total ? page + 1 : undefined,
    refetchInterval: mode === 'recent' && connection?.provider === 'direct' ? 15_000 : false,
    retry: false,
    gcTime: 0
  })
  const items = inbox.data?.pages.flatMap((page) => page.items) ?? []
  const connected = connection?.state === 'connected'

  return (
    <aside className="message-inbox" aria-label="Danh sách hội thoại">
      <div className="message-inbox-controls">
        <Flex align="center" justify="space-between" gap={8} className="message-inbox-heading">
          <Typography.Title level={5} style={{ margin: 0 }}>
            Tin nhắn Zalo
          </Typography.Title>
          {connected ? (
            <span className="message-connected">
              <i /> Đã kết nối
            </span>
          ) : (
            <Button
              size="small"
              type="text"
              icon={<QrcodeOutlined />}
              onClick={onConnect}
              aria-label="Kết nối Zalo"
              title="Kết nối Zalo"
            />
          )}
        </Flex>
        <Input
          allowClear
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          prefix={<SearchOutlined />}
          placeholder="Tìm tên hoặc số điện thoại"
          aria-label="Tìm liên hệ Zalo"
          className="message-inbox-search"
        />
        <Segmented<ZaloInboxQuery['mode']>
          block
          aria-label="Loại hội thoại"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'recent', label: 'Hội thoại' },
            { value: 'contacts', label: 'Liên hệ' }
          ]}
        />
      </div>
      <div className="message-list">
        {inbox.isPending ? (
          <Flex justify="center" style={{ padding: 24 }}>
            <Spin />
          </Flex>
        ) : inbox.isError ? (
          <Alert
            type="warning"
            showIcon
            message={inbox.error.message}
            action={
              <Button size="small" onClick={() => void inbox.refetch()}>
                Thử lại
              </Button>
            }
            style={{ margin: 12 }}
          />
        ) : items.length ? (
          <>
            {items.map((row) => (
              <InboxRow
                key={`${row.studentId}:${row.recipient}`}
                row={row}
                active={row.studentId === selectedId && row.recipient === selectedRecipient}
              />
            ))}
            {inbox.hasNextPage && (
              <Button
                type="link"
                loading={inbox.isFetchingNextPage}
                onClick={() => void inbox.fetchNextPage()}
              >
                Xem thêm
              </Button>
            )}
          </>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              keyword
                ? 'Không tìm thấy liên hệ'
                : mode === 'recent'
                  ? 'Chưa có hội thoại'
                  : 'Chưa có liên hệ có số điện thoại'
            }
          >
            {mode === 'recent' && (
              <Button size="small" onClick={() => setMode('contacts')}>
                Tìm liên hệ
              </Button>
            )}
          </Empty>
        )}
      </div>
    </aside>
  )
}

function ContactDetails({
  student,
  recipient,
  name,
  profile,
  profileLoading,
  profileError,
  retryProfile
}: {
  student: Student
  recipient: Recipient
  name: string
  profile?: ZaloContactProfile
  profileLoading: boolean
  profileError?: string
  retryProfile: () => void
}) {
  return (
    <div className="message-contact-details">
      <Flex vertical align="center" gap={6} className="message-contact-profile">
        <div className="message-contact-cover">
          {profile?.cover && (
            <img className="message-zalo-cover" src={profile.cover} alt="Ảnh bìa Zalo" />
          )}
        </div>
        <div className="message-contact-avatar">
          <MessageAvatar name={name} avatar={profile?.avatar || recipient.avatar} size={72} />
        </div>
        <Typography.Title level={5} style={{ margin: 0 }}>
          {name}
        </Typography.Title>
        <Typography.Text type="secondary" className="message-contact-phone">
          {recipient.phone}
        </Typography.Text>
        <Tag color={recipient.recipient === 'guardian' ? 'cyan' : 'blue'} style={{ margin: 0 }}>
          {recipient.recipient === 'guardian' ? 'Người giám hộ' : 'Học viên'}
        </Tag>
        <Link to={`/students/${student.id}`} className="message-profile-link">
          <ContactsOutlined /> Mở hồ sơ học viên
        </Link>
      </Flex>
      <section className="message-contact-section" aria-label="Thông tin học viên">
        <h3>Thông tin học viên</h3>
        <dl className="message-contact-fields">
          {name !== recipient.name && (
            <div>
              <dt>Tên trong hồ sơ</dt>
              <dd>{recipient.name}</dd>
            </div>
          )}
          {recipient.recipient === 'guardian' && (
            <div>
              <dt>Học viên</dt>
              <dd>{student.fullName}</dd>
            </div>
          )}
          <div>
            <dt>Mã học viên</dt>
            <dd>{student.code}</dd>
          </div>
          {student.schoolClass && (
            <div>
              <dt>Lớp ở trường</dt>
              <dd>{student.schoolClass}</dd>
            </div>
          )}
        </dl>
      </section>
      {profileLoading && (
        <Flex gap={8} align="center" className="message-zalo-fields">
          <Spin size="small" />
          <Typography.Text type="secondary">Đang tải hồ sơ Zalo…</Typography.Text>
        </Flex>
      )}
      {profileError && (
        <Alert
          type="warning"
          showIcon
          message={profileError}
          action={
            <Button size="small" onClick={retryProfile}>
              Thử lại
            </Button>
          }
        />
      )}
      {profile && (
        <section className="message-contact-section" aria-label="Hồ sơ Zalo">
          <h3>Hồ sơ Zalo</h3>
          <dl className="message-contact-fields message-zalo-fields" aria-label="Hồ sơ Zalo">
            {profile.displayName && profile.displayName !== name && (
              <div>
                <dt>Tên hiển thị</dt>
                <dd>{profile.displayName}</dd>
              </div>
            )}
            {profile.username && (
              <div>
                <dt>Tên người dùng</dt>
                <dd>{profile.username}</dd>
              </div>
            )}
            <div>
              <dt>Zalo UID</dt>
              <dd>{profile.uid}</dd>
            </div>
            {profile.gender && (
              <div>
                <dt>Giới tính trên Zalo</dt>
                <dd>{profile.gender === 'male' ? 'Nam' : 'Nữ'}</dd>
              </div>
            )}
            {profile.birthday && (
              <div>
                <dt>Sinh nhật trên Zalo</dt>
                <dd>{profile.birthday}</dd>
              </div>
            )}
            {profile.description && (
              <div>
                <dt>Giới thiệu</dt>
                <dd className="message-profile-description">{profile.description}</dd>
              </div>
            )}
          </dl>
        </section>
      )}
    </div>
  )
}

export default function MessagesPage() {
  const [params, setParams] = useSearchParams()
  const rawId = Number(params.get('studentId'))
  const studentId = Number.isSafeInteger(rawId) && rawId > 0 ? rawId : undefined
  const { token } = theme.useToken()
  const client = useQueryClient()
  const userId = useAuthStore((state) => state.user?.id)
  const [chooseQr, setChooseQr] = useState(false)
  const [readOffline, setReadOffline] = useState(false)
  const [mobileList, setMobileList] = useState(false)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [detailsVisible, setDetailsVisible] = useState(true)
  const studentQuery = useQuery({
    queryKey: ['student', studentId],
    queryFn: () => studentService.get(studentId!),
    enabled: !!studentId,
    retry: false
  })
  const connectionKey = ['zalo-connection', userId]
  const connectionQuery = useQuery({
    queryKey: connectionKey,
    queryFn: () => call(api().zalo.status()),
    retry: false,
    refetchInterval: (query) => (query.state.data?.state === 'connecting' ? 1200 : 30_000),
    refetchOnWindowFocus: true
  })
  const resetChat = () => {
    for (const key of [
      'zalo-inbox',
      'student-zalo-target',
      'student-zalo-profile',
      'student-zalo-history',
      'student-zalo-stickers',
      'student-zalo-friend-status'
    ]) {
      void client.resetQueries({ queryKey: [key] })
    }
  }
  const disconnect = useMutation({
    mutationFn: () => call(api().zalo.disconnect()),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: connectionKey, exact: true })
      client.setQueryData<ZaloConnectionStatus>(connectionKey, { state: 'unconfigured' })
      setReadOffline(false)
      resetChat()
      await connectionQuery.refetch()
    }
  })
  const student = studentQuery.data
  const candidates = student ? studentMessageRecipients(student) : []
  const requestedRecipient = params.get('recipient')
  const recipient = requestedRecipient
    ? candidates.find((entry) => entry.recipient === requestedRecipient)
    : candidates[0]
  const connection = connectionQuery.data
  const online = connection?.state === 'connected'
  const showQr =
    !!connection &&
    (chooseQr ||
      connection.state === 'unconfigured' ||
      (connection.state === 'disconnected' && !readOffline))
  const showThread =
    !!student && !!recipient && (online || connection?.state === 'disconnected') && !showQr
  const targetQuery = useQuery({
    queryKey: ['student-zalo-target', userId, studentId, recipient?.recipient],
    queryFn: () => call(api().students.zaloResolve(studentId!, recipient!.recipient)),
    enabled: showThread,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) =>
      query.state.data && !query.state.data.conversationId ? 15_000 : false
  })
  const contactId = targetQuery.data?.contactId
  const historyKey = ['student-zalo-history', userId, studentId, recipient?.recipient] as const
  const historyFetching = useIsFetching({ queryKey: historyKey }) > 0
  const profileQuery = useQuery({
    queryKey: ['student-zalo-profile', userId, studentId, recipient?.recipient, contactId],
    queryFn: () => call(api().students.zaloProfile(studentId!, recipient!.recipient, contactId!)),
    enabled: showThread && !!contactId && !targetQuery.isError && !targetQuery.isFetching,
    gcTime: 0,
    retry: false,
    staleTime: 60_000
  })
  const profile = showThread && !targetQuery.isError ? profileQuery.data : undefined
  const contactName =
    profile?.zaloName ||
    profile?.displayName ||
    (showThread && !targetQuery.isError ? targetQuery.data?.contactName : undefined) ||
    recipient?.name
  const openQr = () => {
    setChooseQr(true)
    setMobileList(false)
  }
  const goToList = () => {
    setParams({})
    setChooseQr(false)
    setMobileList(true)
    setDetailsOpen(false)
  }
  const refreshThread = () => {
    void targetQuery.refetch().then((result) => {
      if (result.isSuccess) {
        void client.invalidateQueries({
          queryKey: [
            'student-zalo-profile',
            userId,
            studentId,
            recipient?.recipient,
            result.data.contactId
          ]
        })
      }
    })
    void client.invalidateQueries({ queryKey: historyKey })
  }
  const styles = {
    '--message-surface': token.colorBgContainer,
    '--message-canvas': token.colorBgLayout,
    '--message-border': token.colorBorderSecondary,
    '--message-muted': token.colorTextSecondary,
    '--message-hover': token.colorFillTertiary,
    '--message-selected': token.colorPrimaryBg,
    '--message-accent': token.colorPrimary,
    '--message-radius': `${token.borderRadiusLG}px`,
    '--message-text': token.colorText,
    '--message-received-border': token.colorBorder,
    '--message-outgoing': token.colorPrimary,
    '--message-outgoing-text': token.colorWhite
  } as CSSProperties
  const details = student && recipient && (
    <ContactDetails
      student={student}
      recipient={recipient}
      name={contactName || recipient.name}
      profile={profile}
      profileLoading={showThread && !!contactId && profileQuery.isLoading}
      profileError={showThread && !targetQuery.isError ? profileQuery.error?.message : undefined}
      retryProfile={() => void profileQuery.refetch()}
    />
  )

  return (
    <div className="messages-container" style={styles}>
      <div
        className="messages-workspace"
        data-focused={!!studentId || (showQr && !mobileList)}
        data-details={!!details && detailsVisible}
      >
        <Inbox
          userId={userId}
          connection={connection}
          selectedId={studentId}
          selectedRecipient={recipient?.recipient}
          onConnect={openQr}
        />
        <section className="message-main" aria-label="Khung chat Zalo">
          <header className="message-main-header">
            <Button
              className="message-mobile-back"
              type="text"
              icon={<ArrowLeftOutlined />}
              aria-label="Về danh sách hội thoại"
              onClick={goToList}
            />
            {recipient && (
              <MessageAvatar
                name={contactName || recipient.name}
                avatar={profile?.avatar || recipient.avatar}
                size={38}
              />
            )}
            <div className="message-header-name">
              <Typography.Text strong ellipsis>
                {contactName ?? 'Message'}
              </Typography.Text>
              {recipient && (
                <Typography.Text type="secondary" ellipsis>
                  {targetQuery.data?.accountName || connection?.accountName || 'Zalo'}
                </Typography.Text>
              )}
            </div>
            {showThread && (
              <Button
                type="text"
                icon={<ReloadOutlined />}
                loading={historyFetching || targetQuery.isFetching}
                onClick={refreshThread}
                aria-label="Làm mới hội thoại"
                title="Làm mới hội thoại"
              />
            )}
            {showThread &&
              online &&
              connection?.provider === 'direct' &&
              !targetQuery.isError &&
              !disconnect.isPending &&
              contactId && (
                <ZaloFriendRequest
                  key={`${userId}:${student.id}:${recipient.recipient}:${contactId}`}
                  userId={userId}
                  studentId={student.id}
                  recipient={recipient.recipient}
                  contactId={contactId}
                  name={contactName || recipient.name}
                  phone={recipient.phone}
                />
              )}
            {recipient && (
              <>
                <Button
                  className="message-profile-toggle"
                  type="text"
                  icon={<ContactsOutlined />}
                  aria-label="Thông tin liên hệ"
                  aria-pressed={detailsVisible}
                  title="Thông tin liên hệ"
                  onClick={() => setDetailsVisible(!detailsVisible)}
                />
                <Button
                  className="message-profile-trigger"
                  type="text"
                  icon={<ContactsOutlined />}
                  aria-label="Thông tin liên hệ"
                  onClick={() => setDetailsOpen(true)}
                />
              </>
            )}
            {online &&
              (connection?.provider === 'crm' ? (
                <Button type="text" icon={<QrcodeOutlined />} onClick={openQr}>
                  Quét QR
                </Button>
              ) : (
                <Button
                  type="text"
                  icon={<LogoutOutlined />}
                  loading={disconnect.isPending}
                  onClick={() => disconnect.mutate()}
                  aria-label="Đăng xuất Zalo"
                  title="Đăng xuất Zalo"
                />
              ))}
            {connection?.state === 'disconnected' && recipient && (
              <Button
                type="text"
                onClick={() => {
                  setReadOffline(!readOffline)
                  setChooseQr(false)
                }}
              >
                {showQr ? 'Xem lịch sử' : 'Kết nối lại'}
              </Button>
            )}
          </header>

          {disconnect.isError && <Alert type="error" showIcon message={disconnect.error.message} />}
          {showThread ? (
            <ZaloConversation
              key={`${student.id}:${recipient.recipient}:${connection?.provider}`}
              studentId={student.id}
              recipient={recipient.recipient}
              canSend={online && !disconnect.isPending}
              contactName={contactName || recipient.name}
              contactAvatar={profile?.avatar || recipient.avatar}
              targetQuery={targetQuery}
            />
          ) : (
            <div className="message-stage">
              {connectionQuery.isError ? (
                <Alert
                  type="error"
                  showIcon
                  message={connectionQuery.error.message}
                  action={
                    <Button size="small" onClick={() => void connectionQuery.refetch()}>
                      Thử lại
                    </Button>
                  }
                />
              ) : connectionQuery.isPending ||
                connection?.state === 'connecting' ||
                studentQuery.isLoading ? (
                <Spin />
              ) : showQr && userId ? (
                <ZaloSetupPanel
                  userId={userId}
                  message={connection?.message}
                  onCancel={online ? () => setChooseQr(false) : undefined}
                  onConnected={() => {
                    void client.cancelQueries({ queryKey: connectionKey, exact: true })
                    client.setQueryData<ZaloConnectionStatus>(connectionKey, {
                      state: 'connected',
                      provider: 'direct'
                    })
                    setChooseQr(false)
                    setReadOffline(false)
                    resetChat()
                  }}
                />
              ) : (
                <Empty
                  image={<MessageOutlined className="message-empty-icon" />}
                  description={
                    studentQuery.isError
                      ? studentQuery.error.message
                      : studentId
                        ? 'Hồ sơ chưa có số điện thoại Zalo hợp lệ.'
                        : 'Chọn một hội thoại hoặc liên hệ'
                  }
                />
              )}
            </div>
          )}
        </section>
        {details && detailsVisible && (
          <aside className="message-contact" aria-label="Thông tin liên hệ">
            <div className="message-contact-title">
              <ContactsOutlined aria-hidden />
              <Typography.Text strong>Thông tin liên hệ</Typography.Text>
              <Button
                className="message-profile-close"
                type="text"
                icon={<CloseOutlined />}
                aria-label="Đóng thông tin liên hệ"
                title="Đóng thông tin liên hệ"
                onClick={() => setDetailsVisible(false)}
              />
            </div>
            {details}
          </aside>
        )}
      </div>
      <Drawer
        title="Thông tin liên hệ"
        open={detailsOpen && !!recipient}
        width="min(340px, 100vw)"
        styles={{ body: { ...styles, padding: 0 } }}
        onClose={() => setDetailsOpen(false)}
      >
        {details}
      </Drawer>
    </div>
  )
}
