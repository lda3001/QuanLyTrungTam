import { execute, inScheduleTransaction, queryRows } from '../database/connection'
import {
  roomKey,
  roomStatuses,
  type Room,
  type RoomBooking,
  type RoomInput
} from '@shared/types/rooms'
import { AppError } from '../utils/errors'
import { audit } from './audit'
import { sessionStore } from './session.store'
import { PERMISSIONS as P } from '@shared/constants/permissions'

export async function importLegacyRooms() {
  await inScheduleTransaction(async () => {
    const old = await queryRows<{ room: string }>(`
      SELECT room FROM (
        SELECT room FROM classes UNION SELECT room FROM class_schedules UNION SELECT room FROM class_sessions
      ) x WHERE TRIM(room)<>'' ORDER BY room`)
    const now = Date.now()
    for (const { room } of old) {
      const code = room.trim()
      if (!code || code.length > 255 || roomKey(code).length > 255) continue
      await execute(
        `INSERT INTO rooms(room_key,code,name,created_at,updated_at)
        VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE id=rooms.id`,
        roomKey(code),
        code,
        code,
        now,
        now
      )
    }
  })
}

export const listRooms = () =>
  queryRows<Room>(`
  SELECT id,code,name,location,capacity,COALESCE(equipment,'') equipment,
    COALESCE(note,'') note,status,updated_at updatedAt FROM rooms WHERE deleted_at IS NULL ORDER BY code`)

export async function roomDirectory() {
  if (!sessionStore.isAuthenticated()) throw AppError.unauthorized()
  if (
    ![P.SCHEDULE_MANAGE, P.SCHEDULE_VIEW, P.CLASS_CREATE, P.CLASS_UPDATE].some((p) =>
      sessionStore.has(p)
    )
  )
    throw AppError.forbidden()
  return listRooms()
}

export async function validateClassRooms(input: {
  room?: string | null
  schedules?: { room?: string | null }[]
}) {
  const codes = [input.room, ...(input.schedules ?? []).map((s) => s.room)].filter(Boolean)
  if (!codes.length) return
  const rooms = await listRooms()
  for (const code of codes) {
    const room = rooms.find((r) => roomKey(r.code) === roomKey(code))
    if (!room) throw AppError.validation('Phòng ' + code + ' chưa có trong danh mục.')
    if (room.status !== 'active')
      throw AppError.conflict(
        'Phòng ' + code + ' đang ' + roomStatuses[room.status].toLowerCase() + '.'
      )
  }
}

export async function saveRoom(input: RoomInput | Room) {
  return inScheduleTransaction(async () => {
    const clean = (v: unknown, max = 255) => {
      if (typeof v !== 'string' || v.trim().length > max)
        throw AppError.validation('Thông tin phòng không hợp lệ.')
      return v.trim()
    }
    const code = clean(input?.code),
      name = clean(input.name),
      key = roomKey(code)
    if (!code || !name || key.length > 255)
      throw AppError.validation('Nhập mã và tên phòng hợp lệ.')
    const { capacity, status } = input
    if (capacity !== null && (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000))
      throw AppError.validation('Sức chứa phải từ 1 đến 100.000 chỗ.')
    if (typeof status !== 'string' || !Object.hasOwn(roomStatuses, status))
      throw AppError.validation('Trạng thái phòng không hợp lệ.')
    const rooms = await listRooms()
    const values = [
      name,
      clean(input.location),
      capacity,
      clean(input.equipment, 2000),
      clean(input.note, 2000),
      status
    ]
    const now = Date.now()
    let id: number
    if ('id' in input) {
      id = input.id
      const prev = rooms.find((r) => r.id === id)
      if (!prev || prev.updatedAt !== input.updatedAt)
        throw AppError.conflict('Phòng đã thay đổi. Hãy mở lại thông tin phòng.')
      if (prev.code !== code) throw AppError.validation('Mã phòng đã lưu không thể thay đổi.')
      await execute(
        'UPDATE rooms SET name=?,location=?,capacity=?,equipment=?,note=?,status=?,updated_at=? WHERE id=?',
        ...values,
        Math.max(now, prev.updatedAt + 1),
        id
      )
    } else {
      if (rooms.some((r) => roomKey(r.code) === key))
        throw AppError.duplicate('Mã phòng đã tồn tại.')
      id = (
        await execute(
          `INSERT INTO rooms(room_key,code,name,location,capacity,equipment,note,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?)`,
          key,
          code,
          ...values,
          now,
          now
        )
      ).insertId
    }
    await audit(
      'id' in input ? 'update' : 'create',
      'rooms',
      id,
      'Phòng ' + code + ' · ' + roomStatuses[status],
      { capacity, status }
    )
    return id
  })
}

export async function roomBookings(from: string, to: string) {
  const valid = (s: string) =>
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().startsWith(s)
  if (!valid(from) || !valid(to) || from > to || Date.parse(to) - Date.parse(from) > 366 * 86400000)
    throw AppError.validation('Chọn khoảng thời gian tối đa một năm.')
  return queryRows<RoomBooking>(
    `SELECT cs.id,COALESCE(NULLIF(TRIM(cs.room),''),cl.room) room,
    CONCAT(cl.code,' · ',cl.name) label,t.full_name teacher,cs.session_date sessionDate,
    cs.start_time startTime,cs.end_time endTime,cs.status,
    (SELECT COUNT(*) FROM enrollments e JOIN students s ON s.id=e.student_id AND s.deleted_at IS NULL
      WHERE e.class_id=cl.id AND e.status='studying' AND e.deleted_at IS NULL AND e.enroll_date<=cs.session_date) students
    FROM class_sessions cs JOIN classes cl ON cl.id=cs.class_id
    LEFT JOIN teachers t ON t.id=COALESCE(cs.teacher_id,cl.teacher_id)
    WHERE cs.session_date BETWEEN ? AND ? AND cs.deleted_at IS NULL AND cs.status<>'cancelled'
    AND cl.deleted_at IS NULL AND cl.status<>'cancelled' AND COALESCE(NULLIF(TRIM(cs.room),''),cl.room) IS NOT NULL
    ORDER BY cs.session_date,cs.start_time,cs.id`,
    from,
    to
  )
}
