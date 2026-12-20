import { useState } from 'react'
import { UserAddOutlined } from '@ant-design/icons'
import { Alert, Button, Flex, Input, Modal, Spin, Typography } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ZALO_FRIEND_MESSAGE_MAX, type ZaloRecipient } from '@shared/types/zalo-chat'
import { api, call } from '@/services/ipc-client'

const defaultMessage = 'Chào bạn, mình muốn kết bạn để tiện trao đổi về việc học tại trung tâm.'

export function ZaloFriendRequest({
  studentId,
  recipient,
  contactId,
  name,
  phone,
  userId
}: {
  studentId: number
  recipient: ZaloRecipient
  contactId: string
  name: string
  phone: string
  userId?: number
}) {
  const client = useQueryClient()
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState(defaultMessage)
  const statusKey = ['student-zalo-friend-status', userId, studentId, recipient, contactId]
  const status = useQuery({
    queryKey: statusKey,
    queryFn: () => call(api().students.zaloFriendStatus(studentId, recipient, contactId)),
    enabled: open,
    retry: false
  })
  const invite = useMutation({
    mutationFn: (text: string) =>
      call(api().students.zaloFriendInvite(studentId, recipient, { contactId, message: text })),
    retry: false,
    onSuccess: ({ status: state }) => {
      void client.cancelQueries({ queryKey: statusKey, exact: true })
      client.setQueryData(statusKey, state)
    }
  })
  const canInvite = status.data === 'available' && !status.isError
  const label =
    status.data === 'friends' ? 'Đã kết bạn' : status.data === 'pending' ? 'Lời mời' : 'Kết bạn'
  const checkAgain = () => {
    invite.reset()
    void status.refetch()
  }

  return (
    <>
      <Button
        className="message-friend-action"
        size="small"
        icon={<UserAddOutlined />}
        aria-label={`${label} Zalo`}
        title={`${label} Zalo`}
        onClick={() => {
          invite.reset()
          setMessage(defaultMessage)
          setOpen(true)
        }}
      >
        <span>{label}</span>
      </Button>
      <Modal
        title="Kết bạn Zalo"
        open={open}
        closable={!invite.isPending}
        keyboard={!invite.isPending}
        maskClosable={false}
        destroyOnHidden
        onCancel={() => setOpen(false)}
        onOk={() => {
          if (
            canInvite &&
            message.trim() &&
            !status.isFetching &&
            !invite.isError &&
            !invite.isPending
          ) {
            invite.mutate(message.trim())
          }
        }}
        okText="Gửi lời mời"
        cancelText="Đóng"
        confirmLoading={invite.isPending}
        okButtonProps={{ disabled: !message.trim() || status.isFetching || invite.isError }}
        cancelButtonProps={{ disabled: invite.isPending }}
        footer={canInvite ? undefined : <Button onClick={() => setOpen(false)}>Đóng</Button>}
      >
        <Flex vertical gap={12}>
          <Typography.Text>
            {name} · {phone}
          </Typography.Text>
          {status.isPending && <Spin size="small" />}
          {status.isError && (
            <Alert
              type="warning"
              showIcon
              message={status.error.message}
              action={
                <Button size="small" loading={status.isFetching} onClick={checkAgain}>
                  Kiểm tra lại
                </Button>
              }
            />
          )}
          {status.data === 'friends' && (
            <Alert type="success" showIcon message="Đã kết bạn trên Zalo." />
          )}
          {status.data === 'pending' && (
            <Alert
              type={invite.data?.sent ? 'success' : 'info'}
              showIcon
              message={
                invite.data?.sent
                  ? 'Đã gửi lời mời kết bạn. Đang chờ phản hồi.'
                  : 'Đang có lời mời kết bạn trên Zalo.'
              }
            />
          )}
          {canInvite && (
            <Input.TextArea
              aria-label="Lời nhắn kết bạn"
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              maxLength={ZALO_FRIEND_MESSAGE_MAX}
              autoSize={{ minRows: 3, maxRows: 5 }}
              showCount
              disabled={invite.isPending}
            />
          )}
          {invite.isError && (
            <Alert
              type="warning"
              showIcon
              message={invite.error.message}
              action={
                <Button size="small" onClick={checkAgain}>
                  Kiểm tra lại
                </Button>
              }
            />
          )}
        </Flex>
      </Modal>
    </>
  )
}
