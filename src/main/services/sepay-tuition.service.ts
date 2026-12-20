import { randomBytes } from 'node:crypto'
import { PERMISSIONS } from '@shared/constants/permissions'
import type {
  ResolveSepayInput,
  SepayTuitionEvent,
  SepayTuitionOutcome,
  TuitionNotice,
  TuitionNoticeInput
} from '@shared/types/sepay'
import { execute, inTransaction, queryOne, queryRows } from '../database/connection'
import { paymentRepository } from '../repositories/payment.repository'
import { settingRepository } from '../repositories/setting.repository'
import { studentRepository } from '../repositories/student.repository'
import { AppError } from '../utils/errors'
import { fetchImageData } from '../utils/image-data'
import { audit } from './audit'
import { normalizeSepayGateway, sepayAccount } from './sepay-config'
import { sessionStore } from './session.store'
import { decodeZaloAttachment } from './zalo-attachment'

interface TuitionRequest {
  reference: string
  studentId: number
  enrollmentId: number
  amount: number
  gateway: string
  accountNumber: string
  paymentId: number | null
  createdAt: number
}

interface SepayCredit {
  id: string
  gateway: string
  accountNumber: string
  amount: number
  transactionDate: string
  transactionTime: number
  transactionReference: string | null
  content: string
  code: string
}

const currency = (amount: number) => `${amount.toLocaleString('vi-VN')} ₫`
const text = (value: unknown, length: number) =>
  typeof value === 'string' ? value.trim().slice(0, length) : ''

async function eligibleEnrollment(studentId: number, enrollmentId: number) {
  if (!(await studentRepository.exists(studentId))) return undefined
  return (await studentRepository.enrollments(studentId)).find(
    (item) => item.id === enrollmentId && !item.settled && item.status !== 'withdrawn'
  )
}

async function getOrCreateRequest(
  input: TuitionNoticeInput,
  amount: number,
  account: NonNullable<ReturnType<typeof sepayAccount>>
): Promise<string> {
  const previous = await queryOne<{ reference: string }>(
    `SELECT reference FROM tuition_payment_requests
     WHERE enrollment_id = ? AND student_id = ? AND payment_id IS NULL
       AND amount = ? AND gateway = ? AND account_number = ?
     ORDER BY created_at DESC LIMIT 1`,
    input.enrollmentId,
    input.studentId,
    amount,
    account.gateway,
    account.accountNumber
  )
  if (previous) return previous.reference
  const reference = 'HP' + randomBytes(8).toString('hex').toUpperCase()
  await execute(
    `INSERT INTO tuition_payment_requests
      (reference, student_id, enrollment_id, amount, gateway, account_number, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
    reference,
    input.studentId,
    input.enrollmentId,
    amount,
    account.gateway,
    account.accountNumber,
    Date.now()
  )
  return reference
}

export async function prepareTuitionNotice(input: TuitionNoticeInput): Promise<TuitionNotice> {
  if (
    !sessionStore.has(PERMISSIONS.PAYMENT_VIEW) ||
    !sessionStore.has(PERMISSIONS.STUDENT_VIEW) ||
    !sessionStore.has(PERMISSIONS.STUDENT_ZALO_CHAT)
  )
    throw AppError.forbidden()
  if (
    !Number.isSafeInteger(input?.studentId) ||
    input.studentId <= 0 ||
    !Number.isSafeInteger(input.enrollmentId) ||
    input.enrollmentId <= 0
  ) {
    throw AppError.validation('Hãy chọn lớp cần gửi thông tin học phí.')
  }
  const { qrUrl, ...notice } = await inTransaction(async () => {
    await paymentRepository.lockEnrollment(input.enrollmentId)
    const enrollment = await eligibleEnrollment(input.studentId, input.enrollmentId)
    if (!enrollment) throw AppError.notFound('Ghi danh của học viên')
    const amount = enrollment.remainingAmount
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      throw AppError.conflict('Khoản học phí này hiện không còn công nợ.')
    }
    const center = await settingRepository.getCenterSettings()
    const lines = [
      `${center.centerName || 'Trung tâm'} · Thông báo học phí`,
      `Học viên: ${enrollment.studentName} (${enrollment.studentCode})`,
      `Lớp: ${enrollment.className}`,
      `Học phí phải đóng: ${currency(enrollment.payableAmount)}`,
      `Đã đóng: ${currency(enrollment.paidAmount)}`,
      `Còn phải đóng: ${currency(amount)}`
    ]
    const account = sepayAccount()
    if (!account) return { message: lines.join('\n'), amount, reference: null, qrUrl: null }

    const reference = await getOrCreateRequest(input, amount, account)
    const qr = new URL('https://qr.sepay.vn/img')
    qr.search = new URLSearchParams({
      acc: account.accountNumber,
      bank: account.bank,
      amount: String(amount),
      des: reference
    }).toString()
    lines.push('', `Ngân hàng: ${account.bank}`, `Số tài khoản: ${account.accountNumber}`)
    if (account.accountName) lines.push(`Chủ tài khoản: ${account.accountName}`)
    lines.push(`Nội dung chuyển khoản: ${reference}`)
    return { message: lines.join('\n'), amount, reference, qrUrl: qr }
  })
  if (!qrUrl) return { ...notice, qrImage: null }

  const pngPrefix = 'data:image/png;base64,'
  const image = await fetchImageData(qrUrl, 512 * 1024)
  const error = 'Không tải được ảnh QR học phí. Hãy kiểm tra cấu hình SePay rồi thử lại.'
  if (!image?.startsWith(pngPrefix)) throw AppError.conflict(error)
  const qrImage = {
    name: `QR-hoc-phi-${notice.reference}.png`,
    base64: image.slice(pngPrefix.length)
  }
  try {
    decodeZaloAttachment(qrImage)
  } catch {
    throw AppError.conflict(error)
  }
  return { ...notice, qrImage }
}

export function parseSepayCredit(payload: unknown): SepayCredit | null {
  if (!payload || typeof payload !== 'object')
    throw AppError.validation('Webhook SePay không hợp lệ.')
  const data = payload as Record<string, unknown>
  if (data.transferType === 'out') return null
  const id =
    typeof data.id === 'number' && Number.isSafeInteger(data.id) ? String(data.id) : data.id
  const transactionDate = text(data.transactionDate, 40)
  const transactionTime = Date.parse(transactionDate.replace(' ', 'T') + '+07:00')
  const amount = data.transferAmount
  const accountNumber = text(data.accountNumber, 40)
  const gateway = normalizeSepayGateway(text(data.gateway, 64))
  if (
    data.transferType !== 'in' ||
    typeof id !== 'string' ||
    !/^[1-9]\d{0,31}$/.test(id) ||
    typeof amount !== 'number' ||
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(transactionDate) ||
    !Number.isFinite(transactionTime) ||
    new Date(transactionTime + 7 * 3_600_000).toISOString().slice(0, 19) !==
      transactionDate.replace(' ', 'T') ||
    !gateway ||
    !/^\d{3,34}$/.test(accountNumber)
  ) {
    throw AppError.validation('Dữ liệu giao dịch SePay không hợp lệ.')
  }
  return {
    id,
    amount,
    accountNumber,
    gateway,
    transactionDate,
    transactionTime,
    content: text(data.content, 4096),
    code: text(data.code, 100),
    transactionReference: text(data.referenceCode, 128) || null
  }
}

function referencesFor(credit: SepayCredit) {
  return [
    ...new Set(
      `${credit.code} ${credit.content}`
        .toUpperCase()
        .match(/(?<![A-Z0-9])HP[A-F0-9]{16}(?![A-Z0-9])/g) ?? []
    )
  ]
}

async function findRequest(reference: string) {
  return queryOne<TuitionRequest>(
    `SELECT reference, student_id AS studentId, enrollment_id AS enrollmentId, amount, gateway,
       account_number AS accountNumber, payment_id AS paymentId, created_at AS createdAt
     FROM tuition_payment_requests WHERE reference = ? FOR UPDATE`,
    reference
  )
}

async function reconcileRequest(
  credit: SepayCredit,
  request: TuitionRequest
): Promise<{ outcome: SepayTuitionOutcome; paymentId?: number }> {
  if (request.gateway !== credit.gateway || request.accountNumber !== credit.accountNumber) {
    return { outcome: 'reference_unknown' }
  }
  if (credit.transactionTime < Math.floor(request.createdAt / 1000) * 1000)
    return { outcome: 'before_request' }
  if (request.paymentId) return { outcome: 'already_paid' }
  if (credit.amount !== request.amount) return { outcome: 'amount_mismatch' }

  await paymentRepository.lockEnrollment(request.enrollmentId)
  const enrollment = await eligibleEnrollment(request.studentId, request.enrollmentId)
  if (!enrollment || enrollment.remainingAmount < credit.amount) {
    return { outcome: 'balance_changed' }
  }
  const prefix = await settingRepository.getValue('receiptPrefix', 'PT')
  const payment = await paymentRepository.create(
    {
      studentId: request.studentId,
      enrollmentId: request.enrollmentId,
      amount: credit.amount,
      status: 'paid',
      method: 'transfer',
      paidDate: credit.transactionDate.slice(0, 10),
      note: `SePay #${credit.id} · ${request.reference}`
    },
    null,
    prefix
  )
  await execute(
    'UPDATE tuition_payment_requests SET payment_id = ? WHERE reference = ?',
    payment.id,
    request.reference
  )
  await audit('sepay-reconcile', 'payments', payment.id, `SePay ghi nhận phiếu thu ${payment.code}`)
  return { outcome: 'matched', paymentId: payment.id }
}

export async function recordSepayCredit(credit: SepayCredit) {
  const account = sepayAccount()
  if (
    !account ||
    credit.gateway !== account.gateway ||
    credit.accountNumber !== account.accountNumber
  )
    return
  const references = referencesFor(credit)
  const reference = references.length === 1 ? references[0] : null
  const initial: SepayTuitionOutcome =
    references.length > 1
      ? 'reference_ambiguous'
      : reference
        ? 'reference_unknown'
        : 'reference_missing'
  await inTransaction(async () => {
    try {
      await execute(
        `INSERT INTO sepay_tuition_events
          (id, reference, transaction_reference, transaction_date, amount, content, outcome, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        credit.id,
        reference,
        credit.transactionReference,
        credit.transactionDate,
        credit.amount,
        credit.content.slice(0, 512) || null,
        initial,
        Date.now()
      )
    } catch (error) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') return
      throw error
    }
    if (!reference) return
    const request = await findRequest(reference)
    if (!request) return
    const { outcome, paymentId } = await reconcileRequest(credit, request)
    await execute(
      'UPDATE sepay_tuition_events SET outcome = ?, payment_id = ? WHERE id = ?',
      outcome,
      paymentId ?? null,
      credit.id
    )
  })
}

export async function resolveSepay(input: ResolveSepayInput) {
  const userId = sessionStore.userId()
  if (
    !userId ||
    !sessionStore.has(PERMISSIONS.PAYMENT_VIEW) ||
    !sessionStore.has(PERMISSIONS.PAYMENT_CREATE)
  )
    throw AppError.forbidden()
  if (
    typeof input?.id !== 'string' ||
    !/^(?:sample:)?[1-9]\d{0,31}$/.test(input.id) ||
    !['create', 'link', 'close'].includes(input.action)
  )
    throw AppError.validation('Giao dịch hoặc cách xử lý không hợp lệ.')
  const note = typeof input.note === 'string' ? input.note.trim() : ''
  if (!note || note.length > 500)
    throw AppError.validation('Nhập ghi chú xử lý từ 1 đến 500 ký tự.')

  return inTransaction(async () => {
    const event = await queryOne<
      Pick<
        SepayTuitionEvent,
        'id' | 'amount' | 'transactionDate' | 'reference' | 'outcome' | 'resolution' | 'paymentId'
      >
    >(
      `SELECT id, amount, transaction_date AS transactionDate, reference, outcome, resolution,
         payment_id AS paymentId FROM sepay_tuition_events WHERE id = ? FOR UPDATE`,
      input.id
    )
    if (!event) throw AppError.notFound('Giao dịch SePay')
    if (event.outcome === 'matched' || event.resolution || event.paymentId)
      throw AppError.conflict('Giao dịch này đã hoàn tất đối soát. Hãy làm mới danh sách.')
    let paymentId: number | null = null
    let paymentCode: string | null = null
    if (input.action !== 'close') {
      const request = event.reference ? await findRequest(event.reference) : undefined
      let enrollmentId: number | null
      if (input.action === 'create') {
        const { studentId, enrollmentId: selectedId } = input
        if (
          !Number.isSafeInteger(studentId) ||
          studentId <= 0 ||
          !Number.isSafeInteger(selectedId) ||
          selectedId <= 0
        )
          throw AppError.validation('Hãy chọn học viên và lớp học.')
        await paymentRepository.lockEnrollment(selectedId)
        const enrollment = await eligibleEnrollment(studentId, selectedId)
        if (!enrollment)
          throw AppError.validation('Ghi danh không hợp lệ hoặc học viên đã nghỉ học.')
        if (event.amount > enrollment.remainingAmount)
          throw AppError.conflict(
            'Số tiền chuyển vượt công nợ hiện tại. Hãy kiểm tra lại ghi danh.'
          )
        const prefix = await settingRepository.getValue('receiptPrefix', 'PT')
        const payment = await paymentRepository.create(
          {
            studentId,
            enrollmentId: selectedId,
            amount: event.amount,
            method: 'transfer',
            paidDate: event.transactionDate.slice(0, 10),
            status: event.amount === enrollment.remainingAmount ? 'paid' : 'partial',
            note: `SePay #${event.id} · ${note}`
          },
          userId,
          prefix
        )
        paymentId = payment.id
        paymentCode = payment.code
        enrollmentId = selectedId
      } else {
        if (!Number.isSafeInteger(input.paymentId) || input.paymentId <= 0)
          throw AppError.validation('Hãy chọn phiếu thu.')
        const payment = await queryOne<{ id: number; code: string; enrollmentId: number | null }>(
          `SELECT id, code, enrollment_id AS enrollmentId FROM payments
           WHERE id = ? AND deleted_at IS NULL AND method = 'transfer'
             AND status IN ('paid', 'partial') AND amount = ? FOR UPDATE`,
          input.paymentId,
          event.amount
        )
        if (!payment)
          throw AppError.validation('Cần phiếu chuyển khoản còn hiệu lực và đúng số tiền.')
        if (await queryOne('SELECT id FROM sepay_tuition_events WHERE payment_id = ?', payment.id))
          throw AppError.conflict('Phiếu này đã liên kết với giao dịch SePay khác.')
        paymentId = payment.id
        paymentCode = payment.code
        enrollmentId = payment.enrollmentId
      }
      if (request && !request.paymentId && request.enrollmentId === enrollmentId) {
        await execute(
          'UPDATE tuition_payment_requests SET payment_id = ? WHERE reference = ?',
          paymentId,
          request.reference
        )
      }
    }
    await execute(
      `UPDATE sepay_tuition_events SET resolution = ?, resolution_note = ?, resolved_by = ?,
        resolved_at = ?, payment_id = ? WHERE id = ?`,
      input.action,
      note,
      userId,
      Date.now(),
      paymentId,
      event.id
    )
    await audit(
      'sepay-resolve',
      'sepay_tuition_events',
      null,
      `Hoàn tất đối soát SePay #${event.id}${paymentCode ? ' · ' + paymentCode : ''}`,
      { eventId: event.id, outcome: event.outcome, action: input.action, note, paymentId }
    )
    return { paymentCode }
  })
}

export function listSepayTuitionEvents(reviewOnly: boolean): Promise<SepayTuitionEvent[]> {
  if (!sessionStore.has(PERMISSIONS.PAYMENT_VIEW)) throw AppError.forbidden()
  return queryRows(
    `SELECT e.id, e.reference, e.transaction_reference AS transactionReference,
       e.transaction_date AS transactionDate, e.amount, e.content, e.outcome,
       e.resolution, e.resolution_note AS resolutionNote, e.resolved_at AS resolvedAt,
       u.full_name AS resolvedByName, p.id AS paymentId, p.code AS paymentCode
     FROM sepay_tuition_events e
     LEFT JOIN users u ON u.id = e.resolved_by
     LEFT JOIN payments p ON p.id = e.payment_id AND p.deleted_at IS NULL
     ${reviewOnly === true ? "WHERE e.outcome <> 'matched' AND e.resolution IS NULL" : ''}
     ORDER BY e.received_at DESC, e.id DESC LIMIT 100`
  )
}
