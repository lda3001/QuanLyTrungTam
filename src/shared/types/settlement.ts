export const settlementLabels = {
  refund: 'Hoàn tiền',
  reserve: 'Bảo lưu',
  transfer: 'Chuyển lớp',
  waive: 'Miễn nợ',
  collect: 'Giữ công nợ',
  balanced: 'Đã đủ'
}
export type SettlementAction = keyof typeof settlementLabels
export interface SettlementTarget {
  id: number
  name: string
  remaining: number
}
export interface SettlementRow {
  id: number
  student: string
  enrollDate: string
  planned: number
  done: number
  calculated: number
  paid: number
  payable: number
  action: SettlementAction
  targets: SettlementTarget[]
  targetId?: number | null
  targetName?: string | null
  refundCode?: string | null
}
export interface SettlementView {
  reason?: string
  cancelledAt?: number
  operator?: string
  rows: SettlementRow[]
}
export type SettlementChoice = Pick<
  SettlementRow,
  'id' | 'calculated' | 'paid' | 'done' | 'payable' | 'action' | 'targetId'
>
export type SettlementCommand =
  | { kind: 'cancel'; reason: string; refundMethod: 'cash' | 'transfer'; rows: SettlementChoice[] }
  | { kind: 'apply'; id: number; targetId: number }

export function defaultSettlement(paid: number, payable: number): SettlementAction {
  return paid > payable ? 'reserve' : paid < payable ? 'collect' : 'balanced'
}
