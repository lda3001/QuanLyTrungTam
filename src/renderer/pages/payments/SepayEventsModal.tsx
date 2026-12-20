import { useState } from 'react'
import { Alert, Button, Flex, Modal, Segmented, Table, Tag, Typography } from 'antd'
import { ReloadOutlined } from '@ant-design/icons'
import { useQuery } from '@tanstack/react-query'
import type { SepayTuitionEvent, SepayTuitionOutcome } from '@shared/types/sepay'
import { PERMISSIONS } from '@shared/constants/permissions'
import { usePermission } from '@/hooks/usePermission'
import { SepayResolutionModal } from './SepayResolutionModal'
import { api, call } from '@/services/ipc-client'
import { formatCurrency } from '@/utils/format'

const outcomeLabel: Record<SepayTuitionOutcome, string> = {
  matched: 'Đã ghi phiếu thu',
  reference_missing: 'Thiếu mã học phí',
  reference_unknown: 'Mã học phí không khớp',
  reference_ambiguous: 'Có nhiều mã học phí',
  amount_mismatch: 'Số tiền không khớp',
  already_paid: 'Mã đã được thanh toán',
  balance_changed: 'Công nợ đã thay đổi',
  before_request: 'Giao dịch trước khi tạo mã'
}

export function SepayEventsModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [view, setView] = useState<'review' | 'all'>('review')
  const [selected, setSelected] = useState<SepayTuitionEvent | null>(null)
  const { can } = usePermission()
  const canResolve = can(PERMISSIONS.PAYMENT_CREATE)
  const events = useQuery({
    queryKey: ['sepay-tuition-events', view],
    queryFn: () => call(api().payments.sepayEvents(view === 'review')),
    enabled: open,
    refetchInterval: open ? 15_000 : false,
    retry: false
  })

  return (
    <Modal
      title="Đối soát SePay"
      centered
      open={open}
      onCancel={onClose}
      afterClose={() => setView('review')}
      footer={null}
      width={1000}
    >
      <Flex vertical gap={12}>
        <Flex justify="space-between" gap={8} wrap="wrap">
          <Segmented
            aria-label="Lọc giao dịch SePay"
            value={view}
            onChange={setView}
            options={[
              { label: 'Cần đối soát', value: 'review' },
              { label: 'Tất cả', value: 'all' }
            ]}
          />
          <Button
            icon={<ReloadOutlined />}
            loading={events.isFetching}
            onClick={() => void events.refetch()}
          >
            Làm mới
          </Button>
        </Flex>
        {events.isError && <Alert type="error" showIcon message={events.error.message} />}
        <Table<SepayTuitionEvent>
          size="small"
          rowKey="id"
          loading={events.isLoading}
          dataSource={events.data ?? []}
          pagination={{ pageSize: 10, showSizeChanger: false, hideOnSinglePage: true }}
          scroll={{ x: 900 }}
          locale={{
            emptyText:
              view === 'review' ? 'Không có giao dịch cần đối soát' : 'Chưa có giao dịch SePay'
          }}
          columns={[
            {
              title: 'Giao dịch',
              key: 'transaction',
              render: (_, row) => (
                <Flex vertical>
                  <Typography.Text
                    title={row.id.startsWith('sample:') ? 'Giao dịch mô phỏng' : undefined}
                  >
                    #{row.id.replace(/^sample:/, '')}
                  </Typography.Text>
                  <Typography.Text type="secondary">{row.transactionDate}</Typography.Text>
                </Flex>
              )
            },
            {
              title: 'Số tiền',
              dataIndex: 'amount',
              align: 'right',
              render: (value: number) => formatCurrency(value)
            },
            {
              title: 'Nội dung chuyển khoản',
              key: 'memo',
              render: (_, row) => (
                <Flex vertical>
                  <Typography.Text>
                    {row.reference || row.transactionReference || '—'}
                  </Typography.Text>
                  {row.content && (
                    <Typography.Text
                      type="secondary"
                      ellipsis={{ tooltip: row.content }}
                      style={{ maxWidth: 240 }}
                    >
                      {row.content}
                    </Typography.Text>
                  )}
                </Flex>
              )
            },
            {
              title: 'Đối soát',
              key: 'outcome',
              render: (_, row) => (
                <Flex vertical align="start" gap={3}>
                  <Tag color={row.resolution || row.outcome === 'matched' ? 'green' : 'orange'}>
                    {row.resolution ? 'Đã hoàn tất' : outcomeLabel[row.outcome]}
                  </Tag>
                  {row.resolution && (
                    <Typography.Text type="secondary">{outcomeLabel[row.outcome]}</Typography.Text>
                  )}
                  {row.paymentCode && (
                    <Typography.Text type="secondary">{row.paymentCode}</Typography.Text>
                  )}
                </Flex>
              )
            },
            {
              title: 'Thao tác',
              key: 'actions',
              fixed: 'right',
              width: 108,
              align: 'center',
              render: (_, row) => {
                const pending = !row.resolution && row.outcome !== 'matched' && canResolve
                return (
                  <Button
                    size="small"
                    type={pending ? 'primary' : 'link'}
                    onClick={() => setSelected(row)}
                  >
                    {pending ? 'Xử lý' : 'Chi tiết'}
                  </Button>
                )
              }
            }
          ]}
        />
      </Flex>
      {selected && (
        <SepayResolutionModal
          event={selected}
          reason={outcomeLabel[selected.outcome]}
          canResolve={canResolve}
          onClose={() => setSelected(null)}
        />
      )}
    </Modal>
  )
}
