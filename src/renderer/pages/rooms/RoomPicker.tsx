import { Select, Typography } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { api, call } from '@/services/ipc-client'
import { matchesRoomSearch, roomKey, roomStatuses } from '@shared/types/rooms'

export const roomDirectoryQuery = {
  queryKey: ['rooms'],
  queryFn: () => call(api().rooms.list()),
  staleTime: 0
}

export function useRooms(enabled = true) {
  return useQuery({ ...roomDirectoryQuery, enabled })
}
export function useBookings(from: string, to: string) {
  return useQuery({
    queryKey: ['room-bookings', from, to],
    staleTime: 0,
    queryFn: () => call(api().rooms.bookings(from, to)),
    enabled: !!from && !!to && from <= to
  })
}

type Props = {
  value?: string | null
  onChange: (value: string) => void
  limit?: number
  day?: string
  start?: string
  end?: string
  exclude?: number | null
  placeholder?: string
}
export function RoomPicker({
  value,
  onChange,
  limit,
  day = '',
  start = '',
  end = '',
  exclude,
  placeholder = 'Chọn phòng'
}: Props) {
  const { data: rooms = [], isLoading, error } = useRooms()
  const { data: bookings = [] } = useBookings(day, day)
  const current = rooms.find((r) => roomKey(r.code) === roomKey(value))
  const options = rooms.map((r) => {
    const busy = bookings.some(
      (b) =>
        b.id !== exclude &&
        roomKey(b.room) === roomKey(r.code) &&
        b.startTime < end &&
        b.endTime > start
    )
    const reason = r.status !== 'active' ? roomStatuses[r.status] : busy ? 'Đã có lớp' : ''
    return {
      value: r.code,
      label: [
        r.code,
        r.name !== r.code ? r.name : '',
        r.capacity ? r.capacity + ' chỗ' : '',
        reason
      ]
        .filter(Boolean)
        .join(' · '),
      disabled: !!reason
    }
  })
  return (
    <div style={{ width: '100%', minWidth: 0 }}>
      <Select
        aria-label={placeholder}
        style={{ width: '100%' }}
        popupMatchSelectWidth={false}
        showSearch
        filterOption={(search, option) =>
          matchesRoomSearch(search, option?.value ?? '', option?.label ?? '')
        }
        allowClear
        placeholder={placeholder}
        loading={isLoading}
        value={current?.code || value || undefined}
        options={options}
        onChange={(v) => onChange(v ?? '')}
        notFoundContent="Chưa có phòng"
      />
      {error && <Typography.Text type="danger">{error.message}</Typography.Text>}
      {current?.capacity && limit && limit > current.capacity ? (
        <Typography.Text type="warning">
          Tối đa {limit} học viên, phòng chỉ có {current.capacity} chỗ.
        </Typography.Text>
      ) : null}
    </div>
  )
}
