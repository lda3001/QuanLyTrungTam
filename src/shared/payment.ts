import type { PaymentDetail } from './types/entities'

export function paymentLockReason(payment: PaymentDetail): string | undefined {
  if (payment.status === 'cancelled') return 'Phiếu thu đã hủy.'
  if (payment.settled) return 'Ghi danh đã quyết toán khi hủy lớp.'
  if (payment.reconciled) return 'Phiếu đã liên kết với giao dịch SePay.'
  if (payment.status === 'refunded') return 'Phiếu đã hoàn tiền.'
}

export function receiptAmount(payment: PaymentDetail): number {
  if (payment.status === 'cancelled') return 0
  if (payment.settlementRefund) return -payment.amount
  return payment.status === 'refunded' ? 0 : payment.amount
}
