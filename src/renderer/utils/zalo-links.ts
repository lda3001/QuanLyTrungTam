import type { Student } from '@shared/types/entities'
import type { ZaloRecipient } from '@shared/types/zalo-chat'
import { normalizeZaloPhone } from '@shared/utils/zalo-phone'

export function messagePath(studentId: number, recipient: ZaloRecipient): string {
  return `/messages?${new URLSearchParams({ studentId: String(studentId), recipient })}`
}

export function studentMessageRecipients(student: Student) {
  const recipients: { recipient: ZaloRecipient; name: string; phone: string; avatar?: string }[] =
    []
  if (student.phone && normalizeZaloPhone(student.phone)) {
    recipients.push({
      recipient: 'student',
      name: student.fullName,
      phone: student.phone,
      avatar: student.avatar || undefined
    })
  }
  if (student.guardianPhone && normalizeZaloPhone(student.guardianPhone)) {
    recipients.push({
      recipient: 'guardian',
      name: student.guardianName?.trim() || 'Người giám hộ',
      phone: student.guardianPhone
    })
  }
  return recipients
}
