import { useState } from 'react'
import { DollarOutlined } from '@ant-design/icons'
import { Alert, Button, Empty, Flex, Modal, Select, Spin, Typography } from 'antd'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { api, call } from '@/services/ipc-client'
import { formatCurrency } from '@/utils/format'

export function TuitionNoticeButton({
  studentId,
  disabled,
  hasAttachment,
  onUse
}: {
  studentId: number
  disabled: boolean
  hasAttachment: boolean
  onUse: (message: string, qrFile?: File) => void
}) {
  const [params, setParams] = useSearchParams()
  const requested = Number(params.get('tuitionEnrollment'))
  const preset = Number.isSafeInteger(requested) && requested > 0 ? requested : undefined
  const [open, setOpen] = useState(!!preset)
  const [enrollmentId, setEnrollmentId] = useState(preset)
  const enrollments = useQuery({
    queryKey: ['tuition-notice-enrollments', studentId],
    queryFn: () => call(api().payments.studentEnrollments(studentId)),
    enabled: open,
    staleTime: 0,
    gcTime: 0,
    retry: false
  })
  const prepare = useMutation({
    mutationFn: (id: number) =>
      call(api().payments.prepareTuitionNotice({ studentId, enrollmentId: id })),
    retry: false
  })
  const options = (enrollments.data ?? [])
    .filter((item) => !item.settled && item.status !== 'withdrawn' && item.remainingAmount > 0)
    .map((item) => ({
      value: item.id,
      label: `${item.className} · Còn ${formatCurrency(item.remainingAmount)}`
    }))
  const selected = options.some((item) => item.value === enrollmentId) ? enrollmentId : undefined
  const close = () => {
    setOpen(false)
    prepare.reset()
    if (params.has('tuitionEnrollment')) {
      const next = new URLSearchParams(params)
      next.delete('tuitionEnrollment')
      setParams(next, { replace: true })
    }
  }
  const notice = prepare.data
  const missingImage = !!notice?.reference && !notice.qrImage
  const attachmentConflict = !!notice?.qrImage && hasAttachment
  const canUse = !disabled && !!selected && !missingImage && !attachmentConflict
  return (
    <>
      <Button
        type="text"
        htmlType="button"
        icon={<DollarOutlined />}
        disabled={disabled}
        title="Soạn thông báo học phí"
        aria-label="Soạn thông báo học phí"
        onClick={() => setOpen(true)}
      />
      <Modal
        title="Thông báo học phí"
        open={open}
        onCancel={close}
        destroyOnHidden
        confirmLoading={prepare.isPending}
        okText={notice ? 'Đưa vào ô soạn' : 'Tạo nội dung'}
        cancelText="Đóng"
        okButtonProps={{ disabled: !canUse }}
        onOk={() => {
          if (!selected || !canUse || prepare.isPending) return
          if (notice) {
            const qr = notice.qrImage
            const qrFile = qr
              ? new File(
                  [Uint8Array.from(atob(qr.base64), (character) => character.charCodeAt(0))],
                  qr.name,
                  { type: 'image/png' }
                )
              : undefined
            onUse(notice.message, qrFile)
            close()
          } else {
            prepare.mutate(selected)
          }
        }}
      >
        <Flex vertical gap={12}>
          {enrollments.isLoading && <Spin />}
          {enrollments.isError && (
            <Alert
              type="error"
              showIcon
              message={enrollments.error.message}
              action={
                <Button size="small" onClick={() => void enrollments.refetch()}>
                  Thử lại
                </Button>
              }
            />
          )}
          {enrollments.isSuccess && !options.length && (
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="Học viên không có khoản học phí còn nợ"
            />
          )}
          {!!options.length && (
            <Select
              aria-label="Lớp cần thông báo học phí"
              placeholder="Chọn lớp còn học phí"
              options={options}
              value={selected}
              disabled={prepare.isPending}
              onChange={(value) => {
                setEnrollmentId(value)
                prepare.reset()
              }}
            />
          )}
          {prepare.isError && <Alert type="error" showIcon message={prepare.error.message} />}
          {missingImage && (
            <Alert
              type="error"
              showIcon
              message="Máy chủ chưa trả về ảnh QR. Hãy cập nhật máy chủ rồi tạo lại thông báo."
            />
          )}
          {attachmentConflict && (
            <Alert
              type="warning"
              showIcon
              message="Đóng thông báo và bỏ tệp đang chọn trước khi đính kèm ảnh QR."
            />
          )}
          {notice && !missingImage && (
            <>
              <Typography.Paragraph
                style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
              >
                {notice.message}
              </Typography.Paragraph>
              {notice.qrImage && (
                <img
                  className="message-tuition-qr"
                  src={`data:image/png;base64,${notice.qrImage.base64}`}
                  alt="Mã QR thanh toán học phí"
                />
              )}
              {!notice.reference && (
                <Alert type="info" message="Chưa thiết lập tài khoản SePay cho thông báo này." />
              )}
            </>
          )}
        </Flex>
      </Modal>
    </>
  )
}
