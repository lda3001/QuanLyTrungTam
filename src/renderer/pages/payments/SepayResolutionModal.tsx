import { useState } from 'react'
import { Alert, Button, Descriptions, Flex, Input, Modal, Radio, Select, Typography } from 'antd'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ResolveSepayInput, SepayResolution, SepayTuitionEvent } from '@shared/types/sepay'
import { useDebounce } from '@/hooks/useDebounce'
import { useNotify } from '@/hooks/useNotify'
import { paymentService } from '@/services/admin.service'
import { api, call } from '@/services/ipc-client'
import { formatCurrency, formatDate, formatDateTime } from '@/utils/format'

const actions: Record<SepayResolution, string> = {
  create: 'Lập phiếu mới',
  link: 'Liên kết phiếu có sẵn',
  close: 'Không lập phiếu'
}

interface Choice {
  value: number
  label: string
  studentId?: number
  remaining?: number
  disabled?: boolean
}

interface Props {
  event: SepayTuitionEvent
  reason: string
  canResolve: boolean
  onClose: () => void
}

export function SepayResolutionModal({ event, reason, canResolve, onClose }: Props) {
  const sample = event.id.startsWith('sample:')
  const editable = canResolve && !event.resolution && event.outcome !== 'matched'
  const [action, setAction] = useState<SepayResolution>('create')
  const [search, setSearch] = useState('')
  const [choice, setChoice] = useState<Choice>()
  const guidance = {
    create:
      choice?.remaining != null
        ? `Lập phiếu chuyển khoản ${formatCurrency(event.amount)}. Còn nợ sau khi thu ${formatCurrency(choice.remaining - event.amount)}.`
        : 'Chọn ghi danh có công nợ đủ để ghi nhận toàn bộ số tiền chuyển.',
    link: 'Chọn phiếu chuyển khoản đúng số tiền đã ghi nhận. Không tạo thêm phiếu thu.',
    close: 'Giao dịch sẽ được đóng mà không thay đổi công nợ. Ghi rõ lý do bên dưới.'
  }[action]
  const sampleWarning = {
    create:
      'Giao dịch mẫu. Xác nhận sẽ tạo phiếu thu thật, tăng doanh thu và giảm công nợ của học viên.',
    link: 'Giao dịch mẫu. Phiếu đã liên kết sẽ không thể dùng để đối soát giao dịch khác.',
    close: 'Giao dịch mẫu. Xác nhận sẽ lưu kết quả xử lý.'
  }[action]
  const [note, setNote] = useState('')
  const keyword = useDebounce(search.trim(), 300)
  const notify = useNotify()
  const client = useQueryClient()
  const options = useQuery<Choice[]>({
    queryKey: ['sepay-options', action, event.amount, keyword],
    enabled: editable && action !== 'close',
    queryFn: async () => {
      const query = { keyword, pageSize: 50 }
      if (action === 'create') {
        const { items } = await paymentService.debts({ ...query, onlyDebt: true })
        return items.map((d) => ({
          value: d.enrollmentId,
          studentId: d.studentId,
          remaining: d.remaining,
          label: `${d.studentCode} · ${d.studentName} · ${d.className} · Nợ ${formatCurrency(d.remaining)}`,
          disabled: d.remaining < event.amount
        }))
      }
      const { items } = await paymentService.list({ ...query, sepayAmount: event.amount })
      return items.map((p) => ({
        value: p.id,
        label: `${p.code} · ${p.studentName} · ${p.className ?? 'Chưa chọn lớp'} · ${formatDate(p.paidDate)}`
      }))
    }
  })

  const save = useMutation({
    mutationFn: (input: ResolveSepayInput) => call(api().payments.resolveSepay(input)),
    onSuccess: ({ paymentCode }) => {
      notify.success(
        paymentCode ? `Đã hoàn tất đối soát với phiếu ${paymentCode}.` : 'Đã hoàn tất đối soát.'
      )
      for (const key of [
        'sepay-tuition-events',
        'sepay-options',
        'payments',
        'debts',
        'dashboard',
        'student-enrollments',
        'student-classes',
        'student-payments',
        'report-revenue',
        'report-tuition',
        'class-students',
        'logs'
      ]) {
        void client.invalidateQueries({ queryKey: [key] })
      }
      onClose()
    },
    onError: (err) => {
      notify.error(err)
      void client.invalidateQueries({ queryKey: ['sepay-tuition-events'] })
    }
  })

  function submit() {
    if (!editable || save.isPending || !note.trim()) return
    const base = { id: event.id, note: note.trim() }
    if (action === 'close') save.mutate({ ...base, action })
    else if (action === 'link' && choice) save.mutate({ ...base, action, paymentId: choice.value })
    else if (action === 'create' && choice?.studentId)
      save.mutate({ ...base, action, enrollmentId: choice.value, studentId: choice.studentId })
  }

  return (
    <Modal
      open
      centered
      width={640}
      title={`${editable ? 'Xử lý' : 'Chi tiết'} giao dịch #${event.id.replace(/^sample:/, '')}`}
      onCancel={onClose}
      maskClosable={false}
      closable={!save.isPending}
      keyboard={!save.isPending}
      footer={editable ? undefined : <Button onClick={onClose}>Đóng</Button>}
      okText="Xác nhận hoàn tất"
      cancelText="Hủy"
      onOk={submit}
      confirmLoading={save.isPending}
      cancelButtonProps={{ disabled: save.isPending }}
      okButtonProps={{ disabled: !note.trim() || (action !== 'close' && !choice) }}
    >
      <Flex vertical gap={14}>
        <Descriptions size="small" column={2} bordered>
          <Descriptions.Item label="Số tiền">
            <Typography.Text strong>{formatCurrency(event.amount)}</Typography.Text>
          </Descriptions.Item>
          <Descriptions.Item label="Thời điểm">{event.transactionDate}</Descriptions.Item>
          <Descriptions.Item label="Tham chiếu" span={2}>
            {event.transactionReference || '—'}
          </Descriptions.Item>
          <Descriptions.Item label="Nội dung" span={2}>
            {event.content || event.reference || '—'}
          </Descriptions.Item>
          <Descriptions.Item label="Kết quả ban đầu" span={2}>
            {reason}
          </Descriptions.Item>
          {event.paymentCode && (
            <Descriptions.Item label="Phiếu thu" span={2}>
              {event.paymentCode}
            </Descriptions.Item>
          )}
          {event.resolution && (
            <Descriptions.Item label="Đã hoàn tất" span={2}>
              {actions[event.resolution]} · {event.resolvedByName} ·{' '}
              {formatDateTime(event.resolvedAt)}
            </Descriptions.Item>
          )}
          {event.resolutionNote && (
            <Descriptions.Item label="Ghi chú" span={2}>
              {event.resolutionNote}
            </Descriptions.Item>
          )}
        </Descriptions>
        {sample && !editable && <Alert showIcon type="info" message="Giao dịch mô phỏng." />}
        {editable && (
          <>
            <Radio.Group
              value={action}
              optionType="button"
              buttonStyle="solid"
              options={Object.entries(actions).map(([value, label]) => ({ value, label }))}
              onChange={(e) => {
                setAction(e.target.value)
                setChoice(undefined)
                setSearch('')
              }}
            />
            {action !== 'close' && (
              <>
                <Select<number, Choice>
                  key={action}
                  showSearch
                  allowClear
                  filterOption={false}
                  aria-label={action === 'create' ? 'Học viên và lớp' : 'Phiếu chuyển khoản'}
                  placeholder={
                    action === 'create'
                      ? 'Tìm theo mã, tên học viên hoặc lớp'
                      : 'Tìm theo mã phiếu thu hoặc học viên'
                  }
                  options={options.data}
                  loading={options.isFetching}
                  onSearch={setSearch}
                  onChange={(_, option) => setChoice(Array.isArray(option) ? undefined : option)}
                  notFoundContent={
                    options.isFetching ? 'Đang tìm…' : 'Không tìm thấy. Hãy nhập mã chính xác.'
                  }
                  listHeight={210}
                  style={{ width: '100%' }}
                />
                {options.isError && <Alert type="error" message={options.error.message} />}
              </>
            )}
            <Alert
              showIcon
              type={sample || action === 'close' ? 'warning' : 'info'}
              message={sample ? sampleWarning : guidance}
              description={sample ? guidance : undefined}
            />
            <Input.TextArea
              aria-label="Ghi chú xử lý"
              placeholder="Ghi chú xử lý (bắt buộc)"
              maxLength={500}
              showCount
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              style={{ marginBottom: 16 }}
            />
          </>
        )}
      </Flex>
    </Modal>
  )
}
