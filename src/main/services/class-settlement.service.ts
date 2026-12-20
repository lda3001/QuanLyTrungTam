import { PERMISSIONS as P } from '@shared/constants/permissions'
import {
  defaultSettlement,
  type SettlementCommand,
  type SettlementView,
  type SettlementRow,
  type SettlementTarget
} from '@shared/types/settlement'
import type { EnrollmentDetail } from '@shared/types/entities'
import { execute, queryOne, queryRows, inScheduleTransaction } from '../database/connection'
import { classRepository } from '../repositories/class.repository'
import { paymentRepository } from '../repositories/payment.repository'
import { sessionStore } from './session.store'
import { audit } from './audit'
import { AppError } from '../utils/errors'

function today() {
  return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)
}

function earned(e: EnrollmentDetail, done: number, months: number) {
  if (!done) return 0
  const prorate = (fee: number, count: number) =>
    Math.round((fee * Math.min(done, Math.max(1, count))) / Math.max(1, count))
  if (e.payableOverride !== null) return prorate(e.payableOverride, e.eligibleSessionCount)
  const rate = e.customFee ?? 0
  const base =
    e.feeType === 'monthly'
      ? rate * months
      : e.feeType === 'per_session'
        ? rate * done
        : e.feeType === 'fixed'
          ? prorate(rate, e.eligibleSessionCount)
          : prorate(e.agreedFee, e.totalSessionCount)
  return Math.max(0, base + e.surcharge - e.discount)
}

async function candidates(classId: number) {
  const targets = await queryRows<SettlementTarget & { studentId: number }>(
    `
    SELECT e.id,e.student_id AS studentId,CONCAT(c.code,' · ',c.name) AS name,
      et.payable-COALESCE(p.paid,0) AS remaining
    FROM enrollments e JOIN classes c ON c.id=e.class_id
    JOIN enrollment_tuition et ON et.enrollment_id=e.id
    LEFT JOIN (SELECT enrollment_id,SUM(amount) paid FROM tuition_postings GROUP BY enrollment_id) p ON p.enrollment_id=e.id
    WHERE c.id<>? AND c.deleted_at IS NULL AND c.status IN ('planned','ongoing')
      AND e.deleted_at IS NULL AND e.status='studying'
      AND EXISTS (SELECT 1 FROM enrollments src WHERE src.class_id=? AND src.student_id=e.student_id AND src.deleted_at IS NULL)
    HAVING remaining>0 ORDER BY c.name`,
    classId,
    classId
  )
  return (studentId: number) => targets.filter((t) => t.studentId === studentId)
}

async function preview(classId: number): Promise<SettlementRow[]> {
  const enrollments = await classRepository.studentsOfClass(classId)
  const sessions = await queryRows<{ date: string }>(
    `SELECT session_date AS date FROM class_sessions
    WHERE class_id=? AND deleted_at IS NULL AND status='done' AND session_date<=?`,
    classId,
    today()
  )
  const targets = await candidates(classId)
  return enrollments
    .filter((e) => e.status !== 'withdrawn')
    .map((e) => {
      const dates = sessions.filter((s) => s.date >= e.enrollDate)
      const done = dates.length
      const calculated = earned(e, done, new Set(dates.map((s) => s.date.slice(0, 7))).size)
      return {
        id: e.id,
        student: e.studentCode + ' · ' + e.studentName,
        enrollDate: e.enrollDate,
        planned: e.totalSessionCount,
        done,
        calculated,
        paid: e.paidAmount,
        payable: calculated,
        action: defaultSettlement(e.paidAmount, calculated),
        targets: targets(e.studentId)
      }
    })
}

async function history(classId: number): Promise<SettlementView | undefined> {
  const header = await queryOne<Omit<SettlementView, 'rows'>>(
    `SELECT cc.reason,cc.cancelled_at AS cancelledAt,u.full_name AS operator
    FROM class_cancellations cc JOIN users u ON u.id=cc.cancelled_by WHERE cc.class_id=?`,
    classId
  )
  if (!header) return
  const rows = await queryRows<SettlementRow & { studentId: number }>(
    `
    SELECT t.enrollment_id AS id,e.student_id AS studentId,CONCAT(s.code,' · ',s.full_name) AS student,
      e.enroll_date AS enrollDate,et.total_session_count AS planned,t.done,t.calculated,t.payable,t.paid,t.action,
      t.target_id AS targetId,c.name AS targetName,p.code AS refundCode
    FROM tuition_settlements t JOIN enrollments e ON e.id=t.enrollment_id
    JOIN enrollment_tuition et ON et.enrollment_id=e.id JOIN students s ON s.id=e.student_id
    LEFT JOIN payments p ON p.id=t.refund_id LEFT JOIN enrollments dest ON dest.id=t.target_id
    LEFT JOIN classes c ON c.id=dest.class_id WHERE t.class_id=? ORDER BY s.full_name`,
    classId
  )
  const targets = await candidates(classId)
  return {
    ...header,
    rows: rows.map((r) => ({
      ...r,
      targets: r.action === 'reserve' && !r.targetId ? targets(r.studentId) : []
    }))
  }
}

async function applyCredit(id: number, targetId: number, userId: number) {
  if (!Number.isSafeInteger(targetId) || targetId <= 0)
    throw AppError.validation('Chọn lớp nhận học phí.')
  await paymentRepository.lockEnrollment(targetId)
  const result = await execute(
    `UPDATE tuition_settlements t JOIN enrollments src ON src.id=t.enrollment_id
    JOIN enrollments dest ON dest.student_id=src.student_id AND dest.id=?
    JOIN classes c ON c.id=dest.class_id
    SET t.target_id=dest.id,t.applied_at=?,t.applied_by=?
    WHERE t.enrollment_id=? AND t.target_id IS NULL AND t.credit>0 AND t.action IN ('reserve','transfer')
      AND dest.deleted_at IS NULL AND dest.status='studying' AND dest.class_id<>src.class_id
      AND c.deleted_at IS NULL AND c.status IN ('planned','ongoing')`,
    targetId,
    Date.now(),
    userId,
    id
  )
  if (!result.affectedRows)
    throw AppError.conflict('Lớp nhận không hợp lệ hoặc số dư đã được sử dụng.')
  const check = await queryOne<{ remaining: number }>(
    `SELECT et.payable-COALESCE((SELECT SUM(amount) FROM tuition_postings WHERE enrollment_id=?),0) remaining
    FROM enrollment_tuition et WHERE et.enrollment_id=?`,
    targetId,
    targetId
  )
  if (!check || check.remaining < 0)
    throw AppError.conflict('Số tiền chuyển vượt công nợ lớp nhận.')
}

async function cancel(
  classId: number,
  input: Extract<SettlementCommand, { kind: 'cancel' }>,
  userId: number
) {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
  if (
    !reason ||
    reason.length > 500 ||
    !Array.isArray(input.rows) ||
    !['cash', 'transfer'].includes(input.refundMethod)
  )
    throw AppError.validation('Kiểm tra lý do hủy và phương thức hoàn tiền.')
  await queryRows('SELECT id FROM class_sessions WHERE class_id=? ORDER BY id FOR UPDATE', classId)
  const locked = await queryRows<{ id: number; studentId: number }>(
    'SELECT id,student_id studentId FROM enrollments WHERE class_id=? ORDER BY id FOR UPDATE',
    classId
  )
  const rows = await preview(classId)
  const choices = new Map(input.rows.map((r) => [r?.id, r]))
  const stale = () =>
    AppError.conflict(
      'Lịch học, học phí hoặc số tiền đã thu đã thay đổi. Hãy mở lại bảng quyết toán.'
    )
  if (rows.length !== choices.size || input.rows.length !== rows.length) throw stale()
  const now = Date.now()
  await execute(
    'INSERT INTO class_cancellations (class_id,reason,cancelled_by,cancelled_at) VALUES (?,?,?,?)',
    classId,
    reason,
    userId,
    now
  )
  for (const row of rows) {
    const choice = choices.get(row.id)
    if (
      !choice ||
      choice.done !== row.done ||
      choice.paid !== row.paid ||
      choice.calculated !== row.calculated
    )
      throw stale()
    const { action, payable } = choice
    const credit = Math.max(0, row.paid - payable)
    const valid =
      credit > 0
        ? ['refund', 'reserve', 'transfer']
        : row.paid < payable
          ? ['collect', 'waive']
          : ['balanced']
    if (!Number.isSafeInteger(payable) || payable < 0 || !valid.includes(action))
      throw AppError.validation('Kiểm tra mức thu và cách xử lý của ' + row.student)
    let refundId: number | null = null
    if (action === 'refund') {
      const refund = await paymentRepository.create(
        {
          studentId: locked.find((r) => r.id === row.id)!.studentId,
          enrollmentId: row.id,
          amount: credit,
          method: input.refundMethod,
          status: 'refunded',
          paidDate: today(),
          note: 'Hoàn học phí khi hủy lớp · ' + reason
        },
        userId,
        'PH'
      )
      refundId = refund.id
    }
    await execute(
      `INSERT INTO tuition_settlements
      (enrollment_id,class_id,done,calculated,payable,paid,credit,action,refund_id)
      VALUES (?,?,?,?,?,?,?,?,?)`,
      row.id,
      classId,
      row.done,
      row.calculated,
      payable,
      row.paid,
      credit,
      action,
      refundId
    )
    if (action === 'transfer') await applyCredit(row.id, choice.targetId ?? 0, userId)
  }
  await execute(
    "UPDATE class_sessions SET status='cancelled',updated_at=? WHERE class_id=? AND deleted_at IS NULL AND (status='scheduled' OR session_date>?)",
    now,
    classId,
    today()
  )
  await execute(
    "UPDATE enrollments SET status='completed',updated_at=? WHERE class_id=? AND deleted_at IS NULL AND status='studying'",
    now,
    classId
  )
  await execute("UPDATE classes SET status='cancelled',updated_at=? WHERE id=?", now, classId)
  await audit('cancel', 'classes', classId, 'Hủy lớp và quyết toán học phí: ' + reason, {
    count: rows.length
  })
}

export async function classSettlement(
  classId: number,
  command?: SettlementCommand
): Promise<SettlementView> {
  const userId = sessionStore.userId()
  if (!userId || ![P.CLASS_VIEW, P.PAYMENT_VIEW].every((p) => sessionStore.has(p)))
    throw AppError.forbidden()
  if (!Number.isSafeInteger(classId) || classId <= 0) throw AppError.validation('Lớp không hợp lệ.')
  if (!command) return (await history(classId)) ?? { rows: await preview(classId) }
  if (
    ![P.CLASS_UPDATE, P.PAYMENT_CREATE, P.PAYMENT_TUITION_UPDATE].every((p) => sessionStore.has(p))
  )
    throw AppError.forbidden()
  return inScheduleTransaction(async () => {
    const cls = await queryOne<{ status: string }>(
      'SELECT status FROM classes WHERE id=? AND deleted_at IS NULL FOR UPDATE',
      classId
    )
    if (!cls) throw AppError.notFound('Lớp')
    if (command.kind === 'apply') {
      if (
        !Number.isSafeInteger(command.id) ||
        !(await queryOne(
          "SELECT 1 FROM tuition_settlements WHERE enrollment_id=? AND class_id=? AND action='reserve' AND target_id IS NULL FOR UPDATE",
          command.id,
          classId
        ))
      )
        throw AppError.conflict('Không có số dư bảo lưu khả dụng.')
      await applyCredit(command.id, command.targetId, userId)
      await audit('transfer', 'enrollments', command.id, 'Sử dụng học phí bảo lưu', {
        targetId: command.targetId
      })
    } else if (command.kind === 'cancel') {
      if (
        cls.status === 'finished' ||
        (await queryOne('SELECT 1 FROM class_cancellations WHERE class_id=?', classId))
      )
        throw AppError.conflict('Lớp đã kết thúc hoặc đã quyết toán.')
      await cancel(classId, command, userId)
    } else throw AppError.validation('Thao tác không hợp lệ.')
    const result = await history(classId)
    if (!result) throw AppError.notFound('Quyết toán')
    return result
  })
}
