import { useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Col,
  DatePicker,
  Drawer,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Row,
  Select,
  Space,
  Table,
  Tag,
  Typography
} from 'antd'
import {
  CalendarOutlined,
  EditOutlined,
  HomeOutlined,
  PlusOutlined,
  SearchOutlined
} from '@ant-design/icons'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  matchesRoomSearch,
  roomKey,
  roomStatuses,
  type Room,
  type RoomInput
} from '@shared/types/rooms'
import { PERMISSIONS } from '@shared/constants/permissions'
import { PageHeader } from '@/components/common/PageHeader'
import { usePermission } from '@/hooks/usePermission'
import { useNotify } from '@/hooks/useNotify'
import { api, call } from '@/services/ipc-client'
import { dayjs, formatDate, ISO_DATE } from '@/utils/format'
import { useRooms, useBookings } from './RoomPicker'

const statusOptions = Object.entries(roomStatuses).map(([value, label]) => ({ value, label }))
const colors = { active: 'green', maintenance: 'orange', inactive: 'default' }
function RoomEditor({ room, close }: { room?: Room; close: () => void }) {
  const [form] = Form.useForm<RoomInput>()
  const client = useQueryClient()
  const notify = useNotify()
  const save = useMutation({
    mutationFn: (values: RoomInput) =>
      call(
        api().rooms.save({
          ...(room ? { id: room.id, updatedAt: room.updatedAt } : {}),
          ...values,
          capacity: values.capacity ?? null
        })
      ),
    onSuccess: () => {
      notify.success(room ? 'Đã cập nhật phòng học' : 'Đã thêm phòng học')
      close()
      void client.invalidateQueries({ queryKey: ['rooms'] })
      void client.invalidateQueries({ queryKey: ['schedule-preview'] })
    }
  })
  return (
    <Modal
      open
      centered
      title={room ? 'Chỉnh sửa phòng ' + room.code : 'Thêm phòng học'}
      okText="Lưu phòng"
      cancelText="Hủy"
      onOk={() => form.submit()}
      onCancel={close}
      confirmLoading={save.isPending}
      maskClosable={false}
    >
      <Form
        form={form}
        layout="vertical"
        onFinish={(v) => save.mutate(v)}
        initialValues={
          room ?? { status: 'active', location: '', note: '', equipment: '', capacity: null }
        }
      >
        <Row gutter={12}>
          <Col span={9}>
            <Form.Item
              label="Mã phòng"
              name="code"
              rules={[{ required: true, whitespace: true, message: 'Nhập mã phòng' }]}
            >
              <Input disabled={!!room} maxLength={50} placeholder="P.101" />
            </Form.Item>
          </Col>
          <Col span={15}>
            <Form.Item
              label="Tên phòng"
              name="name"
              rules={[{ required: true, whitespace: true, message: 'Nhập tên phòng' }]}
            >
              <Input maxLength={255} placeholder="Phòng 101" />
            </Form.Item>
          </Col>
        </Row>
        <Row gutter={12}>
          <Col span={9}>
            <Form.Item label="Sức chứa" name="capacity">
              <InputNumber
                style={{ width: '100%' }}
                min={1}
                max={100000}
                precision={0}
                placeholder="Chưa rõ"
              />
            </Form.Item>
          </Col>
          <Col span={15}>
            <Form.Item label="Trạng thái" name="status">
              <Select options={statusOptions} />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="location" label="Vị trí">
          <Input maxLength={255} placeholder="Tầng 1, khu A" />
        </Form.Item>
        <Form.Item name="equipment" label="Thiết bị">
          <Input maxLength={2000} placeholder="Máy chiếu, điều hòa" />
        </Form.Item>
        <Form.Item name="note" label="Ghi chú">
          <Input.TextArea rows={2} maxLength={2000} />
        </Form.Item>
        {room && (
          <Typography.Text type="secondary">
            Lịch đã tạo được giữ nguyên. Nếu đổi trạng thái hoặc giảm sức chứa, hãy kiểm tra lại các
            buổi sắp tới trong Lịch phòng.
          </Typography.Text>
        )}
        {save.error && <Alert type="error" message={save.error.message} showIcon />}
      </Form>
    </Modal>
  )
}

function Timetable({ room, day, close }: { room: Room; day: string; close: () => void }) {
  const [date, setDate] = useState(dayjs(day))
  const from = date.startOf('month').format(ISO_DATE)
  const to = date.endOf('month').format(ISO_DATE)
  const query = useBookings(from, to)
  const rows = query.data?.filter((b) => roomKey(b.room) === roomKey(room.code)) ?? []
  return (
    <Drawer open title={'Lịch phòng ' + room.code + ' · ' + room.name} width={700} onClose={close}>
      <Flex vertical gap={16}>
        <Flex align="center" gap={8} wrap="wrap">
          <Button onClick={() => setDate(date.subtract(1, 'month'))}>Tháng trước</Button>
          <DatePicker
            picker="month"
            format="MM/YYYY"
            allowClear={false}
            value={date}
            onChange={(v) => v && setDate(v)}
          />
          <Button onClick={() => setDate(date.add(1, 'month'))}>Tháng sau</Button>
          <Tag>{rows.length} buổi</Tag>
        </Flex>
        {room.status !== 'active' && (
          <Alert
            showIcon
            type="warning"
            message={
              roomStatuses[room.status] + ' · Kiểm tra và đổi phòng cho các buổi chưa diễn ra.'
            }
          />
        )}
        {query.error && <Alert type="error" message={query.error.message} />}
        <Table
          rowKey="id"
          dataSource={rows}
          loading={query.isFetching}
          size="small"
          pagination={false}
          locale={{ emptyText: 'Không có buổi học trong tháng' }}
          columns={[
            {
              title: 'Ngày và giờ',
              render: (_, b) => (
                <>
                  <strong>{formatDate(b.sessionDate)}</strong>
                  <div>
                    {b.startTime}–{b.endTime}
                  </div>
                </>
              )
            },
            {
              title: 'Lớp / Giáo viên',
              render: (_, b) => (
                <>
                  {b.label}
                  <div>
                    <Typography.Text type="secondary">
                      {b.teacher || 'Chưa phân công'}
                    </Typography.Text>
                  </div>
                </>
              )
            },
            {
              title: 'Sĩ số',
              render: (_, b) => (
                <Tag color={room.capacity && b.students > room.capacity ? 'red' : 'default'}>
                  {b.students} / {room.capacity ?? '?'}
                </Tag>
              )
            },
            {
              title: 'Trạng thái',
              render: (_, b) =>
                b.status === 'done' ? (
                  'Đã học'
                ) : room.status !== 'active' || (room.capacity && b.students > room.capacity) ? (
                  <Tag color="red">Cần đổi phòng</Tag>
                ) : (
                  'Đã xếp'
                )
            }
          ]}
        />
      </Flex>
    </Drawer>
  )
}

export default function RoomsPage() {
  const { can } = usePermission()
  const manage = can(PERMISSIONS.SCHEDULE_MANAGE)
  const rooms = useRooms()
  const [edit, setEdit] = useState<Room | null | undefined>()
  const [schedule, setSchedule] = useState<Room>()
  const [search, setSearch] = useState('')
  const [day, setDay] = useState(dayjs().format(ISO_DATE))
  const [start, setStart] = useState('08:00')
  const [end, setEnd] = useState('10:00')
  const [size, setSize] = useState<number | null>(null)
  const [freeOnly, setFreeOnly] = useState(false)
  const [status, setStatus] = useState<string>()
  const booked = useBookings(day, day)
  const valid = start && end && start < end
  const rows = (rooms.data ?? [])
    .map((r) => {
      const bookings =
        booked.data?.filter(
          (b) => roomKey(b.room) === roomKey(r.code) && b.startTime < end && b.endTime > start
        ) ?? []
      const state =
        r.status !== 'active'
          ? 'Không xếp lịch'
          : !valid || !booked.data
            ? 'Chưa kiểm tra'
            : bookings.length
              ? 'Đã có lớp'
              : size && !r.capacity
                ? 'Chưa rõ sức chứa'
                : size && r.capacity && size > r.capacity
                  ? 'Không đủ chỗ'
                  : 'Còn trống'
      return { ...r, bookings, state }
    })
    .filter(
      (r) =>
        (!status || status === r.status) &&
        matchesRoomSearch(search, r.code, r.name, r.location, r.equipment) &&
        (!freeOnly || r.state === 'Còn trống')
    )
  const count = rows.filter((r) => r.state === 'Còn trống').length
  return (
    <>
      <PageHeader
        title="Phòng học"
        subtitle="Quản lý sức chứa, thiết bị và tra cứu phòng trống theo giờ học."
        icon={<HomeOutlined style={{ fontSize: 24 }} />}
        extra={
          manage && (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setEdit(null)}>
              Thêm phòng
            </Button>
          )
        }
      />
      <Card styles={{ body: { padding: 18 } }}>
        <Flex vertical gap={16}>
          <Flex gap={10} align="center" wrap="wrap">
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder="Mã, tên, vị trí, thiết bị"
              style={{ width: 235 }}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select
              allowClear
              placeholder="Trạng thái"
              style={{ width: 160 }}
              options={statusOptions}
              value={status}
              onChange={setStatus}
            />
            <DatePicker
              allowClear={false}
              value={dayjs(day)}
              format="DD/MM/YYYY"
              onChange={(v) => v && setDay(v.format(ISO_DATE))}
            />
            <Space.Compact>
              <Input
                aria-label="Từ giờ"
                style={{ width: 120 }}
                type="time"
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
              <Input
                aria-label="Đến giờ"
                style={{ width: 120 }}
                type="time"
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </Space.Compact>
            <InputNumber
              min={1}
              max={100000}
              precision={0}
              style={{ width: 125 }}
              placeholder="Số học viên"
              value={size}
              onChange={setSize}
            />
            <Button type={freeOnly ? 'primary' : 'default'} onClick={() => setFreeOnly(!freeOnly)}>
              Chỉ phòng trống ({count})
            </Button>
          </Flex>
          {!valid && <Alert type="warning" message="Chọn giờ kết thúc sau giờ bắt đầu." />}
          {(rooms.error || booked.error) && (
            <Alert type="error" message={rooms.error?.message ?? booked.error?.message} />
          )}
          <Table
            dataSource={rows}
            rowKey="id"
            loading={rooms.isFetching || booked.isFetching}
            scroll={{ x: 940 }}
            pagination={{ hideOnSinglePage: true, pageSize: 15 }}
            locale={{ emptyText: 'Không có phòng phù hợp' }}
            columns={[
              {
                title: 'Phòng học',
                render: (_, r) => (
                  <Flex vertical>
                    <strong>{r.code}</strong>
                    {r.name !== r.code && r.name}
                    <Typography.Text type="secondary">{r.location}</Typography.Text>
                  </Flex>
                )
              },
              {
                title: 'Sức chứa',
                sorter: (a, b) => (a.capacity ?? 0) - (b.capacity ?? 0),
                render: (_, r) =>
                  r.capacity ? (
                    r.capacity + ' chỗ'
                  ) : (
                    <Typography.Text type="secondary">Chưa khai báo</Typography.Text>
                  )
              },
              {
                title: 'Thiết bị / Ghi chú',
                width: '22%',
                render: (_, r) => (
                  <div style={{ overflowWrap: 'anywhere' }}>
                    {r.equipment || '—'}
                    <div>
                      <Typography.Text type="secondary">{r.note}</Typography.Text>
                    </div>
                  </div>
                )
              },
              {
                title: 'Trạng thái',
                render: (_, r) => <Tag color={colors[r.status]}>{roomStatuses[r.status]}</Tag>
              },
              {
                title: 'Khung giờ đã chọn',
                render: (_, r) => (
                  <Flex vertical align="start" gap={4}>
                    <Tag
                      color={
                        r.state === 'Còn trống'
                          ? 'green'
                          : r.state === 'Đã có lớp'
                            ? 'blue'
                            : 'orange'
                      }
                    >
                      {r.state}
                    </Tag>
                    {valid &&
                      r.bookings.map((b) => (
                        <Typography.Text
                          key={b.id}
                          type={r.capacity && b.students > r.capacity ? 'danger' : 'secondary'}
                        >
                          {b.label} · {b.startTime}–{b.endTime}
                          {r.capacity && b.students > r.capacity ? ' · Quá sức chứa' : ''}
                        </Typography.Text>
                      ))}
                  </Flex>
                )
              },
              {
                title: 'Thao tác',
                width: 160,
                render: (_, r) => (
                  <Flex>
                    <Button
                      type="link"
                      style={{ paddingInline: 4 }}
                      icon={<CalendarOutlined />}
                      onClick={() => setSchedule(r)}
                    >
                      Lịch phòng
                    </Button>
                    {manage && (
                      <Button
                        aria-label={'Sửa ' + r.code}
                        type="text"
                        icon={<EditOutlined />}
                        onClick={() => setEdit(r)}
                      />
                    )}
                  </Flex>
                )
              }
            ]}
          />
        </Flex>
      </Card>
      {edit !== undefined && (
        <RoomEditor room={edit ?? undefined} close={() => setEdit(undefined)} />
      )}
      {schedule && <Timetable room={schedule} day={day} close={() => setSchedule(undefined)} />}
    </>
  )
}
