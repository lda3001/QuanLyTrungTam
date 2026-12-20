import { nameSort } from '../database/name-sort'
import { inScheduleTransaction } from '../database/connection'
import { BaseRepository } from './base.repository'
import { AppError } from '../utils/errors'
import { generateCode } from '../utils/code-generator'
import { likeParam, normalizePage, safeSort, toPageResult } from '../utils/pagination'
import { roomKey } from '@shared/types/rooms'
import { loadCalendar } from './session-plan'
import { validateClassRooms } from '../services/rooms'
import { sessionRepository } from './session.repository'
import type { PageResult, SelectOption } from '@shared/types/common'
import type {
  ClassRoom,
  ClassContinuationSummary,
  ClassRoomDetail,
  ClassSchedule,
  EnrollmentDetail,
  Student
} from '@shared/types/entities'
import type {
  ClassInput,
  ClassQuery,
  ContinueClassInput,
  EnrollImportInput,
  EnrollInput,
  ImportResult
} from '@shared/types/dto'

const SORTABLE: Record<string, string> = {
  code: 'cl.code',
  name: 'cl.name',
  startDate: 'cl.start_date',
  createdAt: 'cl.created_at',
  status: 'cl.status'
}

/**
 * Cột dùng chung cho truy vấn lớp học.
 *
 * `studentCount` tính bằng sub-select thay vì JOIN + GROUP BY: giữ được
 * COUNT(*) trả tổng chính xác cho phân trang, với index theo lớp.
 * enrollments_class_idx.
 */
const CLASS_COLUMNS = `
  cl.id, cl.code, cl.name, cl.course_id AS courseId, cl.teacher_id AS teacherId,
  cl.room, cl.start_date AS startDate, cl.end_date AS endDate,
  cl.max_students AS maxStudents, COALESCE(cl.tuition_fee, co.tuition_fee) AS tuitionFee,
  cl.academic_year AS academicYear,
  cl.previous_class_id AS previousClassId, cl.status, cl.note,
  cl.created_at AS createdAt, cl.updated_at AS updatedAt, cl.deleted_at AS deletedAt,
  co.name AS courseName, COALESCE(cl.tuition_fee, co.tuition_fee) AS courseFee,
  co.tuition_fee AS courseCurrentFee,
  t.full_name AS teacherName,
  pcl.code AS previousClassCode, pcl.name AS previousClassName,
  (SELECT COUNT(*) FROM enrollments e
    WHERE e.class_id = cl.id AND e.deleted_at IS NULL) AS studentCount`

export class ClassRepository extends BaseRepository<ClassRoom> {
  protected readonly tableName = 'classes'
  protected readonly selectColumns = `
    id, code, name, course_id AS courseId, teacher_id AS teacherId, room,
    start_date AS startDate, end_date AS endDate, max_students AS maxStudents,
    tuition_fee AS tuitionFee, academic_year AS academicYear, previous_class_id AS previousClassId,
    status, note, created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt`

  async list(query: ClassQuery): Promise<PageResult<ClassRoomDetail>> {
    const p = normalizePage(query)
    const where: string[] = ['cl.deleted_at IS NULL']
    const params: (string | number)[] = []

    const kw = likeParam(query.keyword)
    if (kw) {
      where.push(
        `(cl.code COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR cl.name COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR cl.room COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!')`
      )
      params.push(kw, kw, kw)
    }
    if (query.status) {
      where.push('cl.status = ?')
      params.push(query.status)
    }
    if (query.courseId) {
      where.push('cl.course_id = ?')
      params.push(query.courseId)
    }
    if (query.teacherId) {
      where.push('cl.teacher_id = ?')
      params.push(query.teacherId)
    }

    const whereSql = where.join(' AND ')
    const orderBy = safeSort(query.sortBy, query.sortOrder, SORTABLE, 'cl.created_at')

    const total = (
      (await this.queryOne(
        `SELECT COUNT(*) AS c FROM classes cl WHERE ${whereSql}`,
        ...params
      )) as { c: number }
    ).c

    const rows = await this.queryRows<Omit<ClassRoomDetail, 'schedules' | 'continuations'>>(
      `SELECT ${CLASS_COLUMNS}
         FROM classes cl
         JOIN courses co ON co.id = cl.course_id
         LEFT JOIN teachers t ON t.id = cl.teacher_id
         LEFT JOIN classes pcl ON pcl.id = cl.previous_class_id
         WHERE ${whereSql}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
      ...params,
      String(p.limit),
      String(p.offset)
    )

    // Nạp khung giờ cho toàn bộ lớp trong trang bằng MỘT truy vấn (tránh N+1)
    const schedulesByClass = await this.schedulesFor(rows.map((r) => r.id))
    const items: ClassRoomDetail[] = rows.map((r) => ({
      ...r,
      schedules: schedulesByClass.get(r.id) ?? [],
      continuations: []
    }))

    return toPageResult(items, total, p)
  }

  async detail(id: number): Promise<ClassRoomDetail> {
    const row = await this.queryOne<Omit<ClassRoomDetail, 'schedules' | 'continuations'>>(
      `SELECT ${CLASS_COLUMNS}
         FROM classes cl
         JOIN courses co ON co.id = cl.course_id
         LEFT JOIN teachers t ON t.id = cl.teacher_id
         LEFT JOIN classes pcl ON pcl.id = cl.previous_class_id
         WHERE cl.id = ? AND cl.deleted_at IS NULL`,
      id
    )

    if (!row) throw AppError.notFound('Lớp học')
    return {
      ...row,
      schedules: (await this.schedulesFor([id])).get(id) ?? [],
      continuations: await this.continuationsOf(id)
    }
  }

  private async continuationsOf(classId: number): Promise<ClassContinuationSummary[]> {
    return await this.queryRows<ClassContinuationSummary>(
      `SELECT id, code, name, academic_year AS academicYear,
                start_date AS startDate, end_date AS endDate, status
         FROM classes
         WHERE previous_class_id = ? AND deleted_at IS NULL
         ORDER BY start_date, created_at`,
      classId
    )
  }

  private async courseFee(courseId: number): Promise<number> {
    const row = await this.queryOne<{ tuitionFee: number }>(
      `SELECT tuition_fee AS tuitionFee FROM courses WHERE id = ? AND deleted_at IS NULL`,
      courseId
    )
    if (!row) throw AppError.validation('Khoá học không tồn tại.')
    return row.tuitionFee
  }

  private async schedulesFor(classIds: number[]): Promise<Map<number, ClassSchedule[]>> {
    const map = new Map<number, ClassSchedule[]>()
    if (classIds.length === 0) return map

    const placeholders = classIds.map(() => '?').join(',')
    const rows = await this.queryRows<ClassSchedule>(
      `SELECT id, class_id AS classId, weekday, start_time AS startTime,
                end_time AS endTime, room,
                created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt
         FROM class_schedules
         WHERE class_id IN (${placeholders}) AND deleted_at IS NULL
         ORDER BY weekday, start_time`,
      ...classIds
    )

    for (const r of rows) {
      const arr = map.get(r.classId) ?? []
      arr.push(r)
      map.set(r.classId, arr)
    }
    return map
  }

  private async freezePlan(id: number) {
    await this.execute(
      'UPDATE classes cl JOIN courses co ON co.id=cl.course_id SET cl.planned_sessions=NULLIF(co.total_sessions,0) WHERE cl.id=?',
      id
    )
  }

  async create(input: ClassInput): Promise<ClassRoomDetail> {
    if (input.status === 'cancelled')
      throw AppError.validation('Không thể tạo lớp ở trạng thái đã hủy.')
    return inScheduleTransaction(async () => {
      await validateClassRooms(input)
      const code = input.code?.trim() || (await generateCode('classes', 'L', 3))
      if (await this.isDuplicate('code', code)) {
        throw AppError.duplicate(`Mã lớp "${code}" đã tồn tại.`)
      }

      const now = Date.now()
      const res = await this.execute(
        `INSERT INTO classes
            (code, name, course_id, teacher_id, room, start_date, end_date,
             max_students, tuition_fee, academic_year, previous_class_id, status, note,
             created_at, updated_at, deleted_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`,
        code,
        input.name.trim(),
        input.courseId,
        input.teacherId ?? null,
        input.room?.trim() || null,
        input.startDate ?? null,
        input.endDate ?? null,
        Math.max(1, Math.round(input.maxStudents || 30)),
        Math.max(0, Math.round(input.tuitionFee ?? (await this.courseFee(input.courseId)))),
        input.academicYear?.trim() || null,
        null,
        input.status,
        input.note?.trim() || null,
        now,
        now
      )

      const classId = Number(res.insertId)
      await this.freezePlan(classId)

      await this.replaceSchedules(classId, input.schedules)
      return this.detail(classId)
    })
  }

  async update(id: number, input: ClassInput): Promise<ClassRoomDetail> {
    return inScheduleTransaction(async () => {
      const current = await this.findByIdForUpdate(id)
      if (!current) throw AppError.notFound('Lớp học')
      if (current.status === 'cancelled' || input.status === 'cancelled')
        throw AppError.conflict('Hãy hủy lớp qua chức năng quyết toán. Lớp đã hủy không thể sửa.')
      await validateClassRooms(input)
      const code = input.code?.trim() || current.code
      if (code !== current.code && (await this.isDuplicate('code', code, id))) {
        throw AppError.duplicate(`Mã lớp "${code}" đã tồn tại.`)
      }

      // Không cho hạ sĩ số xuống dưới số học viên đã xếp lớp
      const enrolled = (
        (await this.queryOne(
          `SELECT COUNT(*) AS c FROM enrollments WHERE class_id = ? AND deleted_at IS NULL`,
          id
        )) as { c: number }
      ).c
      if (input.maxStudents < enrolled) {
        throw AppError.validation(
          `Lớp đang có ${enrolled} học viên, sĩ số tối đa không thể nhỏ hơn.`
        )
      }

      const teacherId = input.teacherId ?? null
      if (input.room && roomKey(input.room) !== roomKey(current.room)) {
        // Các buổi không chỉ định phòng sẽ kế thừa phòng mới của lớp.
        const inherited = await this.queryRows<{
          id: number
          sessionDate: string
          startTime: string
          endTime: string
        }>(
          `SELECT id,session_date sessionDate,start_time startTime,end_time endTime FROM class_sessions
           WHERE class_id=? AND deleted_at IS NULL AND status='scheduled' AND NULLIF(TRIM(room),'') IS NULL
           ORDER BY session_date`,
          id
        )
        if (inherited.length) {
          const calendar = await loadCalendar(
            id,
            inherited[0].sessionDate,
            inherited[inherited.length - 1].sessionDate,
            new Set(inherited.map((r) => r.id))
          )
          for (const s of inherited) {
            const available = calendar.availableRooms({ ...s, room: input.room })
            if (!available.some((r) => roomKey(r.code) === roomKey(input.room)))
              throw AppError.conflict(
                'Phòng ' +
                  input.room +
                  ' đã có lớp hoặc không đủ chỗ ngày ' +
                  s.sessionDate +
                  ' lúc ' +
                  s.startTime +
                  '.'
              )
          }
        }
      }
      if (teacherId !== null && teacherId !== current.teacherId) {
        await sessionRepository.assertClassTeacherAvailable(id, teacherId)
      }

      await this.execute(
        `UPDATE classes SET
             code = ?, name = ?, course_id = ?, teacher_id = ?, room = ?,
             start_date = ?, end_date = ?, max_students = ?, tuition_fee = ?, academic_year = ?,
             status = ?, note = ?, updated_at = ?
           WHERE id = ? AND deleted_at IS NULL`,
        code,
        input.name.trim(),
        input.courseId,
        teacherId,
        input.room?.trim() || null,
        input.startDate ?? null,
        input.endDate ?? null,
        Math.max(1, Math.round(input.maxStudents || 30)),
        Math.max(
          0,
          Math.round(
            input.tuitionFee ??
              (input.courseId !== current.courseId
                ? await this.courseFee(input.courseId)
                : (current.tuitionFee ?? (await this.courseFee(input.courseId))))
          )
        ),
        input.academicYear?.trim() || null,
        input.status,
        input.note?.trim() || null,
        Date.now(),
        id
      )

      if (input.courseId !== current.courseId && !enrolled) await this.freezePlan(id)
      await this.replaceSchedules(id, input.schedules)
      return this.detail(id)
    })
  }

  /**
   * Mở lớp kế tiếp trong một transaction: tạo lớp, sao chép lịch tuần và ghi
   * danh sách học viên chuyển tiếp thành các ghi danh mới với học phí hiện tại.
   */
  async continueClass(sourceClassId: number, input: ContinueClassInput): Promise<ClassRoomDetail> {
    return inScheduleTransaction(async () => {
      if (!(await this.findByIdForUpdate(sourceClassId))) throw AppError.notFound('Lớp học')
      const source = await this.detail(sourceClassId)
      if (source.status === 'cancelled') throw AppError.conflict('Lớp đã hủy.')
      await validateClassRooms(input)
      const code = input.code?.trim() || (await generateCode('classes', 'L', 3))
      if (await this.isDuplicate('code', code)) {
        throw AppError.duplicate(`Mã lớp "${code}" đã tồn tại.`)
      }

      const studentIds = [...new Set(input.transferStudentIds ?? [])]
      if (studentIds.length > input.maxStudents) {
        throw AppError.validation(
          `Có ${studentIds.length} học viên chuyển tiếp nhưng sĩ số tối đa chỉ là ${input.maxStudents}.`
        )
      }

      const sourceDiscounts = new Map<number, number>()
      if (studentIds.length > 0) {
        const placeholders = studentIds.map(() => '?').join(',')
        const validRows = await this.queryRows<{ studentId: number; discount: number }>(
          `SELECT student_id AS studentId, discount FROM enrollments
             WHERE class_id = ? AND student_id IN (${placeholders})
               AND deleted_at IS NULL AND status = 'studying'`,
          sourceClassId,
          ...studentIds
        )
        if (validRows.length !== studentIds.length) {
          throw AppError.validation(
            'Danh sách chuyển tiếp có học viên không còn học trong lớp nguồn.'
          )
        }
        for (const row of validRows) sourceDiscounts.set(row.studentId, row.discount)
      }

      const now = Date.now()
      const result = await this.execute(
        `INSERT INTO classes
            (code, name, course_id, teacher_id, room, start_date, end_date,
             max_students, tuition_fee, academic_year, previous_class_id, status, note,
             created_at, updated_at, deleted_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,'planned',?,?,?,NULL)`,
        code,
        input.name.trim(),
        source.courseId,
        input.teacherId ?? null,
        input.room?.trim() || null,
        input.startDate,
        input.endDate,
        Math.max(1, Math.round(input.maxStudents)),
        Math.max(0, Math.round(input.tuitionFee)),
        input.academicYear.trim(),
        sourceClassId,
        input.note?.trim() || `Lớp tiếp tục từ ${source.code} — ${source.name}`,
        now,
        now
      )

      const newClassId = Number(result.insertId)
      await this.freezePlan(newClassId)

      await this.replaceSchedules(newClassId, input.schedules)

      if (studentIds.length > 0) {
        const insertEnrollment = `INSERT INTO enrollments
            (student_id, class_id, enroll_date, status, agreed_fee, discount, note,
             created_at, updated_at, deleted_at)
           VALUES (?,?,?,'studying',?,?,?,?,?,NULL)`
        for (const studentId of studentIds) {
          await this.execute(
            insertEnrollment,
            studentId,
            newClassId,
            input.startDate,
            Math.max(0, Math.round(input.tuitionFee)),
            input.carryDiscounts ? (sourceDiscounts.get(studentId) ?? 0) : 0,
            `Chuyển tiếp từ lớp ${source.code}`,
            now,
            now
          )
        }
      }

      if (input.finishSourceClass) {
        await this.execute(
          `UPDATE classes SET status = 'finished', updated_at = ?
             WHERE id = ? AND deleted_at IS NULL`,
          now,
          sourceClassId
        )
        await this.execute(
          `UPDATE enrollments SET status = 'completed', updated_at = ?
             WHERE class_id = ? AND status = 'studying' AND deleted_at IS NULL`,
          now,
          sourceClassId
        )
      }

      return this.detail(newClassId)
    })
  }

  /** Xoá mềm toàn bộ khung giờ cũ rồi ghi mới — đơn giản và luôn nhất quán */
  private async replaceSchedules(
    classId: number,
    schedules: ClassInput['schedules']
  ): Promise<void> {
    const now = Date.now()
    await this.execute(
      `UPDATE class_schedules SET deleted_at = ?, updated_at = ? WHERE class_id = ? AND deleted_at IS NULL`,
      now,
      now,
      classId
    )

    const insert = `INSERT INTO class_schedules
        (class_id, weekday, start_time, end_time, room, created_at, updated_at, deleted_at)
       VALUES (?,?,?,?,?,?,?,NULL)`

    for (const s of schedules ?? []) {
      if (s.startTime >= s.endTime) {
        throw AppError.validation('Giờ kết thúc phải sau giờ bắt đầu.')
      }
      await this.execute(
        insert,
        classId,
        s.weekday,
        s.startTime,
        s.endTime,
        s.room?.trim() || null,
        now,
        now
      )
    }
  }

  async assertDeletable(id: number): Promise<void> {
    if (await this.queryOne('SELECT 1 FROM class_cancellations WHERE class_id=?', id))
      throw AppError.conflict('Không thể xóa lớp đã quyết toán.')
    const row = (await this.queryOne(
      `SELECT COUNT(*) AS c FROM enrollments WHERE class_id = ? AND deleted_at IS NULL`,
      id
    )) as { c: number }

    if (row.c > 0) {
      throw AppError.conflict(
        `Lớp đang có ${row.c} học viên. Hãy gỡ học viên khỏi lớp trước khi xoá.`
      )
    }
  }

  async options(includeFinished = false): Promise<SelectOption[]> {
    const rows = await this.queryRows<{ id: number; code: string; name: string; status: string }>(
      `SELECT cl.id, cl.code, cl.name, cl.status FROM classes cl
         WHERE cl.deleted_at IS NULL
           AND (
             cl.status IN ('planned','ongoing')
             OR (? = 1 AND cl.status IN ('finished','cancelled'))
           )
         ORDER BY cl.name`,
      includeFinished ? 1 : 0
    )
    return rows.map((r) => ({
      label: `${r.code} — ${r.name}${r.status === 'finished' ? ' (Đã kết thúc)' : r.status === 'cancelled' ? ' (Đã hủy)' : ''}`,
      value: r.id
    }))
  }

  /* ----------------------- Ghi danh ----------------------- */

  async studentsOfClass(classId: number): Promise<EnrollmentDetail[]> {
    return await this.queryRows<EnrollmentDetail>(
      `SELECT
           e.id, e.student_id AS studentId, e.class_id AS classId,
           e.enroll_date AS enrollDate, e.status, e.agreed_fee AS agreedFee,
           e.fee_type AS feeType, e.custom_fee AS customFee,
           e.discount, e.surcharge, e.payable_override AS payableOverride, e.note,
           e.created_at AS createdAt, e.updated_at AS updatedAt, e.deleted_at AS deletedAt,
           s.code AS studentCode, s.full_name AS studentName, s.phone AS studentPhone,
           cl.name AS className, co.name AS courseName,
           et.default_fee AS defaultFee, et.calculated_fee AS calculatedFee,
           et.payable AS payableAmount,
           et.eligible_session_count AS eligibleSessionCount,
           et.total_session_count AS totalSessionCount,
           et.billable_month_count AS billableMonthCount,
           COALESCE(pay.paid, 0) AS paidAmount,
           (et.payable - COALESCE(pay.paid, 0)) AS remainingAmount
         FROM enrollments e
         JOIN students s ON s.id = e.student_id
         JOIN classes cl ON cl.id = e.class_id
         JOIN courses co ON co.id = cl.course_id
         JOIN enrollment_tuition et ON et.enrollment_id = e.id
         LEFT JOIN (
           SELECT enrollment_id, SUM(amount) AS paid FROM tuition_postings
           GROUP BY enrollment_id
         ) pay ON pay.enrollment_id = e.id
         WHERE e.class_id = ? AND e.deleted_at IS NULL
         ORDER BY ${nameSort('s.full_name')}, s.full_name`,
      classId
    )
  }

  /** Học viên đang hoạt động và CHƯA có trong lớp này */
  async availableStudents(classId: number, keyword?: string): Promise<Student[]> {
    const kw = likeParam(keyword)
    const params: (string | number)[] = [classId]
    let filter = ''
    if (kw) {
      filter = `AND (s.code COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR s.full_name COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR s.phone COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!')`
      params.push(kw, kw, kw)
    }

    return await this.queryRows<Student>(
      `SELECT s.id, s.code, s.full_name AS fullName, s.gender, s.birth_date AS birthDate,
                s.email, s.phone, s.address, s.guardian_name AS guardianName,
                s.guardian_phone AS guardianPhone, s.note, s.status, s.avatar,
                s.created_at AS createdAt, s.updated_at AS updatedAt, s.deleted_at AS deletedAt
         FROM students s
         WHERE s.deleted_at IS NULL AND s.status = 'active'
           AND NOT EXISTS (
             SELECT 1 FROM enrollments e
             WHERE e.student_id = s.id AND e.class_id = ? AND e.deleted_at IS NULL
           )
           ${filter}
         ORDER BY ${nameSort('s.full_name')}, s.full_name
         LIMIT 100`,
      ...params
    )
  }

  /**
   * Xếp nhiều học viên vào lớp trong một transaction.
   * Học phí được chốt từ giá của lớp tại thời điểm ghi danh.
   */
  async enroll(input: EnrollInput): Promise<number> {
    return inScheduleTransaction(async () => {
      const cls = await this.queryOne<{ id: number; maxStudents: number; fee: number }>(
        `SELECT cl.id, cl.max_students AS maxStudents,
                  COALESCE(cl.tuition_fee, co.tuition_fee) AS fee
           FROM classes cl JOIN courses co ON co.id = cl.course_id
           WHERE cl.id = ? AND cl.deleted_at IS NULL AND cl.status <> 'cancelled' FOR UPDATE OF cl`,
        input.classId
      )
      if (!cls) throw AppError.notFound('Lớp học')

      const currentCount = (
        (await this.queryOne(
          `SELECT COUNT(*) AS c FROM enrollments WHERE class_id = ? AND deleted_at IS NULL`,
          input.classId
        )) as { c: number }
      ).c

      const ids = [...new Set(input.studentIds)]
      if (currentCount + ids.length > cls.maxStudents) {
        throw AppError.validation(
          `Vượt sĩ số tối đa (${cls.maxStudents}). Lớp còn ${cls.maxStudents - currentCount} chỗ.`
        )
      }

      const now = Date.now()
      const insert = `INSERT INTO enrollments
          (student_id, class_id, enroll_date, status, agreed_fee, discount, note,
           created_at, updated_at, deleted_at)
         VALUES (?,?,?,'studying',?,?,?,?,?,NULL)
         ON DUPLICATE KEY UPDATE
           deleted_at = NULL, status = 'studying', updated_at = VALUES(updated_at)`

      let inserted = 0
      for (const studentId of ids) {
        const res = await this.execute(
          insert,
          studentId,
          input.classId,
          input.enrollDate,
          cls.fee,
          Math.max(0, Math.round(input.discount || 0)),
          input.note?.trim() || null,
          now,
          now
        )
        if (res.affectedRows > 0) inserted++
      }
      return inserted
    })
  }

  /**
   * Xếp học viên vào lớp hàng loạt từ file Excel.
   *
   * Chỉ khớp học viên ĐÃ tồn tại và đang hoạt động, theo thứ tự ưu tiên
   * Mã HV → SĐT → Họ tên. Mỗi dòng xử lý độc lập: dòng lỗi được ghi lại kèm
   * số dòng trong file để người dùng sửa đúng chỗ, không làm hỏng cả mẻ.
   *
   * Sĩ số được kiểm liên tục trong lúc chạy — khi đầy lớp, các dòng còn lại
   * đều báo "vượt sĩ số" thay vì âm thầm bỏ qua.
   */
  async enrollImport(input: EnrollImportInput): Promise<ImportResult> {
    const result: ImportResult = { total: input.rows.length, inserted: 0, failed: 0, errors: [] }
    if (input.rows.length > 2000) {
      throw AppError.validation('Mỗi lần chỉ nhập tối đa 2.000 dòng.')
    }

    return inScheduleTransaction(async () => {
      const cls = await this.queryOne<{ id: number; maxStudents: number; fee: number }>(
        `SELECT cl.id, cl.max_students AS maxStudents,
                  COALESCE(cl.tuition_fee, co.tuition_fee) AS fee
           FROM classes cl JOIN courses co ON co.id = cl.course_id
           WHERE cl.id = ? AND cl.deleted_at IS NULL AND cl.status <> 'cancelled' FOR UPDATE OF cl`,
        input.classId
      )
      if (!cls) throw AppError.notFound('Lớp học')

      let currentCount = (
        (await this.queryOne(
          `SELECT COUNT(*) AS c FROM enrollments WHERE class_id = ? AND deleted_at IS NULL`,
          input.classId
        )) as { c: number }
      ).c

      const studentCols = `id, code, full_name AS fullName`
      const findByCode = `SELECT ${studentCols} FROM students WHERE deleted_at IS NULL AND status = 'active' AND code = ? LIMIT 2`
      const findByPhone = `SELECT ${studentCols} FROM students WHERE deleted_at IS NULL AND status = 'active' AND phone = ? LIMIT 2`
      const findByName = `SELECT ${studentCols} FROM students WHERE deleted_at IS NULL AND status = 'active' AND full_name = ? LIMIT 2`
      const stateStmt = `SELECT deleted_at AS deletedAt FROM enrollments WHERE class_id = ? AND student_id = ?`
      const insert = `INSERT INTO enrollments
          (student_id, class_id, enroll_date, status, agreed_fee, discount, note,
           created_at, updated_at, deleted_at)
         VALUES (?,?,?,'studying',?,?,?,?,?,NULL)
         ON DUPLICATE KEY UPDATE
           deleted_at = NULL, status = 'studying', updated_at = VALUES(updated_at)`

      const now = Date.now()
      const seen = new Set<number>() // tránh cùng một học viên xuất hiện hai lần trong file

      type Match = { id: number; code: string; fullName: string }

      for (const [index, row] of input.rows.entries()) {
        // +2 vì hàng 1 là tiêu đề và Excel đánh số từ 1
        const rowNumber = index + 2
        try {
          const code = row.code?.toString().trim()
          const phone = row.phone?.toString().trim()
          const name = row.fullName?.toString().trim()
          if (!code && !phone && !name) {
            throw new Error('Thiếu thông tin nhận diện (cần Mã HV, SĐT hoặc Họ tên)')
          }

          let matches: Match[] = []
          if (code) matches = await this.queryRows<Match>(findByCode, code)
          if (matches.length === 0 && phone)
            matches = await this.queryRows<Match>(findByPhone, phone)
          if (matches.length === 0 && name) matches = await this.queryRows<Match>(findByName, name)

          if (matches.length === 0)
            throw new Error('Không tìm thấy học viên đang hoạt động khớp dữ liệu')
          if (matches.length > 1)
            throw new Error('Khớp nhiều học viên — hãy điền Mã HV để chính xác')

          const student = matches[0]
          if (seen.has(student.id)) throw new Error('Học viên bị lặp trong file')

          const state = await this.queryOne<{ deletedAt: number | null }>(
            stateStmt,
            input.classId,
            student.id
          )
          if (state && state.deletedAt === null) throw new Error('Học viên đã có trong lớp')

          if (currentCount + 1 > cls.maxStudents) {
            throw new Error(`Vượt sĩ số tối đa (${cls.maxStudents})`)
          }

          const res = await this.execute(
            insert,
            student.id,
            input.classId,
            input.enrollDate,
            cls.fee,
            parseMoney(row.discount),
            row.note?.toString().trim() || null,
            now,
            now
          )
          if (res.affectedRows === 0) throw new Error('Không ghi danh được học viên này')

          result.inserted++
          currentCount++
          seen.add(student.id)
        } catch (err) {
          result.failed++
          result.errors.push({
            row: rowNumber,
            message: err instanceof Error ? err.message : String(err)
          })
        }
      }

      return result
    })
  }

  async updateEnrollmentDate(
    enrollmentId: number,
    enrollDate: string
  ): Promise<{ enrollment: EnrollmentDetail; oldDate: string; oldPayable: number }> {
    return inScheduleTransaction(async () => {
      const current = await this.queryOne<{ classId: number; enrollDate: string; payable: number }>(
        `SELECT e.class_id AS classId, e.enroll_date AS enrollDate, et.payable
           FROM enrollments e
           JOIN enrollment_tuition et ON et.enrollment_id = e.id
           WHERE e.id = ? AND e.deleted_at IS NULL FOR UPDATE OF e`,
        enrollmentId
      )
      if (!current) throw AppError.notFound('Ghi danh lớp học')
      if (
        await this.queryOne('SELECT 1 FROM tuition_settlements WHERE enrollment_id=?', enrollmentId)
      )
        throw AppError.conflict('Đã quyết toán học phí.')

      await this.execute(
        `UPDATE enrollments SET enroll_date = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
        enrollDate,
        Date.now(),
        enrollmentId
      )

      const enrollment = (await this.studentsOfClass(current.classId)).find(
        (item) => item.id === enrollmentId
      )
      if (!enrollment) throw AppError.notFound('Ghi danh lớp học')
      return { enrollment, oldDate: current.enrollDate, oldPayable: current.payable }
    })
  }

  async unenroll(enrollmentId: number): Promise<boolean> {
    if (
      await this.queryOne('SELECT 1 FROM tuition_settlements WHERE enrollment_id=?', enrollmentId)
    )
      throw AppError.conflict('Không thể gỡ học viên đã quyết toán.')
    const paid = (await this.queryOne(
      `SELECT COALESCE(SUM(amount),0) AS total FROM tuition_postings WHERE enrollment_id = ?`,
      enrollmentId
    )) as { total: number }

    if (paid.total > 0) {
      throw AppError.conflict(
        'Học viên đã đóng học phí cho lớp này. Hãy xử lý hoàn tiền hoặc chuyển trạng thái sang "Đã rút" thay vì gỡ khỏi lớp.'
      )
    }

    const res = await this.execute(
      `DELETE FROM enrollments WHERE id = ? AND deleted_at IS NULL`,
      enrollmentId
    )
    return res.affectedRows > 0
  }

  /** Danh sách học viên của lớp — dùng khi sinh bảng điểm danh */
  async studentIdsOfClass(classId: number): Promise<number[]> {
    const rows = await this.queryRows<{ studentId: number }>(
      `SELECT student_id AS studentId FROM enrollments
         WHERE class_id = ? AND deleted_at IS NULL AND status = 'studying'`,
      classId
    )
    return rows.map((r) => r.studentId)
  }
}

/**
 * Chuẩn hoá ô "Giảm học phí" từ Excel về số nguyên không âm.
 * Chấp nhận cả số lẫn chuỗi kiểu Việt Nam ("1.000.000", "500.000 ₫").
 */
function parseMoney(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
  const digits = String(value).replace(/[^\d]/g, '')
  if (!digits) return 0
  const n = Number(digits)
  return Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0
}

export const classRepository = new ClassRepository()
