import { useState } from 'react'
import {
  Alert,
  Button,
  Flex,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography
} from 'antd'
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query'
import { api, call } from '@/services/ipc-client'
import { usePermission } from '@/hooks/usePermission'
import { useNotify } from '@/hooks/useNotify'
import { formatCurrency, formatDate, formatDateTime } from '@/utils/format'
import { PERMISSIONS as P } from '@shared/constants/permissions'
import {
  defaultSettlement,
  settlementLabels,
  type SettlementAction,
  type SettlementCommand,
  type SettlementRow
} from '@shared/types/settlement'

interface Props {
  classId: number
  name: string
  cancelled: boolean
}

export function ClassSettlement(props: Props) {
  const [open, setOpen] = useState(false)
  const { canAll } = usePermission()
  const edit = canAll([P.CLASS_UPDATE, P.PAYMENT_CREATE, P.PAYMENT_TUITION_UPDATE])
  if (!edit && !props.cancelled) return null
  return (
    <>
      <Button danger={!props.cancelled} onClick={() => setOpen(true)}>
        {props.cancelled ? 'Xem quyết toán' : 'Hủy lớp và quyết toán'}
      </Button>
      {open && <SettlementDialog {...props} edit={edit} close={() => setOpen(false)} />}
    </>
  )
}

function SettlementDialog({
  classId,
  name,
  edit,
  close
}: Props & { edit: boolean; close: () => void }) {
  const client = useQueryClient()
  const notify = useNotify()
  const [reason, setReason] = useState('')
  const [refundMethod, setMethod] = useState<'transfer' | 'cash'>('transfer')
  const [changes, setChanges] = useState<Record<number, Partial<SettlementRow>>>({})
  const key = ['class-settlement', classId]
  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: () => call(api().classes.settlement(classId)),
    refetchOnWindowFocus: false,
    gcTime: 0
  })
  const save = useMutation({
    mutationFn: (command: SettlementCommand) => call(api().classes.settlement(classId, command)),
    onSuccess: (result, command) => {
      setChanges({})
      client.setQueryData(key, result)
      void client.invalidateQueries()
      notify.success(
        command.kind === 'cancel' ? 'Đã hủy lớp và lưu quyết toán.' : 'Đã chuyển số dư bảo lưu.'
      )
    },
    onError: (err) => notify.error(err)
  })
  const history = !!data?.cancelledAt
  const rows = (data?.rows ?? []).map((r) => ({ ...r, ...changes[r.id] }))
  function change(id: number, patch: Partial<SettlementRow>) {
    setChanges((curr) => ({ ...curr, [id]: { ...curr[id], ...patch } }))
  }
  const total = (action: SettlementAction) =>
    formatCurrency(
      rows.reduce((sum, r) => {
        const effective = r.targetName ? 'transfer' : r.action
        return sum + (effective === action ? Math.abs(r.paid - r.payable) : 0)
      }, 0)
    )
  function confirm() {
    if (!data || history || save.isPending) return
    notify.confirm({
      title: 'Hủy lớp và chốt học phí?',
      content: `${name} · ${rows.length} học viên. Hoàn ${total('refund')}, chuyển ${total('transfer')}, bảo lưu ${total('reserve')}, miễn ${total('waive')}, còn thu ${total('collect')}. Không thể hoàn tác. Phiếu hoàn chỉ ghi sổ, không chuyển tiền qua ngân hàng.`,
      okText: 'Xác nhận hủy lớp',
      onOk: () =>
        save.mutate({
          kind: 'cancel',
          reason,
          refundMethod,
          rows: rows.map(({ id, done, calculated, paid, payable, action, targetId }) => ({
            id,
            done,
            calculated,
            paid,
            payable,
            action,
            targetId
          }))
        })
    })
  }
  function target(row: SettlementRow) {
    const credit = row.paid - row.payable
    const targets = row.targets.filter((t) => t.remaining >= credit)
    if (!targets.length)
      return <Typography.Text type="secondary">Chưa có lớp đủ công nợ</Typography.Text>
    return (
      <Flex gap={5}>
        <Select
          aria-label={'Lớp nhận của ' + row.student}
          style={{ flex: 1, minWidth: 145 }}
          placeholder="Chọn lớp nhận"
          value={changes[row.id]?.targetId ?? undefined}
          onChange={(targetId) => change(row.id, { targetId })}
          options={targets.map((t) => ({
            value: t.id,
            label: t.name + ' · ' + formatCurrency(t.remaining)
          }))}
        />
        {history && (
          <Button
            disabled={!changes[row.id]?.targetId || save.isPending}
            onClick={() => {
              const targetId = changes[row.id]?.targetId
              if (targetId)
                notify.confirm({
                  title: 'Sử dụng học phí bảo lưu?',
                  content:
                    row.student +
                    ' · ' +
                    formatCurrency(credit) +
                    ' → ' +
                    targets.find((t) => t.id === targetId)?.name,
                  onOk: () => save.mutate({ kind: 'apply', id: row.id, targetId })
                })
            }}
          >
            Chuyển
          </Button>
        )}
      </Flex>
    )
  }
  function actionCell(row: SettlementRow) {
    const opts: SettlementAction[] =
      row.paid > row.payable ? ['reserve', 'transfer', 'refund'] : ['collect', 'waive']
    if (history)
      return (
        <Flex vertical gap={4}>
          <Typography.Text>
            {row.targetName ? 'Đã chuyển · ' + row.targetName : settlementLabels[row.action]}{' '}
            {row.refundCode}
          </Typography.Text>
          {edit && row.action === 'reserve' && !row.targetName && target(row)}
        </Flex>
      )
    if (row.paid === row.payable) return <Tag color="green">Đã đủ</Tag>
    return (
      <Flex vertical gap={5}>
        <Select
          aria-label={'Xử lý ' + row.student}
          value={row.action}
          options={opts.map((value) => ({
            value,
            label: settlementLabels[value],
            disabled:
              value === 'transfer' &&
              !row.targets.some((t) => t.remaining >= row.paid - row.payable)
          }))}
          onChange={(action) => change(row.id, { action, targetId: null })}
        />
        {row.action === 'transfer' && target(row)}
      </Flex>
    )
  }
  return (
    <Modal
      open
      centered
      width={1160}
      title={(history ? 'Quyết toán · ' : 'Hủy lớp và quyết toán · ') + name}
      maskClosable={false}
      onCancel={close}
      closable={!save.isPending}
      keyboard={!save.isPending}
      footer={history || !edit ? <Button onClick={close}>Đóng</Button> : undefined}
      cancelText="Quay lại"
      okText="Hủy lớp và quyết toán"
      onOk={confirm}
      confirmLoading={save.isPending}
      cancelButtonProps={{ disabled: save.isPending }}
      okButtonProps={{
        danger: true,
        disabled:
          !data ||
          !!error ||
          !reason.trim() ||
          rows.some((r) => r.action === 'transfer' && !r.targetId)
      }}
    >
      <Flex vertical gap={12}>
        {error && <Alert type="error" message={error.message} />}
        {history ? (
          <Alert
            type="success"
            showIcon
            message={`Đã chốt ngày ${formatDateTime(data?.cancelledAt)} · ${data?.operator}`}
            description={data?.reason}
          />
        ) : (
          <Alert
            showIcon
            type="warning"
            message="Chỉ thu các buổi đã dạy từ ngày ghi danh đến hôm nay, kể cả buổi học viên vắng."
            description="Kiểm tra điểm danh trước khi xác nhận. Các buổi chưa dạy sẽ bị hủy. Có thể điều chỉnh mức thu từng học viên. Tiền dư mặc định được bảo lưu."
          />
        )}
        {!history && edit && (
          <Flex gap={10}>
            <Input
              aria-label="Lý do hủy lớp"
              placeholder="Lý do hủy lớp và điều chỉnh học phí (bắt buộc)"
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            {rows.some((r) => r.action === 'refund') && (
              <Select
                style={{ minWidth: 220 }}
                value={refundMethod}
                onChange={setMethod}
                options={[
                  { value: 'transfer', label: 'Hoàn bằng chuyển khoản' },
                  { value: 'cash', label: 'Hoàn bằng tiền mặt' }
                ]}
              />
            )}
          </Flex>
        )}
        <Table<SettlementRow>
          size="small"
          rowKey="id"
          dataSource={rows}
          loading={isLoading}
          pagination={false}
          scroll={{ x: 1040, y: '43vh' }}
          locale={{ emptyText: 'Lớp chưa có học viên cần quyết toán' }}
          columns={[
            {
              title: 'Học viên · Ghi danh',
              render: (_, r) => (
                <Flex vertical>
                  {r.student}
                  <Typography.Text type="secondary">{formatDate(r.enrollDate)}</Typography.Text>
                </Flex>
              )
            },
            { title: 'Đã dạy', width: 82, render: (_, r) => r.done + ' / ' + r.planned },
            {
              title: 'Đã đóng',
              width: 125,
              align: 'right',
              render: (_, r) => formatCurrency(r.paid)
            },
            {
              title: 'Phải thu',
              align: 'right',
              width: 165,
              render: (_, r) => (
                <Flex vertical align="end">
                  {history || !edit ? (
                    formatCurrency(r.payable)
                  ) : (
                    <InputNumber<number>
                      aria-label={'Phải thu ' + r.student}
                      min={0}
                      precision={0}
                      style={{ width: 145 }}
                      value={r.payable}
                      formatter={(v) => (v == null ? '' : v.toLocaleString('vi-VN'))}
                      parser={(v) => Number(v?.replace(/\D/g, ''))}
                      onChange={(v) => {
                        if (v !== null)
                          change(r.id, {
                            payable: v,
                            action: defaultSettlement(r.paid, v),
                            targetId: null
                          })
                      }}
                    />
                  )}
                  {r.payable !== r.calculated && (
                    <Typography.Text type="secondary">
                      Gốc {formatCurrency(r.calculated)}
                    </Typography.Text>
                  )}
                </Flex>
              )
            },
            {
              title: 'Chênh lệch',
              width: 160,
              align: 'right',
              render: (_, r) =>
                r.paid === r.payable ? (
                  '—'
                ) : (
                  <Typography.Text type={r.paid > r.payable ? 'success' : 'danger'}>
                    {r.paid > r.payable ? 'Dư ' : 'Thiếu '}
                    {formatCurrency(Math.abs(r.paid - r.payable))}
                  </Typography.Text>
                )
            },
            { title: 'Xử lý', width: 265, render: (_, r) => actionCell(r) }
          ]}
        />
        <Space wrap size="large">
          <strong>{rows.length} học viên</strong>
          <span>Hoàn {total('refund')}</span>
          <span>Chuyển {total('transfer')}</span>
          <span>Bảo lưu {total('reserve')}</span>
          <span>Miễn {total('waive')}</span>
          <span>
            {history ? 'Giữ nợ lúc chốt' : 'Còn thu'} {total('collect')}
          </span>
        </Space>
      </Flex>
    </Modal>
  )
}
