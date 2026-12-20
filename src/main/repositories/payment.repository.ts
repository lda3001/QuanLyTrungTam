import { paymentLockReason } from '@shared/payment'
import { nameSort } from '../database/name-sort'
import { BaseRepository } from './base.repository'
import { AppError } from '../utils/errors'
import { generateReceiptCode } from '../utils/code-generator'
import { likeParam, normalizePage, safeSort, toPageResult } from '../utils/pagination'
import type { PageResult } from '@shared/types/common'
import type { Payment, PaymentDetail, TuitionAdjustment } from '@shared/types/entities'
import type {
  DebtQuery,
  DebtRow,
  PaymentInput,
  PaymentQuery,
  TuitionAdjustmentInput
} from '@shared/types/dto'

const SORTABLE: Record<string, string> = {
  code: 'p.code',
  studentName: nameSort('s.full_name'),
  amount: 'p.amount',
  paidDate: 'p.paid_date',
  createdAt: 'p.created_at'
}

const DEBT_SORTABLE: Record<string, string> = {
  studentName: nameSort('s.full_name'),
  className: 'cl.name',
  payable: 'et.payable',
  paid: 'COALESCE(pay.paid, 0)',
  remaining: '(et.payable - COALESCE(pay.paid, 0))'
}

const PAYMENT_COLUMNS = `
  p.cancelled_at AS cancelledAt,p.cancel_reason AS cancelReason,
  p.status_before_cancel AS statusBeforeCancel, operator.full_name AS cancelledByName,
  (EXISTS(SELECT 1 FROM sepay_tuition_events ev WHERE ev.payment_id=p.id)
   OR EXISTS(SELECT 1 FROM tuition_payment_requests tr WHERE tr.payment_id=p.id)) AS reconciled,
  EXISTS(SELECT 1 FROM tuition_settlements ts WHERE ts.refund_id=p.id) AS settlementRefund,
  EXISTS(SELECT 1 FROM tuition_settlements ts WHERE ts.enrollment_id=p.enrollment_id) AS settled,
  p.id, p.code, p.student_id AS studentId, p.enrollment_id AS enrollmentId,
  p.amount, p.method, p.status, p.paid_date AS paidDate, p.note,
  p.created_by AS createdBy,
  p.created_at AS createdAt, p.updated_at AS updatedAt, p.deleted_at AS deletedAt,
  s.code AS studentCode, s.full_name AS studentName, s.phone AS studentPhone,
  cl.name AS className, co.name AS courseName, u.full_name AS createdByName`

const PAYMENT_FROM = `
  FROM payments p
  JOIN students s ON s.id = p.student_id
  LEFT JOIN enrollments e ON e.id = p.enrollment_id
  LEFT JOIN classes cl ON cl.id = e.class_id
  LEFT JOIN courses co ON co.id = cl.course_id
  LEFT JOIN users u ON u.id = p.created_by
  LEFT JOIN users operator ON operator.id = p.cancelled_by`

export class PaymentRepository extends BaseRepository<Payment> {
  protected readonly tableName = 'payments'
  protected readonly selectColumns = `
    id, code, student_id AS studentId, enrollment_id AS enrollmentId, amount, method,
    status, paid_date AS paidDate, note, created_by AS createdBy,
    created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt`

  async list(query: PaymentQuery): Promise<PageResult<PaymentDetail>> {
    const p = normalizePage(query)
    const where: string[] = ['p.deleted_at IS NULL']
    const params: (string | number)[] = []

    if (query.sepayAmount != null) {
      const amount = Number(query.sepayAmount)
      if (!Number.isSafeInteger(amount) || amount <= 0)
        throw AppError.validation('Số tiền không hợp lệ.')
      where.push(`p.amount = ? AND p.method = 'transfer' AND p.status IN ('paid', 'partial')
        AND NOT EXISTS (SELECT 1 FROM sepay_tuition_events ev WHERE ev.payment_id = p.id)`)
      params.push(amount)
    }
    const kw = likeParam(query.keyword)
    if (kw) {
      where.push(
        `(p.code COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR s.code COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR s.full_name COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!')`
      )
      params.push(kw, kw, kw)
    }
    if (query.status) {
      where.push('p.status = ?')
      params.push(query.status)
    }
    if (query.method) {
      where.push('p.method = ?')
      params.push(query.method)
    }
    if (query.studentId) {
      where.push('p.student_id = ?')
      params.push(query.studentId)
    }
    if (query.classId) {
      where.push('e.class_id = ?')
      params.push(query.classId)
    }
    if (query.from) {
      where.push('p.paid_date >= ?')
      params.push(query.from)
    }
    if (query.to) {
      where.push('p.paid_date <= ?')
      params.push(query.to)
    }

    const whereSql = where.join(' AND ')
    const orderBy = safeSort(query.sortBy, query.sortOrder, SORTABLE, 'p.paid_date')

    const total = (
      (await this.queryOne(
        `SELECT COUNT(*) AS c ${PAYMENT_FROM} WHERE ${whereSql}`,
        ...params
      )) as { c: number }
    ).c

    const items = await this.queryRows<PaymentDetail>(
      `SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM}
         WHERE ${whereSql} ORDER BY ${orderBy}, p.id DESC LIMIT ? OFFSET ?`,
      ...params,
      String(p.limit),
      String(p.offset)
    )

    return toPageResult(items, total, p)
  }

  async detail(id: number): Promise<PaymentDetail> {
    const row = await this.queryOne<PaymentDetail>(
      `SELECT ${PAYMENT_COLUMNS} ${PAYMENT_FROM} WHERE p.id = ? AND p.deleted_at IS NULL`,
      id
    )
    if (!row) throw AppError.notFound('Phiếu thu')
    return row
  }

  async create(
    input: PaymentInput,
    createdBy: number | null,
    prefix: string
  ): Promise<PaymentDetail> {
    return this.transaction(async () => {
      if (!['unpaid', 'partial', 'paid', 'refunded'].includes(input.status))
        throw AppError.validation('Trạng thái phiếu không hợp lệ.')
      if (input.amount <= 0) throw AppError.validation('Số tiền phải lớn hơn 0.')

      // Không cho thu vượt công nợ còn lại — sai sót này rất khó đối soát về sau
      if (input.enrollmentId) {
        await this.lockEnrollment(input.enrollmentId)
        const remaining = await this.remainingOfEnrollment(input.enrollmentId)
        if (input.status !== 'refunded' && input.amount > remaining) {
          throw AppError.validation(
            `Số tiền vượt công nợ còn lại (${remaining.toLocaleString('vi-VN')} ₫).`
          )
        }
      }

      const code = input.code?.trim() || (await generateReceiptCode(prefix, input.paidDate))
      if (await this.isDuplicate('code', code)) {
        throw AppError.duplicate(`Mã phiếu thu "${code}" đã tồn tại.`)
      }

      const now = Date.now()
      const res = await this.execute(
        `INSERT INTO payments
            (code, student_id, enrollment_id, amount, method, status, paid_date, note,
             created_by, created_at, updated_at, deleted_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL)`,
        code,
        input.studentId,
        input.enrollmentId ?? null,
        Math.round(input.amount),
        input.method,
        input.status,
        input.paidDate,
        input.note?.trim() || null,
        createdBy,
        now,
        now
      )

      return this.detail(Number(res.insertId))
    })
  }

  private async assertNotSettled(enrollmentId: number): Promise<void> {
    if (
      await this.queryOne('SELECT 1 FROM tuition_settlements WHERE enrollment_id = ?', enrollmentId)
    )
      throw AppError.conflict('Không thể thay đổi dữ liệu đã quyết toán khi hủy lớp.')
  }

  async update(id: number, input: PaymentInput): Promise<PaymentDetail> {
    return this.transaction(async () => {
      const current = await this.findByIdForUpdate(id)
      if (!current) throw AppError.notFound('Phiếu thu')
      if (!['unpaid', 'partial', 'paid', 'refunded'].includes(input.status))
        throw AppError.validation('Trạng thái phiếu không hợp lệ.')
      if (input.amount <= 0) throw AppError.validation('Số tiền phải lớn hơn 0.')

      const lock = paymentLockReason(await this.detail(id))
      if (lock) throw AppError.conflict(lock)
      const enrollmentIds = new Set([current.enrollmentId, input.enrollmentId])
      for (const enrollmentId of [...enrollmentIds].sort((a, b) => (a ?? 0) - (b ?? 0))) {
        if (enrollmentId) {
          await this.lockEnrollment(enrollmentId)
          await this.assertNotSettled(enrollmentId)
        }
      }
      if (input.enrollmentId) {
        const remaining = await this.remainingOfEnrollment(input.enrollmentId, current.id)
        if (input.status !== 'refunded' && input.amount > remaining) {
          throw AppError.validation(
            `Số tiền vượt công nợ còn lại (${remaining.toLocaleString('vi-VN')} ₫).`
          )
        }
      }

      const code = input.code?.trim() || current.code
      if (code !== current.code && (await this.isDuplicate('code', code, id))) {
        throw AppError.duplicate(`Mã phiếu thu "${code}" đã tồn tại.`)
      }

      await this.execute(
        `UPDATE payments SET
             code = ?, student_id = ?, enrollment_id = ?, amount = ?, method = ?,
             status = ?, paid_date = ?, note = ?, updated_at = ?
           WHERE id = ? AND deleted_at IS NULL`,
        code,
        input.studentId,
        input.enrollmentId ?? null,
        Math.round(input.amount),
        input.method,
        input.status,
        input.paidDate,
        input.note?.trim() || null,
        Date.now(),
        id
      )

      return this.detail(id)
    })
  }

  async lockEnrollment(enrollmentId: number): Promise<void> {
    const enrollment = await this.queryOne(
      'SELECT id FROM enrollments WHERE id = ? FOR UPDATE',
      enrollmentId
    )
    if (!enrollment) throw AppError.notFound('Đăng ký lớp học')
  }

  override async softDelete(): Promise<boolean> {
    throw AppError.conflict('Không thể xóa phiếu thu. Hãy sử dụng chức năng hủy phiếu.')
  }

  override async softDeleteMany(): Promise<number> {
    throw AppError.conflict('Không thể xóa phiếu thu.')
  }

  async cancel(
    id: number,
    reason: string,
    updatedAt: number,
    userId: number
  ): Promise<PaymentDetail> {
    return this.transaction(async () => {
      const current = await this.findByIdForUpdate(id)
      if (!current) throw AppError.notFound('Phiếu thu')
      if (current.enrollmentId) await this.lockEnrollment(current.enrollmentId)
      const payment = await this.detail(id)
      const lock = paymentLockReason(payment)
      if (lock) throw AppError.conflict(lock)
      if (current.updatedAt !== updatedAt)
        throw AppError.conflict(
          'Phiếu thu đã thay đổi. Hãy tải lại danh sách và kiểm tra trước khi hủy.'
        )
      const now = Date.now()
      await this.execute(
        `UPDATE payments SET status_before_cancel=status, status='cancelled',
          cancel_reason=?, cancelled_by=?, cancelled_at=?, updated_at=?
         WHERE id=?`,
        reason,
        userId,
        now,
        now,
        id
      )
      return payment
    })
  }

  /** Công nợ còn lại của một lần ghi danh = học phí − giảm giá − đã thu */
  private async remainingOfEnrollment(enrollmentId: number, excludePaymentId = 0): Promise<number> {
    const row = await this.queryOne<{ fee: number; paid: number }>(
      `SELECT
           et.payable AS fee,
           COALESCE((SELECT SUM(amount) FROM tuition_postings
                     WHERE enrollment_id = e.id AND (id = 0 OR id <> ?)), 0) AS paid
         FROM enrollments e
         JOIN enrollment_tuition et ON et.enrollment_id = e.id
         WHERE e.id = ? AND e.deleted_at IS NULL`,
      excludePaymentId,
      enrollmentId
    )

    if (!row) throw AppError.notFound('Đăng ký lớp học')
    return Math.max(0, row.fee - row.paid)
  }

  /** Bảng công nợ: mỗi dòng là một lần ghi danh kèm số đã thu / còn thiếu */
  async debts(query: DebtQuery): Promise<PageResult<DebtRow>> {
    const p = normalizePage(query)
    const where: string[] = ['e.deleted_at IS NULL', "e.status <> 'withdrawn'"]
    const params: (string | number)[] = []

    const kw = likeParam(query.keyword)
    if (kw) {
      where.push(
        `(s.code COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR s.full_name COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR cl.name COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!')`
      )
      params.push(kw, kw, kw)
    }
    if (query.classId) {
      where.push('e.class_id = ?')
      params.push(query.classId)
    }
    if (query.courseId) {
      where.push('cl.course_id = ?')
      params.push(query.courseId)
    }

    // Express query parameters arrive as strings; "false" must not be treated as truthy.
    const onlyDebt = query.onlyDebt === true || String(query.onlyDebt) === 'true'
    const having = onlyDebt ? 'AND (et.payable - COALESCE(pay.paid,0)) > 0' : ''
    const whereSql = `${where.join(' AND ')} ${having}`
    const orderBy = query.sortBy
      ? safeSort(query.sortBy, query.sortOrder, DEBT_SORTABLE, nameSort('s.full_name'))
      : `${nameSort('s.full_name')} ASC`

    const fromSql = `
      FROM enrollments e
      JOIN students s ON s.id = e.student_id
      JOIN classes cl ON cl.id = e.class_id
      JOIN courses co ON co.id = cl.course_id
      JOIN enrollment_tuition et ON et.enrollment_id = e.id
      LEFT JOIN (
        SELECT enrollment_id, SUM(amount) AS paid FROM tuition_postings
        GROUP BY enrollment_id
      ) pay ON pay.enrollment_id = e.id
      WHERE ${whereSql}`

    const total = (
      (await this.queryOne(`SELECT COUNT(*) AS c ${fromSql}`, ...params)) as {
        c: number
      }
    ).c

    const rows = await this.queryRows<DebtRow>(
      `SELECT
           e.id AS enrollmentId, e.student_id AS studentId,
           EXISTS(SELECT 1 FROM tuition_settlements ts WHERE ts.enrollment_id=e.id) AS settled,
           et.scheduled_count AS scheduledCount,
           s.code AS studentCode, s.full_name AS studentName, s.phone AS studentPhone,
           e.class_id AS classId, cl.name AS className, co.name AS courseName,
           e.agreed_fee AS agreedFee, e.fee_type AS feeType, e.custom_fee AS customFee,
           e.discount, e.surcharge, e.payable_override AS payableOverride,
           et.calculated_fee AS calculatedFee,
           et.eligible_session_count AS eligibleSessionCount,
           et.total_session_count AS totalSessionCount,
           et.billable_month_count AS billableMonthCount,
           et.payable AS payable,
           COALESCE(pay.paid, 0) AS paid,
           (et.payable - COALESCE(pay.paid, 0)) AS remaining,
           CASE
             WHEN COALESCE(pay.paid,0) >= et.payable THEN 'paid'
             WHEN COALESCE(pay.paid,0) <= 0 THEN 'unpaid'
             ELSE 'partial'
           END AS status
         ${fromSql}
         ORDER BY ${orderBy}, s.full_name
         LIMIT ? OFFSET ?`,
      ...params,
      String(p.limit),
      String(p.offset)
    )

    return toPageResult(rows, total, p)
  }

  async adjustTuition(
    enrollmentId: number,
    input: TuitionAdjustmentInput,
    adjustedBy: number | null
  ): Promise<boolean> {
    return this.transaction(async () => {
      await this.lockEnrollment(enrollmentId)
      await this.assertNotSettled(enrollmentId)
      const before = await this.tuitionSnapshot(enrollmentId)
      const feeType = input.feeType
      if (!['default', 'monthly', 'per_session', 'fixed'].includes(feeType)) {
        throw AppError.validation('Cách tính học phí không hợp lệ.')
      }
      const customFee: number | null =
        feeType === 'default' ? null : Math.round(input.customFee ?? -1)
      if (feeType !== 'default' && (customFee == null || customFee < 0)) {
        throw AppError.validation('Mức học phí riêng không được để trống hoặc âm.')
      }
      const discount = Math.round(input.discount ?? 0)
      const surcharge = Math.round(input.surcharge ?? 0)
      const payableOverride =
        input.payableOverride == null ? null : Math.round(input.payableOverride)
      if (discount < 0 || surcharge < 0 || (payableOverride != null && payableOverride < 0)) {
        throw AppError.validation('Học phí, giảm giá và phụ thu không được âm.')
      }

      const now = Date.now()
      await this.execute(
        `UPDATE enrollments SET fee_type = ?, custom_fee = ?, discount = ?, surcharge = ?,
           payable_override = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`,
        feeType,
        customFee,
        discount,
        surcharge,
        payableOverride,
        now,
        enrollmentId
      )

      const after = await this.tuitionSnapshot(enrollmentId)
      await this.execute(
        `INSERT INTO tuition_adjustments
          (enrollment_id, original_payable, adjusted_payable, before_snapshot, after_snapshot,
           reason, adjusted_by, created_at, updated_at, deleted_at)
         VALUES (?,?,?,?,?,?,?,?,?,NULL)`,
        enrollmentId,
        before.payable,
        after.payable,
        JSON.stringify(before),
        JSON.stringify(after),
        input.reason?.trim() || null,
        adjustedBy,
        now,
        now
      )
      return true
    })
  }

  async tuitionHistory(enrollmentId: number): Promise<TuitionAdjustment[]> {
    await this.tuitionSnapshot(enrollmentId)
    return await this.queryRows<TuitionAdjustment>(
      `SELECT ta.id, ta.enrollment_id AS enrollmentId,
         ta.original_payable AS originalPayable, ta.adjusted_payable AS adjustedPayable,
         ta.before_snapshot AS beforeSnapshot, ta.after_snapshot AS afterSnapshot,
         ta.reason, ta.adjusted_by AS adjustedBy, u.full_name AS adjustedByName,
         ta.created_at AS createdAt, ta.updated_at AS updatedAt, ta.deleted_at AS deletedAt
       FROM tuition_adjustments ta
       LEFT JOIN users u ON u.id = ta.adjusted_by
       WHERE ta.enrollment_id = ? AND ta.deleted_at IS NULL
       ORDER BY ta.created_at DESC, ta.id DESC`,
      enrollmentId
    )
  }

  private async tuitionSnapshot(
    enrollmentId: number
  ): Promise<Record<string, number | string | null> & { payable: number }> {
    const row = await this.queryOne<Record<string, number | string | null> & { payable: number }>(
      `SELECT e.id AS enrollmentId, e.agreed_fee AS defaultFee, e.fee_type AS feeType,
         e.custom_fee AS customFee, e.discount, e.surcharge,
         e.payable_override AS payableOverride, et.calculated_fee AS calculatedFee,
         et.payable, et.eligible_session_count AS eligibleSessionCount,
         et.total_session_count AS totalSessionCount, et.billable_month_count AS billableMonthCount
       FROM enrollments e JOIN enrollment_tuition et ON et.enrollment_id = e.id
       WHERE e.id = ? AND e.deleted_at IS NULL`,
      enrollmentId
    )
    if (!row) throw AppError.notFound('Đăng ký lớp học')
    return row
  }
}

export const paymentRepository = new PaymentRepository()
