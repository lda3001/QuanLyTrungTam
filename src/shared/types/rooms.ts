export const roomStatuses = {
  active: 'Hoạt động',
  maintenance: 'Bảo trì',
  inactive: 'Ngừng sử dụng'
}

export type RoomInput = {
  code: string
  name: string
  location: string
  capacity: number | null
  equipment: string
  note: string
  status: keyof typeof roomStatuses
}
export type Room = RoomInput & { id: number; updatedAt: number }
export type RoomBooking = {
  id: number
  room: string
  label: string
  teacher: string | null
  sessionDate: string
  startTime: string
  endTime: string
  students: number
  status: string
}

export function matchesRoomSearch(search: string, code: string, ...fields: string[]) {
  const keyword = search.trim().toLowerCase()
  return (
    roomKey(code).includes(roomKey(search)) ||
    [code, ...fields].some((field) => field.toLowerCase().includes(keyword))
  )
}

// Giữ văn bản gốc trên chứng từ và lịch. Chỉ chuẩn hóa khóa so sánh.
export function roomKey(name?: string | null) {
  return (name ?? '')
    .normalize('NFC')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .replace(/^(?:PHÒNG|PHONG|P)\s*\.?\s*(?=\d)/u, 'P')
}
