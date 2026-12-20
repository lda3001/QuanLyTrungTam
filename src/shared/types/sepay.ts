import type { ZaloAttachmentInput } from './zalo-chat'

export interface TuitionNoticeInput {
  studentId: number
  enrollmentId: number
}

export interface TuitionNotice {
  message: string
  amount: number
  reference: string | null
  qrImage: ZaloAttachmentInput | null
}

export type SepayTuitionOutcome =
  | 'matched'
  | 'reference_missing'
  | 'reference_unknown'
  | 'reference_ambiguous'
  | 'amount_mismatch'
  | 'already_paid'
  | 'balance_changed'
  | 'before_request'

export type SepayResolution = 'create' | 'link' | 'close'

export type ResolveSepayInput = { id: string; note: string } & (
  | { action: 'create'; studentId: number; enrollmentId: number }
  | { action: 'link'; paymentId: number }
  | { action: 'close' }
)

export interface SepayTuitionEvent {
  id: string
  reference: string | null
  transactionReference: string | null
  amount: number
  transactionDate: string
  content: string | null
  outcome: SepayTuitionOutcome
  paymentId: number | null
  paymentCode: string | null
  resolution: SepayResolution | null
  resolutionNote: string | null
  resolvedAt: number | null
  resolvedByName: string | null
}
