import { roomKey, roomStatuses } from '@shared/types/rooms'
import { listRooms } from '../services/rooms'
import { createHash } from 'node:crypto'
import { PERMISSIONS } from '@shared/constants/permissions'
import type {
  GenerateSessionsInput,
  SchedulePreview,
  ScheduleSlot,
  PlannedSession,
  SessionChoice
} from '@shared/types/dto'
import { queryOne, queryRows } from '../database/connection'
import { sessionStore } from '../services/session.store'
import { AppError } from '../utils/errors'

interface Occupied extends ScheduleSlot {
  id: number
  classId: number
  label: string
  teacherId: number | null
  teacher: string | null
}

interface SharedStudent {
  classId: number
  since: string
  name: string
}

export function validateHours(start: string, end: string) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/
  if (!time.test(start) || !time.test(end) || start >= end)
    throw AppError.validation('Nhập giờ hợp lệ theo dạng HH:mm, giờ kết thúc phải sau giờ bắt đầu.')
}

// Đọc một lần cho cả khoảng ngày, kể cả những ngày có thể dời đến.
export async function loadCalendar(
  classId: number,
  from: string,
  to: string,
  ignore = new Set<number>()
) {
  const rooms = await listRooms()
  const byKey = new Map(rooms.map((r) => [roomKey(r.code), r]))
  const roster = await queryRows<{ since: string }>(
    `SELECT e.enroll_date since FROM enrollments e JOIN students s ON s.id=e.student_id
    WHERE e.class_id=? AND e.status='studying' AND e.deleted_at IS NULL AND s.deleted_at IS NULL AND e.enroll_date<=?`,
    classId,
    to
  )
  const studentsOn = (date: string) => roster.filter((s) => s.since <= date).length
  const occupied = await queryRows<Occupied>(
    `
    SELECT cs.id,cs.class_id classId,cs.session_date sessionDate,cs.start_time startTime,
      cs.end_time endTime,COALESCE(NULLIF(TRIM(cs.room),''),cl.room) room,
      CONCAT(cl.code,' · ',cl.name) label,COALESCE(cs.teacher_id,cl.teacher_id) teacherId,t.full_name teacher
    FROM class_sessions cs JOIN classes cl ON cl.id=cs.class_id
    LEFT JOIN teachers t ON t.id=COALESCE(cs.teacher_id,cl.teacher_id)
    WHERE cs.session_date BETWEEN ? AND ? AND cs.deleted_at IS NULL AND cs.status<>'cancelled'
      AND cl.deleted_at IS NULL AND cl.status<>'cancelled'
    ORDER BY cs.session_date,cs.start_time,cs.id`,
    from,
    to
  )
  const students = await queryRows<SharedStudent>(
    `
    SELECT b.class_id classId,GREATEST(a.enroll_date,b.enroll_date) since,
      CONCAT(s.code,' · ',s.full_name) name
    FROM enrollments a JOIN enrollments b ON b.student_id=a.student_id AND b.class_id<>a.class_id
    JOIN students s ON s.id=a.student_id AND s.deleted_at IS NULL
    WHERE a.class_id=? AND a.status='studying' AND b.status='studying'
      AND a.deleted_at IS NULL AND b.deleted_at IS NULL AND a.enroll_date<=? AND b.enroll_date<=?
    ORDER BY b.class_id,s.id`,
    classId,
    to,
    to
  )
  const shared = new Map<number, SharedStudent[]>()
  for (const s of students) {
    if (!shared.has(s.classId)) shared.set(s.classId, [])
    shared.get(s.classId)!.push(s)
  }
  const days = new Map<string, Occupied[]>()
  const add = (s: Occupied) => {
    if (!days.has(s.sessionDate)) days.set(s.sessionDate, [])
    days.get(s.sessionDate)!.push(s)
  }
  for (const s of occupied) if (!ignore.has(s.id)) add(s)
  const showNames = sessionStore.has(PERMISSIONS.STUDENT_VIEW)
  function conflicts(slot: ScheduleSlot, teacherId: number | null) {
    const issues: string[] = []
    const key = roomKey(slot.room)
    const room = byKey.get(key)
    const label = 'Phòng ' + (room?.code ?? slot.room ?? '').replace(/^phòng\s+/i, '')
    if (key && !room) issues.push(label + ' chưa có trong danh mục.')
    if (room && room.status !== 'active') issues.push(label + ' · ' + roomStatuses[room.status])
    if (room?.capacity && studentsOn(slot.sessionDate) > room.capacity)
      issues.push(
        label +
          ' không đủ chỗ · ' +
          studentsOn(slot.sessionDate) +
          ' học viên / ' +
          room.capacity +
          ' chỗ'
      )
    for (const other of days.get(slot.sessionDate) ?? []) {
      if (other.startTime >= slot.endTime || other.endTime <= slot.startTime) continue
      const when = other.startTime + '–' + other.endTime
      if (other.classId === classId) {
        issues.push('Trùng buổi cùng lớp · ' + when)
        continue
      }
      const causes: string[] = []
      if (key && key === roomKey(other.room)) causes.push(label)
      if (teacherId && teacherId === other.teacherId)
        causes.push('Giáo viên ' + (other.teacher ?? ''))
      const names = shared.get(other.classId)?.filter((s) => s.since <= slot.sessionDate) ?? []
      if (names.length)
        causes.push(
          showNames ? 'Học viên ' + names.map((s) => s.name).join(', ') : names.length + ' học viên'
        )
      if (causes.length) issues.push(other.label + ' · ' + when + ' — ' + causes.join(' / '))
    }
    return issues
  }
  return {
    conflicts,
    studentsOn,
    availableRooms(slot: ScheduleSlot) {
      const n = studentsOn(slot.sessionDate)
      const busy = new Set(
        (days.get(slot.sessionDate) ?? [])
          .filter((s) => s.id !== 0 && s.startTime < slot.endTime && s.endTime > slot.startTime)
          .map((s) => roomKey(s.room))
      )
      return rooms
        .filter(
          (r) =>
            r.status === 'active' &&
            (r.capacity === null || r.capacity >= n) &&
            !busy.has(roomKey(r.code))
        )
        .sort((a, b) => (a.capacity ?? Infinity) - (b.capacity ?? Infinity))
        .map(({ code, capacity }) => ({ code, capacity }))
    },
    hasClass: (day: string) => days.get(day)?.some((s) => s.classId === classId),
    reserve: (slot: ScheduleSlot) =>
      add({ ...slot, classId, id: 0, label: '', teacher: null, teacherId: null })
  }
}

interface ClassPlan {
  startDate: string | null
  endDate: string | null
  room: string | null
  teacherId: number | null
  totalSessions: number
}

const dayString = (date: Date) => date.toISOString().slice(0, 10)
const dateOf = (s: string) => new Date(s + 'T00:00:00Z')
const next = (date: Date) => date.setUTCDate(date.getUTCDate() + 1)

function editedSlot(slot: ScheduleSlot, choice?: SessionChoice): ScheduleSlot | null {
  if (choice?.action === 'skip') return null
  const updated = { ...slot }
  if (choice?.action === 'room' || choice?.action === 'both') {
    if (typeof choice.room !== 'string' || !choice.room.trim() || choice.room.trim().length > 255)
      throw AppError.validation('Nhập tên phòng mới, tối đa 255 ký tự.')
    updated.room = choice.room.trim()
  }
  if (choice?.action === 'time' || choice?.action === 'both') {
    updated.startTime = choice.startTime ?? ''
    updated.endTime = choice.endTime ?? ''
  }
  validateHours(updated.startTime, updated.endTime)
  return updated
}

export async function planSessions(input: GenerateSessionsInput, commit = false) {
  if (
    !Number.isSafeInteger(input?.classId) ||
    input.classId <= 0 ||
    (input.replaceExisting !== undefined && typeof input.replaceExisting !== 'boolean') ||
    (input.weekdaysOnly !== undefined && typeof input.weekdaysOnly !== 'boolean') ||
    (input.choices !== undefined && !Array.isArray(input.choices))
  )
    throw AppError.validation('Yêu cầu sinh lịch không hợp lệ.')
  const cls = await queryOne<ClassPlan>(
    `
    SELECT cl.start_date startDate,cl.end_date endDate,cl.room,cl.teacher_id teacherId,
      COALESCE(cl.planned_sessions,co.total_sessions) totalSessions
    FROM classes cl JOIN courses co ON co.id=cl.course_id
    WHERE cl.id=? AND cl.deleted_at IS NULL AND cl.status<>'cancelled'${commit ? ' FOR UPDATE OF cl' : ''}`,
    input.classId
  )
  if (!cls) throw AppError.notFound('Lớp học')
  if (!cls.startDate) throw AppError.validation('Lớp chưa có ngày bắt đầu.')
  const weekly = await queryRows<Omit<ScheduleSlot, 'sessionDate'> & { weekday: number }>(
    `
    SELECT weekday,start_time startTime,end_time endTime,room FROM class_schedules
    WHERE class_id=? AND deleted_at IS NULL ORDER BY weekday,start_time,id`,
    input.classId
  )
  if (!weekly.length) throw AppError.validation('Lớp chưa khai báo khung giờ học hằng tuần.')
  const previous = await queryRows<{
    id: number
    sessionDate: string
    startTime: string
    generatedFrom: string | null
    removable: number
  }>(
    `
    SELECT cs.id,cs.session_date sessionDate,cs.start_time startTime,cs.generated_from generatedFrom,
      (cs.status='scheduled' AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.session_id=cs.id AND a.deleted_at IS NULL)) removable
    FROM class_sessions cs WHERE cs.class_id=? AND cs.deleted_at IS NULL ORDER BY cs.id${commit ? ' FOR UPDATE OF cs' : ''}`,
    input.classId
  )
  const replaced = new Set(
    previous.filter((s) => input.replaceExisting && s.removable).map((s) => s.id)
  )
  const kept = previous.filter((s) => !replaced.has(s.id))
  const keys = new Set(kept.map((s) => s.sessionDate + '|' + s.startTime))
  for (const s of kept) if (s.generatedFrom) keys.add(s.generatedFrom)
  const limit = dateOf(cls.startDate)
  limit.setUTCFullYear(limit.getUTCFullYear() + 2)
  const until = cls.endDate && cls.endDate < dayString(limit) ? cls.endDate : dayString(limit)
  const target = cls.totalSessions > 0 ? cls.totalSessions : null
  const capacity = (target ?? 999) - kept.length
  const choices = new Map<string, SessionChoice>()
  for (const c of input.choices ?? []) {
    if (
      !c ||
      typeof c.key !== 'string' ||
      choices.has(c.key) ||
      !['auto', 'room', 'time', 'both', 'skip'].includes(c.action)
    )
      throw AppError.validation('Phương án xử lý buổi học không hợp lệ.')
    choices.set(c.key, c)
  }
  const rows: PlannedSession[] = []
  for (const d = dateOf(cls.startDate); rows.length < capacity && dayString(d) <= until; next(d)) {
    const sessionDate = dayString(d)
    for (const s of weekly) {
      if (s.weekday !== d.getUTCDay() || rows.length >= capacity) continue
      const key = sessionDate + '|' + s.startTime
      if (keys.has(key)) continue
      keys.add(key)
      const original = {
        sessionDate,
        startTime: s.startTime,
        endTime: s.endTime,
        room: s.room?.trim() || cls.room?.trim() || null
      }
      rows.push({
        key,
        original,
        slot: editedSlot(original, choices.get(key)),
        students: 0,
        availableRooms: [],
        originalConflicts: [],
        conflicts: []
      })
    }
  }
  if ([...choices.keys()].some((key) => !rows.some((r) => r.key === key)))
    throw AppError.conflict('Lịch đã thay đổi. Hãy tải lại lịch dự kiến.')
  const calendar = await loadCalendar(input.classId, cls.startDate, until, replaced)
  // Giữ các buổi cố định trước để buổi dời không chiếm chỗ của buổi khác.
  for (const r of rows) {
    r.originalConflicts = calendar.conflicts(r.original, cls.teacherId)
    if (!r.slot || choices.get(r.key)?.action === 'auto') continue
    r.conflicts = calendar.conflicts(r.slot, cls.teacherId)
    calendar.reserve(r.slot)
  }
  for (const r of rows) {
    if (!r.slot || choices.get(r.key)?.action !== 'auto') continue
    const cursor = dateOf(r.original.sessionDate)
    next(cursor)
    let found = false
    for (; dayString(cursor) <= until; next(cursor)) {
      if (input.weekdaysOnly && !weekly.some((s) => s.weekday === cursor.getUTCDay())) continue
      const sessionDate = dayString(cursor)
      if (calendar.hasClass(sessionDate)) continue
      const candidate = { ...r.original, sessionDate }
      if (!calendar.conflicts(candidate, cls.teacherId).length) {
        r.slot = candidate
        calendar.reserve(candidate)
        found = true
        break
      }
    }
    if (!found) r.conflicts = ['Không còn ngày phù hợp trong thời hạn lớp. Chọn cách xử lý khác.']
  }
  for (const row of rows) {
    const slot = row.slot ?? row.original
    row.students = calendar.studentsOn(slot.sessionDate)
    row.availableRooms = calendar.availableRooms(slot)
  }
  const version = createHash('sha256')
    .update(JSON.stringify({ cls, weekly, previous, rows }))
    .digest('hex')
  const preview: SchedulePreview = { rows, existing: kept.length, target, until, version }
  return { preview, replaced, teacherId: cls.teacherId }
}
