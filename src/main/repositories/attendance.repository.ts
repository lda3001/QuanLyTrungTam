import { BaseRepository } from './base.repository'
import { AppError } from '../utils/errors'
import { likeParam, normalizePage, toPageResult } from '../utils/pagination'
import type { PageResult } from '@shared/types/common'
import type { Attendance, AttendanceDetail } from '@shared/types/entities'
import type {
  AttendanceGridQuery,
  AttendanceGridResult,
  AttendanceGridSession,
  AttendanceGridStudent,
  AttendanceHistoryQuery,
  AttendanceHistoryRow,
  MarkAttendanceInput,
  MarkMultiAttendanceInput
} from '@shared/types/dto'
import type { AttendanceStatus } from '@shared/constants/enums'

export class AttendanceRepository extends BaseRepository<Attendance> {
  protected readonly tableName = 'attendance'
  protected readonly selectColumns = `
    id, session_id AS sessionId, student_id AS studentId, status, note,
    marked_by AS markedBy, marked_at AS markedAt,
    created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt`

  /**
   * Bảng điểm danh của một buổi.
   *
   * Trả về TẤT CẢ học viên đang theo học của lớp (LEFT JOIN từ enrollments),
   * kể cả người chưa được điểm danh — giáo viên mở lên là thấy đủ danh sách,
   * mặc định trạng thái "có mặt" ở phía UI.
   */
  async bySession(sessionId: number): Promise<AttendanceDetail[]> {
    const session = await this.queryOne<{ classId: number; classStatus: string }>(
      `SELECT cs.class_id AS classId, cl.status AS classStatus
         FROM class_sessions cs
         JOIN classes cl ON cl.id = cs.class_id
         WHERE cs.id = ? AND cs.deleted_at IS NULL AND cl.deleted_at IS NULL`,
      sessionId
    )
    if (!session) throw AppError.notFound('Buổi học')

    return await this.queryRows<AttendanceDetail>(
      `SELECT
           COALESCE(a.id, 0) AS id,
           ? AS sessionId,
           s.id AS studentId,
           COALESCE(a.status, 'present') AS status,
           a.note,
           a.marked_by AS markedBy,
           COALESCE(a.marked_at, 0) AS markedAt,
           COALESCE(a.created_at, 0) AS createdAt,
           COALESCE(a.updated_at, 0) AS updatedAt,
           NULL AS deletedAt,
           s.code AS studentCode,
           s.full_name AS studentName
         FROM enrollments e
         JOIN students s ON s.id = e.student_id
         LEFT JOIN attendance a ON a.student_id = s.id AND a.session_id = ? AND a.deleted_at IS NULL
         WHERE e.class_id = ? AND e.deleted_at IS NULL
           AND (
             e.status = 'studying'
             OR (? IN ('finished','cancelled') AND (e.status = 'completed' OR a.id IS NOT NULL))
           )
         ORDER BY s.full_name`,
      sessionId,
      sessionId,
      session.classId,
      session.classStatus
    )
  }

  /**
   * Ghi điểm danh. Dùng UPSERT theo cặp (session_id, student_id) nên điểm danh
   * lại nhiều lần vẫn chỉ có một dòng — lịch sử sửa nằm ở bảng logs.
   */
  async mark(input: MarkAttendanceInput, markedBy: number | null): Promise<number> {
    return this.transaction(async () => {
      const session = await this.queryOne<{
        id: number
        status: string
        sessionDate: string
        classStatus: string
      }>(
        `SELECT cs.id, cs.status, cs.session_date AS sessionDate, cl.status AS classStatus
           FROM class_sessions cs
           JOIN classes cl ON cl.id = cs.class_id
           WHERE cs.id = ? AND cs.deleted_at IS NULL AND cl.deleted_at IS NULL FOR UPDATE OF cs`,
        input.sessionId
      )
      if (!session) throw AppError.notFound('Buổi học')
      if (['finished','cancelled'].includes(session.classStatus)) {
        throw AppError.conflict(
          'Lớp học đã kết thúc. Điểm danh cũ chỉ được phép xem và xuất dữ liệu.'
        )
      }
      if (session.status === 'cancelled') {
        throw AppError.conflict('Buổi học đã bị huỷ, không thể điểm danh.')
      }
      if (session.sessionDate > localDateYmd()) {
        throw AppError.conflict(
          'Chưa đến ngày học. Chỉ có thể điểm danh từ đúng ngày diễn ra buổi học.'
        )
      }

      const now = Date.now()
      const upsert = `INSERT INTO attendance
          (session_id, student_id, status, note, marked_by, marked_at, created_at, updated_at, deleted_at)
         VALUES (?,?,?,?,?,?,?,?,NULL)
         ON DUPLICATE KEY UPDATE
           status = VALUES(status),
           note = VALUES(note),
           marked_by = VALUES(marked_by),
           marked_at = VALUES(marked_at),
           updated_at = VALUES(updated_at),
           deleted_at = NULL`

      for (const item of input.items) {
        await this.execute(
          upsert,
          input.sessionId,
          item.studentId,
          item.status,
          item.note?.trim() || null,
          markedBy,
          now,
          now,
          now
        )
      }

      // Điểm danh xong nghĩa là buổi học đã diễn ra
      await this.execute(
        `UPDATE class_sessions SET status = 'done', updated_at = ? WHERE id = ? AND status = 'scheduled'`,
        now,
        input.sessionId
      )

      return input.items.length
    })
  }

  /**
   * Bảng điểm danh nhiều buổi (dạng lưới) cho một lớp trong khoảng ngày.
   *
   * Trả riêng ba phần — danh sách buổi (cột), danh sách học viên đang theo học
   * (hàng) và map trạng thái đã chấm — để phía xuất Excel tự dựng lưới. Học
   * viên và buổi lấy đầy đủ kể cả khi chưa điểm danh, nên file xuất ra khớp với
   * đúng sĩ số hiện tại của lớp.
   */
  async grid(query: AttendanceGridQuery): Promise<AttendanceGridResult> {
    const cls = await this.queryOne<{ className: string; classStatus: string; courseName: string }>(
      `SELECT cl.name AS className, cl.status AS classStatus, co.name AS courseName
         FROM classes cl
         JOIN courses co ON co.id = cl.course_id
         WHERE cl.id = ? AND cl.deleted_at IS NULL`,
      query.classId
    )
    if (!cls) throw AppError.notFound('Lớp học')

    const sessWhere: string[] = ['class_id = ?', 'deleted_at IS NULL', "status != 'cancelled'"]
    const sessParams: unknown[] = [query.classId]
    if (query.from) {
      sessWhere.push('session_date >= ?')
      sessParams.push(query.from)
    }
    if (query.to) {
      sessWhere.push('session_date <= ?')
      sessParams.push(query.to)
    }

    const sessions = await this.queryRows<AttendanceGridSession>(
      `SELECT id, session_date AS sessionDate, start_time AS startTime, end_time AS endTime
         FROM class_sessions
         WHERE ${sessWhere.join(' AND ')}
         ORDER BY session_date, start_time`,
      ...(sessParams as never[])
    )

    const students = await this.queryRows<AttendanceGridStudent>(
      `SELECT s.id AS studentId, s.code AS studentCode, s.full_name AS studentName,
                s.school_class AS schoolClass, s.guardian_phone AS guardianPhone
         FROM enrollments e
         JOIN students s ON s.id = e.student_id
         WHERE e.class_id = ? AND e.deleted_at IS NULL
           AND (
             e.status = 'studying'
             OR (
               ? IN ('finished','cancelled')
               AND (
                 e.status = 'completed'
                 OR EXISTS (
                   SELECT 1
                   FROM attendance old_a
                   JOIN class_sessions old_cs ON old_cs.id = old_a.session_id
                   WHERE old_a.student_id = e.student_id
                     AND old_a.deleted_at IS NULL
                     AND old_cs.class_id = e.class_id
                 )
               )
             )
           )
         ORDER BY s.full_name`,
      query.classId,
      cls.classStatus
    )

    const marks: Record<number, Record<number, AttendanceStatus>> = {}
    if (sessions.length > 0) {
      const placeholders = sessions.map(() => '?').join(',')
      const rows = await this.queryRows<{
        sessionId: number
        studentId: number
        status: AttendanceStatus
      }>(
        `SELECT session_id AS sessionId, student_id AS studentId, status
           FROM attendance
           WHERE session_id IN (${placeholders}) AND deleted_at IS NULL`,
        ...(sessions.map((s) => s.id) as never[])
      )

      for (const r of rows) {
        ;(marks[r.studentId] ??= {})[r.sessionId] = r.status
      }
    }

    return { className: cls.className, courseName: cls.courseName, sessions, students, marks }
  }

  /**
   * Ghi điểm danh cho nhiều buổi trong một transaction. Bỏ qua buổi đã huỷ
   * thay vì ném lỗi — người dùng nhập từ file nên không nên dừng toàn bộ.
   * Trả về tổng số bản ghi đã upsert.
   */
  async markMulti(input: MarkMultiAttendanceInput, markedBy: number | null): Promise<number> {
    return this.transaction(async () => {
      const now = Date.now()
      const today = localDateYmd()
      const upsert = `INSERT INTO attendance
          (session_id, student_id, status, note, marked_by, marked_at, created_at, updated_at, deleted_at)
         VALUES (?,?,?,?,?,?,?,?,NULL)
         ON DUPLICATE KEY UPDATE
           status = VALUES(status),
           note = VALUES(note),
           marked_by = VALUES(marked_by),
           marked_at = VALUES(marked_at),
           updated_at = VALUES(updated_at),
           deleted_at = NULL`
      const doneSession = `UPDATE class_sessions SET status = 'done', updated_at = ? WHERE id = ? AND status = 'scheduled'`

      let total = 0
      for (const sess of input.sessions) {
        const session = await this.queryOne<{
          id: number
          status: string
          sessionDate: string
          classStatus: string
        }>(
          `SELECT cs.id, cs.status, cs.session_date AS sessionDate, cl.status AS classStatus
             FROM class_sessions cs
             JOIN classes cl ON cl.id = cs.class_id
             WHERE cs.id = ? AND cs.deleted_at IS NULL AND cl.deleted_at IS NULL FOR UPDATE OF cs`,
          sess.sessionId
        )
        if (!session || session.status === 'cancelled') continue
        if (['finished','cancelled'].includes(session.classStatus)) {
          throw AppError.conflict(
            'Lớp học đã kết thúc. Không thể nhập hoặc chỉnh sửa điểm danh cũ.'
          )
        }
        if (session.sessionDate > today) {
          throw AppError.conflict(
            'File có buổi học chưa đến ngày. Chỉ có thể nhập điểm danh cho các buổi đã diễn ra.'
          )
        }

        for (const item of sess.items) {
          await this.execute(
            upsert,
            sess.sessionId,
            item.studentId,
            item.status,
            item.note?.trim() || null,
            markedBy,
            now,
            now,
            now
          )
          total++
        }
        await this.execute(doneSession, now, sess.sessionId)
      }
      return total
    })
  }

  async history(query: AttendanceHistoryQuery): Promise<PageResult<AttendanceHistoryRow>> {
    const p = normalizePage(query)
    const where: string[] = ['a.deleted_at IS NULL']
    const params: (string | number)[] = []

    const kw = likeParam(query.keyword)
    if (kw) {
      where.push(
        `(s.code COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR s.full_name COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR cl.name COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!')`
      )
      params.push(kw, kw, kw)
    }
    if (query.studentId) {
      where.push('a.student_id = ?')
      params.push(query.studentId)
    }
    if (query.classId) {
      where.push('cs.class_id = ?')
      params.push(query.classId)
    }
    if (query.status) {
      where.push('a.status = ?')
      params.push(query.status)
    }
    if (query.from) {
      where.push('cs.session_date >= ?')
      params.push(query.from)
    }
    if (query.to) {
      where.push('cs.session_date <= ?')
      params.push(query.to)
    }

    const whereSql = where.join(' AND ')
    const fromSql = `
      FROM attendance a
      JOIN class_sessions cs ON cs.id = a.session_id
      JOIN classes cl ON cl.id = cs.class_id
      JOIN courses co ON co.id = cl.course_id
      JOIN students s ON s.id = a.student_id
      LEFT JOIN users u ON u.id = a.marked_by
      WHERE ${whereSql}`

    const total = (
      (await this.queryOne(`SELECT COUNT(*) AS c ${fromSql}`, ...params)) as {
        c: number
      }
    ).c

    const items = await this.queryRows<AttendanceHistoryRow>(
      `SELECT
           a.id, a.session_id AS sessionId, cs.session_date AS sessionDate,
           cs.start_time AS startTime, cs.end_time AS endTime,
           cl.name AS className, co.name AS courseName,
           a.student_id AS studentId, s.code AS studentCode, s.full_name AS studentName,
           a.status, a.note, u.full_name AS markedByName, a.marked_at AS markedAt
         ${fromSql}
         ORDER BY cs.session_date DESC, cs.start_time DESC, s.full_name
         LIMIT ? OFFSET ?`,
      ...params,
      String(p.limit),
      String(p.offset)
    )

    return toPageResult(items, total, p)
  }

  async studentSummary(studentId: number): Promise<{
    present: number
    excused: number
    absent: number
    late: number
    total: number
  }> {
    const row = (await this.queryOne(
      `SELECT
           SUM(CASE WHEN status = 'present' THEN 1 ELSE 0 END) AS present,
           SUM(CASE WHEN status = 'excused' THEN 1 ELSE 0 END) AS excused,
           SUM(CASE WHEN status = 'absent'  THEN 1 ELSE 0 END) AS absent,
           SUM(CASE WHEN status = 'late'    THEN 1 ELSE 0 END) AS late,
           COUNT(*) AS total
         FROM attendance WHERE student_id = ? AND deleted_at IS NULL`,
      studentId
    )) as {
      present: number | null
      excused: number | null
      absent: number | null
      late: number | null
      total: number
    }

    return {
      present: row.present ?? 0,
      excused: row.excused ?? 0,
      absent: row.absent ?? 0,
      late: row.late ?? 0,
      total: row.total ?? 0
    }
  }
}

export const attendanceRepository = new AttendanceRepository()

function localDateYmd(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
