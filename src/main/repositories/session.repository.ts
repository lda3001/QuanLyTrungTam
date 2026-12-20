import { loadCalendar, planSessions, validateHours } from './session-plan'
import { inScheduleTransaction } from '../database/connection'
import { BaseRepository } from './base.repository'
import { AppError } from '../utils/errors'
import type { ClassSession, ClassSessionDetail } from '@shared/types/entities'
import type {
  GenerateSessionsInput,
  MoveSessionInput,
  SessionInput,
  SessionQuery
} from '@shared/types/dto'

const SESSION_COLUMNS = `
  cs.id, cs.class_id AS classId, cs.session_date AS sessionDate,
  cs.start_time AS startTime, cs.end_time AS endTime, COALESCE(NULLIF(TRIM(cs.room),''),cl.room) room,
  cs.teacher_id AS teacherId, cs.topic, cs.status, cs.note,
  cs.created_at AS createdAt, cs.updated_at AS updatedAt, cs.deleted_at AS deletedAt,
  cl.name AS className, co.name AS courseName,
  COALESCE(t.full_name, tc.full_name) AS teacherName,
  (SELECT COUNT(*) FROM attendance a
    WHERE a.session_id = cs.id AND a.deleted_at IS NULL AND a.status IN ('present','late')) AS attendedCount,
  (SELECT COUNT(*) FROM enrollments e
    WHERE e.class_id = cs.class_id
      AND e.deleted_at IS NULL
      AND (
        e.status = 'studying'
        OR (
          cl.status IN ('finished','cancelled')
          AND (
            e.status = 'completed'
            OR EXISTS (
              SELECT 1 FROM attendance old_a
              WHERE old_a.session_id = cs.id
                AND old_a.student_id = e.student_id
                AND old_a.deleted_at IS NULL
            )
          )
        )
      )) AS totalStudents`

type SessionSlot = Pick<
  SessionInput,
  'classId' | 'sessionDate' | 'startTime' | 'endTime' | 'room' | 'teacherId' | 'status'
>

export class SessionRepository extends BaseRepository<ClassSession> {
  protected readonly tableName = 'class_sessions'
  protected readonly selectColumns = `
    id, class_id AS classId, session_date AS sessionDate, start_time AS startTime,
    end_time AS endTime, room, teacher_id AS teacherId, topic, status, note,
    created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt`

  /**
   * Lịch học theo khoảng ngày. Không phân trang: lịch tuần/tháng luôn bị chặn
   * bởi khoảng thời gian nên số dòng đã tự giới hạn.
   */
  async list(query: SessionQuery): Promise<ClassSessionDetail[]> {
    const where: string[] = ['cs.deleted_at IS NULL']
    const params: (string | number)[] = []

    if (query.classId) {
      where.push('cs.class_id = ?')
      params.push(query.classId)
    }
    if (query.teacherId) {
      // Buổi lẻ có thể đổi giáo viên; nếu không đổi thì lấy theo giáo viên của lớp
      where.push('COALESCE(cs.teacher_id, cl.teacher_id) = ?')
      params.push(query.teacherId)
    }
    if (query.from) {
      where.push('cs.session_date >= ?')
      params.push(query.from)
    }
    if (query.to) {
      where.push('cs.session_date <= ?')
      params.push(query.to)
    }
    if (query.status) {
      where.push('cs.status = ?')
      params.push(query.status)
    }

    return await this.queryRows<ClassSessionDetail>(
      `SELECT ${SESSION_COLUMNS}
         FROM class_sessions cs
         JOIN classes cl ON cl.id = cs.class_id
         JOIN courses co ON co.id = cl.course_id
         LEFT JOIN teachers t ON t.id = cs.teacher_id
         LEFT JOIN teachers tc ON tc.id = cl.teacher_id
         WHERE ${where.join(' AND ')}
         ORDER BY cs.session_date, cs.start_time`,
      ...params
    )
  }

  async detail(id: number): Promise<ClassSessionDetail> {
    const row = await this.queryOne<ClassSessionDetail>(
      `SELECT ${SESSION_COLUMNS}
         FROM class_sessions cs
         JOIN classes cl ON cl.id = cs.class_id
         JOIN courses co ON co.id = cl.course_id
         LEFT JOIN teachers t ON t.id = cs.teacher_id
         LEFT JOIN teachers tc ON tc.id = cl.teacher_id
         WHERE cs.id = ? AND cs.deleted_at IS NULL`,
      id
    )

    if (!row) throw AppError.notFound('Buổi học')
    return row
  }

  private async checkClass(classId: number): Promise<void> {
    if (
      !(await this.queryOne(
        "SELECT 1 FROM classes WHERE id=? AND deleted_at IS NULL AND status <> 'cancelled'",
        classId
      ))
    )
      throw AppError.conflict('Lớp đã hủy hoặc không còn tồn tại.')
  }

  override async softDelete(id: number): Promise<boolean> {
    return inScheduleTransaction(async () => {
      const current = await this.findByIdForUpdate(id)
      if (!current) return false
      await this.checkClass(current.classId)
      await this.assertDeletable(id)
      return super.softDelete(id)
    })
  }

  async create(input: SessionInput): Promise<ClassSession> {
    return inScheduleTransaction(async () => {
      await this.assertSlotAvailable(input)

      const now = Date.now()
      const res = await this.execute(
        `INSERT INTO class_sessions
          (class_id, session_date, start_time, end_time, room, teacher_id, topic, status, note,
           created_at, updated_at, deleted_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)`,
        input.classId,
        input.sessionDate,
        input.startTime,
        input.endTime,
        input.room?.trim() || null,
        input.teacherId ?? null,
        input.topic?.trim() || null,
        input.status,
        input.note?.trim() || null,
        now,
        now
      )

      return this.findByIdOrFail(Number(res.insertId), 'Buổi học')
    })
  }

  async update(id: number, input: SessionInput): Promise<ClassSession> {
    return inScheduleTransaction(async () => {
      const current = await this.findByIdForUpdate(id)
      if (!current) throw AppError.notFound('Buổi học')
      await this.checkClass(current.classId)
      await this.assertSlotAvailable(input, id)

      await this.execute(
        `UPDATE class_sessions SET
           generated_from = IF(class_id = ?, generated_from, NULL),
           class_id = ?, session_date = ?, start_time = ?, end_time = ?, room = ?,
           teacher_id = ?, topic = ?, status = ?, note = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
        input.classId,
        input.classId,
        input.sessionDate,
        input.startTime,
        input.endTime,
        input.room?.trim() || null,
        input.teacherId ?? null,
        input.topic?.trim() || null,
        input.status,
        input.note?.trim() || null,
        Date.now(),
        id
      )

      return this.findByIdOrFail(id, 'Buổi học')
    })
  }

  /** Kéo–thả trên lịch: chỉ đổi ngày giờ, giữ nguyên các thông tin khác */
  async move(input: MoveSessionInput): Promise<ClassSession> {
    const { id, sessionDate, startTime, endTime } = input
    return inScheduleTransaction(async () => {
      const current = await this.findByIdForUpdate(id)
      if (!current) throw AppError.notFound('Buổi học')
      if (current.status === 'done') {
        throw AppError.conflict('Buổi học đã dạy xong, không thể dời lịch.')
      }
      await this.assertSlotAvailable({ ...current, sessionDate, startTime, endTime }, id)

      await this.execute(
        `UPDATE class_sessions SET session_date = ?, start_time = ?, end_time = ?, updated_at = ?
         WHERE id = ? AND deleted_at IS NULL`,
        sessionDate,
        startTime,
        endTime,
        Date.now(),
        id
      )

      return this.findByIdOrFail(id, 'Buổi học')
    })
  }

  /** Hai buổi liền nhau được phép. Kiểm tra lớp, phòng, giáo viên và học viên nếu chồng giờ. */
  private async assertSlotAvailable(
    slot: SessionSlot,
    excludeId: number | null = null
  ): Promise<void> {
    const { classId, sessionDate, startTime, endTime, status } = slot
    validateHours(startTime, endTime)
    await this.checkClass(classId)
    if (status === 'cancelled') {
      await this.execute(
        `UPDATE classes SET planned_sessions = NULLIF((SELECT COUNT(*) FROM class_sessions
        WHERE class_id=? AND deleted_at IS NULL),0) WHERE id=? AND planned_sessions IS NULL`,
        classId,
        classId
      )
      return
    }

    const cls = await this.queryOne<{ teacherId: number | null; room: string | null }>(
      'SELECT teacher_id teacherId,room FROM classes WHERE id=?',
      classId
    )
    const calendar = await loadCalendar(
      classId,
      sessionDate,
      sessionDate,
      new Set(excludeId ? [excludeId] : [])
    )
    const issues = calendar.conflicts(
      { sessionDate, startTime, endTime, room: slot.room?.trim() || cls?.room || null },
      slot.teacherId ?? cls?.teacherId ?? null
    )
    if (issues.length)
      throw AppError.conflict('Trùng lịch ngày ' + sessionDate + ' · ' + issues.join('; '))
  }

  /** Đổi giáo viên của lớp cũng đổi người dạy ở các buổi theo phân công mặc định. */
  async assertClassTeacherAvailable(classId: number, teacherId: number): Promise<void> {
    const conflict = await this.queryOne<
      Pick<ClassSession, 'sessionDate' | 'startTime' | 'endTime'>
    >(
      `SELECT cs.session_date AS sessionDate, cs.start_time AS startTime, cs.end_time AS endTime
         FROM class_sessions cs
         JOIN class_sessions other ON other.session_date = cs.session_date
          AND other.start_time < cs.end_time AND other.end_time > cs.start_time
          AND other.id <> cs.id AND other.deleted_at IS NULL AND other.status <> 'cancelled'
         JOIN classes cl ON cl.id = other.class_id AND cl.deleted_at IS NULL
        WHERE cs.class_id = ? AND cs.teacher_id IS NULL
          AND cs.deleted_at IS NULL AND cs.status = 'scheduled'
          AND COALESCE(other.teacher_id, IF(other.class_id = cs.class_id, ?, cl.teacher_id)) = ?
        ORDER BY cs.session_date, cs.start_time
        LIMIT 1`,
      classId,
      teacherId,
      teacherId
    )
    if (conflict) {
      const { sessionDate, startTime, endTime } = conflict
      throw AppError.conflict(
        `Giáo viên đã có buổi học trùng khung giờ ${startTime}–${endTime} ngày ${sessionDate}.`
      )
    }
  }

  async assertDeletable(id: number): Promise<void> {
    const row = (await this.queryOne(
      `SELECT COUNT(*) AS c FROM attendance WHERE session_id = ? AND deleted_at IS NULL`,
      id
    )) as { c: number }

    if (row.c > 0) {
      throw AppError.conflict('Buổi học đã có dữ liệu điểm danh, không thể xoá.')
    }
  }

  async preview(input: GenerateSessionsInput) {
    return (await planSessions(input)).preview
  }

  async generate(input: GenerateSessionsInput): Promise<number> {
    return inScheduleTransaction(async () => {
      const { preview, teacherId, replaced } = await planSessions(input, true)
      if (
        (input.version !== undefined || input.choices?.length) &&
        input.version !== preview.version
      )
        throw AppError.conflict('Lịch đã thay đổi. Hãy tải lại lịch dự kiến trước khi lưu.')
      const blocked = preview.rows.find((r) => r.conflicts.length)
      if (blocked)
        throw AppError.conflict(
          'Trùng lịch ngày ' + blocked.original.sessionDate + ' · ' + blocked.conflicts.join('; ')
        )
      const slots = preview.rows
        .flatMap((r) => (r.slot ? [{ ...r.slot, generatedFrom: r.key }] : []))
        .sort(
          (a, b) =>
            a.sessionDate.localeCompare(b.sessionDate) || a.startTime.localeCompare(b.startTime)
        )
      if (!slots.length) return 0
      const now = Date.now()
      for (const id of replaced)
        await this.execute(
          'UPDATE class_sessions SET deleted_at=?,updated_at=? WHERE id=?',
          now,
          now,
          id
        )
      for (const [index, s] of slots.entries()) {
        await this.execute(
          `INSERT INTO class_sessions
          (class_id,generated_from,session_date,start_time,end_time,room,teacher_id,topic,status,created_at,updated_at)
          VALUES (?,?,?,?,?,?,?,?,'scheduled',?,?)`,
          input.classId,
          s.generatedFrom,
          s.sessionDate,
          s.startTime,
          s.endTime,
          s.room,
          teacherId,
          'Buổi ' + (preview.existing + index + 1),
          now,
          now
        )
      }
      return slots.length
    })
  }
}

export const sessionRepository = new SessionRepository()
