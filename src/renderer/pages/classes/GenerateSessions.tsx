import { roomDirectoryQuery } from '../rooms/RoomPicker'
import { matchesRoomSearch, roomKey, roomStatuses } from '@shared/types/rooms'
import { useState } from 'react'
import { Alert, Button, Checkbox, Flex, Input, Modal, Select, Table, Tag, Typography } from 'antd'
import { ReloadOutlined, ThunderboltOutlined } from '@ant-design/icons'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { PlannedSession, ScheduleSlot, SessionChoice } from '@shared/types/dto'
import { scheduleService } from '@/services/academic.service'
import { useNotify } from '@/hooks/useNotify'
import { formatDate } from '@/utils/format'

type Props = { classId: number; name: string }
const actions = [
  { value: 'keep', label: 'Giữ lịch gốc' },
  { value: 'skip', label: 'Bỏ qua' },
  { value: 'room', label: 'Đổi phòng' },
  { value: 'time', label: 'Đổi giờ' },
  { value: 'both', label: 'Đổi phòng và giờ' },
  { value: 'auto', label: 'Tự động dời' }
]
function timeLabel(s: ScheduleSlot) {
  return s.startTime + '–' + s.endTime + ' · ' + (s.room || 'Chưa có phòng')
}

export function GenerateSessions(props: Props) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button icon={<ThunderboltOutlined />} onClick={() => setOpen(true)}>
        Sinh buổi học
      </Button>
      {open && <Preview {...props} close={() => setOpen(false)} />}
    </>
  )
}

function Preview({ classId, name, close }: Props & { close: () => void }) {
  const client = useQueryClient()
  const notify = useNotify()
  const [choices, setChoices] = useState<Record<string, SessionChoice>>({})
  const [weekdaysOnly, setWeekdaysOnly] = useState(false)
  const [onlyProblems, setOnlyProblems] = useState(false)
  const [checked, setChecked] = useState({ choices, weekdaysOnly })
  const input = {
    classId,
    choices: Object.values(checked.choices),
    weekdaysOnly: checked.weekdaysOnly
  }
  const dirty = choices !== checked.choices || weekdaysOnly !== checked.weekdaysOnly
  const query = useQuery({
    queryKey: ['schedule-preview', input],
    queryFn: async () => {
      // Mỗi lần kiểm tra lại phải lấy cả thông tin phòng mới nhất từ các phiên khác.
      const [preview, rooms] = await Promise.all([
        scheduleService.preview(input),
        client.fetchQuery(roomDirectoryQuery)
      ])
      return { ...preview, rooms }
    },
    placeholderData: (prev) => prev,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    gcTime: 0,
    retry: false
  })
  const [previous, setPrevious] = useState<typeof query.data>()
  const plan = query.data ?? previous
  const rows = plan?.rows ?? []
  const rooms = plan?.rooms ?? []
  const errors = rows.filter((r) => r.conflicts.length)
  const skipped = rows.filter((r) => !r.slot).length
  const ready = rows.length - errors.length - skipped
  const [saveError, setSaveError] = useState('')
  const save = useMutation({
    mutationFn: () => scheduleService.generate({ ...input, version: plan!.version }),
    onSuccess: (count) => {
      notify.success(
        'Đã tạo ' + count + ' buổi học.' + (skipped ? ' Đã bỏ qua ' + skipped + ' buổi.' : '')
      )
      close()
      void client.invalidateQueries()
    },
    onError: (err: Error) => setSaveError(err.message)
  })
  const busy = query.isFetching || save.isPending
  const pending = dirty || !!query.error || !!saveError
  const recheck = () => {
    setSaveError('')
    setPrevious(plan)
    if (dirty) setChecked({ choices, weekdaysOnly })
    else void query.refetch()
  }
  function reset() {
    const empty = Object.keys(checked.choices).length ? {} : checked.choices
    setChoices(empty)
    setOnlyProblems(false)
    setSaveError('')
    setPrevious(plan)
    if (empty === checked.choices && checked.weekdaysOnly === weekdaysOnly) void query.refetch()
    else setChecked({ choices: empty, weekdaysOnly })
  }
  function change(r: PlannedSession, action: SessionChoice['action'] | 'keep') {
    const next = { ...choices }
    if (action === 'keep') delete next[r.key]
    else
      next[r.key] = {
        key: r.key,
        action,
        room: r.original.room ?? '',
        startTime: r.original.startTime,
        endTime: r.original.endTime
      }
    setChoices(next)
  }
  function patch(c: SessionChoice, update: Partial<SessionChoice>) {
    setChoices((prev) => ({ ...prev, [c.key]: { ...c, ...update } }))
  }
  const needsReview = (r: PlannedSession) =>
    r.conflicts.length || r.originalConflicts.length || choices[r.key] || checked.choices[r.key]
  const renderChoice = (r: PlannedSession) => {
    const c = choices[r.key]
    const best = r.availableRooms.find((o) => o.capacity !== null)
    const day = formatDate(r.original.sessionDate) + ' ' + r.original.startTime
    return (
      <Flex vertical gap={6}>
        <Select
          aria-label={'Xử lý ' + day}
          options={actions}
          disabled={busy}
          value={c?.action ?? 'keep'}
          onChange={(v) => change(r, v)}
          style={{ width: '100%' }}
        />
        {c && (c.action === 'room' || c.action === 'both') && (
          <Select
            aria-label={'Phòng mới ' + day}
            showSearch
            filterOption={(search, option) =>
              matchesRoomSearch(search, option?.value ?? '', option?.label ?? '')
            }
            disabled={busy}
            value={
              rooms.find((room) => roomKey(room.code) === roomKey(c.room))?.code ||
              c.room ||
              undefined
            }
            placeholder="Chọn phòng"
            onChange={(room) => patch(c, { room })}
            options={rooms.map((room) => {
              const free = r.availableRooms.some((a) => a.code === room.code)
              const reason =
                room.status !== 'active'
                  ? roomStatuses[room.status]
                  : room.capacity && room.capacity < r.students
                    ? 'Không đủ chỗ'
                    : !free && c.action !== 'both'
                      ? 'Đã có lớp'
                      : ''
              return {
                value: room.code,
                label: [
                  room.code,
                  room.capacity ? room.capacity + ' chỗ' : 'Chưa rõ sức chứa',
                  reason || (room.code === best?.code && c.action === 'room' ? 'Đề xuất' : '')
                ]
                  .filter(Boolean)
                  .join(' · '),
                disabled: !!reason
              }
            })}
          />
        )}
        {!pending &&
          r.conflicts.length > 0 &&
          best &&
          !!r.slot?.room &&
          !r.availableRooms.some((a) => roomKey(a.code) === roomKey(r.slot?.room)) && (
            <Button
              type="dashed"
              size="small"
              disabled={busy}
              onClick={() =>
                setChoices({
                  ...choices,
                  [r.key]: {
                    key: r.key,
                    action: c?.action === 'time' || c?.action === 'both' ? 'both' : 'room',
                    room: best.code,
                    startTime: c?.startTime ?? r.original.startTime,
                    endTime: c?.endTime ?? r.original.endTime
                  }
                })
              }
            >
              Đề xuất {best.code} · {best.capacity} chỗ
            </Button>
          )}
        {c && (c.action === 'time' || c.action === 'both') && (
          <Flex gap={4}>
            <Input
              type="time"
              aria-label={'Bắt đầu ' + day}
              disabled={busy}
              value={c.startTime}
              onChange={(e) => patch(c, { startTime: e.target.value })}
            />
            <Input
              type="time"
              aria-label={'Kết thúc ' + day}
              disabled={busy}
              value={c.endTime}
              onChange={(e) => patch(c, { endTime: e.target.value })}
            />
          </Flex>
        )}
      </Flex>
    )
  }
  return (
    <Modal
      open
      centered
      width={1080}
      title={'Xem trước lịch học · ' + name}
      onCancel={close}
      maskClosable={false}
      keyboard={!save.isPending}
      closable={!save.isPending}
      footer={
        <Flex gap={8} wrap="wrap" align="center" justify="end">
          <Button disabled={busy} type="text" icon={<ReloadOutlined />} onClick={reset}>
            Tải lại lịch gốc
          </Button>
          <Button onClick={close} disabled={save.isPending}>
            Đóng
          </Button>
          <Button
            type={pending ? 'primary' : 'default'}
            loading={query.isFetching}
            disabled={busy}
            onClick={recheck}
          >
            Kiểm tra lại
          </Button>
          <Button
            type="primary"
            disabled={busy || pending || !plan || !!errors.length || !ready}
            loading={save.isPending}
            onClick={() => save.mutate()}
          >
            {pending ? 'Tạo buổi học' : 'Tạo ' + ready + ' buổi học'}
          </Button>
        </Flex>
      }
    >
      <Flex vertical gap={10}>
        {(query.error || saveError) && (
          <Alert type="error" showIcon message={saveError || query.error?.message} />
        )}
        {plan && (
          <Flex align="center" wrap="wrap" gap={8}>
            <strong>
              Đã có {plan.existing}
              {plan.target ? ' / ' + plan.target : ''} buổi
            </strong>
            {pending ? (
              <Tag color="orange">Cần kiểm tra lại trước khi tạo</Tag>
            ) : (
              <>
                <Tag color="success">{ready} có thể tạo</Tag>
                <Tag color={errors.length ? 'red' : 'default'}>{errors.length} trùng lịch</Tag>
                {!!skipped && <Tag>{skipped} bỏ qua</Tag>}
              </>
            )}
          </Flex>
        )}
        {!!rows.length && (
          <>
            <Typography.Text type="secondary">
              Tự động dời giữ nguyên giờ và phòng, tìm ngày trống tiếp theo đến{' '}
              {formatDate(plan?.until)}. Buổi bỏ qua sẽ không được tạo trong lần này.
            </Typography.Text>
            <Flex gap={8} wrap="wrap" align="center">
              <Checkbox checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)}>
                Chỉ xem buổi trùng hoặc đã chỉnh
              </Checkbox>
              <Checkbox
                disabled={busy}
                checked={weekdaysOnly}
                onChange={(e) => setWeekdaysOnly(e.target.checked)}
              >
                Chỉ dời vào các thứ đã khai báo
              </Checkbox>
              <Button
                size="small"
                disabled={busy || pending || !errors.length}
                onClick={() => {
                  const updated = { ...choices }
                  for (const r of errors) updated[r.key] = { key: r.key, action: 'auto' }
                  setChoices(updated)
                }}
              >
                Tự dời tất cả buổi trùng
              </Button>
            </Flex>
          </>
        )}
        <Table<PlannedSession>
          rowKey="key"
          size="small"
          loading={query.isFetching}
          pagination={false}
          scroll={{ x: 825, y: '43vh' }}
          dataSource={onlyProblems ? rows.filter(needsReview) : rows}
          locale={{
            emptyText: query.error
              ? 'Chưa có lịch dự kiến'
              : rows.length
                ? 'Không có buổi trùng hoặc đã chỉnh'
                : 'Không có buổi cần tạo thêm trong thời hạn lớp.'
          }}
          columns={[
            {
              title: 'Lịch gốc',
              width: 165,
              render: (_, r) => (
                <Flex vertical>
                  <strong>{formatDate(r.original.sessionDate)}</strong>
                  <span>{timeLabel(r.original)}</span>
                  <Typography.Text type="secondary">{r.students} học viên</Typography.Text>
                </Flex>
              )
            },
            {
              title: 'Kiểm tra trùng lịch',
              render: (_, r) => {
                const issues = r.conflicts.length ? r.conflicts : r.originalConflicts
                return issues.length ? (
                  <Flex vertical gap={4} style={{ overflowWrap: 'anywhere' }}>
                    {issues.map((issue, i) => (
                      <Typography.Text key={i} type={r.conflicts.length ? 'danger' : 'secondary'}>
                        {issue}
                      </Typography.Text>
                    ))}
                  </Flex>
                ) : (
                  <Typography.Text type="secondary">Không trùng</Typography.Text>
                )
              }
            },
            { title: 'Xử lý', width: 246, render: (_, r) => renderChoice(r) },
            {
              title: 'Lịch sau kiểm tra',
              width: 175,
              render: (_, r) => {
                if (pending && needsReview(r)) return <Tag color="orange">Chờ kiểm tra</Tag>
                if (!r.slot) return <Tag>Bỏ qua</Tag>
                if (r.conflicts.length) return <Tag color="red">Cần xử lý</Tag>
                if (!choices[r.key]) return <Tag color="green">Giữ lịch gốc</Tag>
                return (
                  <Flex vertical>
                    <Typography.Text strong type="success">
                      {formatDate(r.slot.sessionDate)}
                    </Typography.Text>
                    {timeLabel(r.slot)}
                  </Flex>
                )
              }
            }
          ]}
        />
        {plan?.target && !pending && ready + plan.existing < plan.target && !errors.length && (
          <Alert
            type="warning"
            showIcon
            message={
              'Còn thiếu ' +
              (plan.target - plan.existing - ready) +
              ' buổi so với kế hoạch. Kiểm tra lịch và học phí sau khi tạo.'
            }
          />
        )}
      </Flex>
    </Modal>
  )
}
