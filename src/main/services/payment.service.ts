import { PERMISSIONS } from '@shared/constants/permissions'
import { inTransaction } from '../database/connection'
import { paymentRepository } from '../repositories/payment.repository'
import { studentRepository } from '../repositories/student.repository'
import { settingRepository } from '../repositories/setting.repository'
import { sessionStore } from './session.store'
import { audit } from './audit'
import { AppError } from '../utils/errors'
import type { PageResult } from '@shared/types/common'
import type { EnrollmentDetail, PaymentDetail, TuitionAdjustment } from '@shared/types/entities'
import type {
  DebtQuery,
  DebtRow,
  PaymentInput,
  PaymentQuery,
  ReceiptData,
  TuitionAdjustmentInput
} from '@shared/types/dto'

export class PaymentService {
  async list(query: PaymentQuery): Promise<PageResult<PaymentDetail>> {
    return paymentRepository.list(query ?? {})
  }

  async get(id: number): Promise<PaymentDetail> {
    return paymentRepository.detail(id)
  }

  async create(input: PaymentInput): Promise<PaymentDetail> {
    await this.validate(input)
    const prefix = await settingRepository.getValue('receiptPrefix', 'PT')
    const payment = await paymentRepository.create(input, sessionStore.userId(), prefix)
    await audit(
      'create',
      'payments',
      payment.id,
      `Lập phiếu thu ${payment.code} — ${payment.studentName} — ${payment.amount.toLocaleString('vi-VN')} ₫`
    )
    return payment
  }

  async update(id: number, input: PaymentInput): Promise<PaymentDetail> {
    await this.validate(input)
    const payment = await paymentRepository.update(id, input)
    await audit('update', 'payments', payment.id, `Sửa phiếu thu ${payment.code}`)
    return payment
  }

  async cancel(id: number, reason: string, updatedAt: number): Promise<boolean> {
    const userId = sessionStore.userId()
    if (!userId || !sessionStore.has(PERMISSIONS.PAYMENT_CANCEL)) throw AppError.forbidden()
    if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(updatedAt))
      throw AppError.validation('Phiếu thu không hợp lệ.')
    const note = typeof reason === 'string' ? reason.trim() : ''
    if (!note || note.length > 500)
      throw AppError.validation('Nhập lý do hủy phiếu thu, tối đa 500 ký tự.')
    return inTransaction(async () => {
      const payment = await paymentRepository.cancel(id, note, updatedAt, userId)
      await audit(
        'cancel',
        'payments',
        id,
        `Hủy phiếu thu ${payment.code} — ${payment.studentName} — ${payment.amount.toLocaleString('vi-VN')} ₫ — ${note}`,
        { reason: note, previousStatus: payment.status, amount: payment.amount }
      )
      return true
    })
  }

  async debts(query: DebtQuery): Promise<PageResult<DebtRow>> {
    return paymentRepository.debts(query ?? {})
  }

  async studentEnrollments(studentId: number): Promise<EnrollmentDetail[]> {
    return studentRepository.enrollments(studentId)
  }

  async adjustTuition(enrollmentId: number, input: TuitionAdjustmentInput): Promise<boolean> {
    const result = await paymentRepository.adjustTuition(enrollmentId, input, sessionStore.userId())
    await audit(
      'update',
      'tuition_adjustments',
      enrollmentId,
      `Điều chỉnh học phí ghi danh #${enrollmentId}`,
      { reason: input.reason?.trim() || null }
    )
    return result
  }

  async tuitionHistory(enrollmentId: number): Promise<TuitionAdjustment[]> {
    return paymentRepository.tuitionHistory(enrollmentId)
  }

  /**
   * Gom đủ dữ liệu để in phiếu thu.
   * Số liệu công nợ được tính lại tại thời điểm in, không lấy từ bản ghi cũ.
   */
  async receipt(paymentId: number): Promise<ReceiptData> {
    const payment = await paymentRepository.detail(paymentId)
    if (payment.status === 'cancelled') throw AppError.conflict('Không thể in phiếu thu đã hủy.')
    const center = await settingRepository.getCenterSettings()
    const student = await studentRepository.findByIdOrFail(payment.studentId, 'Học viên')

    let payable = payment.amount
    let paid = payment.amount
    let remaining = 0

    if (payment.enrollmentId) {
      const enrollment = (await studentRepository.enrollments(payment.studentId)).find(
        (e) => e.id === payment.enrollmentId
      )
      if (enrollment) {
        payable = enrollment.payableAmount
        paid = enrollment.paidAmount
        remaining = Math.max(0, enrollment.remainingAmount)
      }
    }

    return {
      payment: {
        refund: payment.status === 'refunded',
        code: payment.code,
        amount: payment.amount,
        method: payment.method,
        paidDate: payment.paidDate,
        note: payment.note
      },
      student: {
        code: student.code,
        fullName: student.fullName,
        phone: student.phone,
        address: student.address
      },
      className: payment.className,
      courseName: payment.courseName,
      totals: { payable, paid, remaining },
      center: {
        centerName: center.centerName,
        centerAddress: center.centerAddress,
        centerPhone: center.centerPhone,
        centerEmail: center.centerEmail,
        centerTaxCode: center.centerTaxCode
      },
      cashierName: payment.createdByName ?? sessionStore.get()?.fullName ?? '',
      printedAt: Date.now()
    }
  }

  private async validate(input: PaymentInput): Promise<void> {
    if (!input.studentId) throw AppError.validation('Chưa chọn học viên.')
    if (!input.amount || input.amount <= 0) throw AppError.validation('Số tiền phải lớn hơn 0.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.paidDate))
      throw AppError.validation('Ngày thu không hợp lệ.')
    if (!(await studentRepository.exists(input.studentId)))
      throw AppError.validation('Học viên không tồn tại.')
  }
}

export const paymentService = new PaymentService()
