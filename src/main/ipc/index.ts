import { registerAuthHandlers } from './auth.handler'
import { PERMISSIONS } from '@shared/constants/permissions'
import { IPC } from '@shared/ipc/channels'
import { zaloSetupService } from '../services/zalo-setup.service'
import { listZaloInbox } from '../services/zalo-inbox.service'
import { registerHandler } from './handler-factory'
import {
  registerAttendanceHandlers,
  registerClassHandlers,
  registerCourseHandlers,
  registerSessionHandlers,
  registerStudentHandlers,
  registerTeacherHandlers
} from './academic.handler'
import {
  registerPaymentHandlers,
  registerReportHandlers,
  registerSystemHandlers,
  registerUserHandlers
} from './system.handler'

/**
 * Gọi đúng một lần sau khi database sẵn sàng và trước khi mở cửa sổ.
 * Đăng ký trùng kênh sẽ khiến Electron ném lỗi ngay — nên lỗi lặp không thể lọt.
 */
export function registerAllIpcHandlers(): void {
  registerAuthHandlers()
  registerStudentHandlers()
  registerTeacherHandlers()
  registerCourseHandlers()
  registerClassHandlers()
  registerSessionHandlers()
  registerAttendanceHandlers()
  registerPaymentHandlers()
  registerUserHandlers()
  registerReportHandlers()
  registerSystemHandlers()

  const zaloAccess = { permission: PERMISSIONS.STUDENT_ZALO_CHAT }
  registerHandler(IPC.ZALO_STATUS, zaloAccess, zaloSetupService.status)
  registerHandler(IPC.ZALO_INBOX, zaloAccess, listZaloInbox)
  registerHandler(IPC.ZALO_START_QR, zaloAccess, zaloSetupService.startQr)
  registerHandler(IPC.ZALO_QR_STATUS, zaloAccess, zaloSetupService.qrStatus)
  registerHandler(IPC.ZALO_DISCONNECT, zaloAccess, zaloSetupService.disconnect)

  console.info('[ipc] Đã đăng ký toàn bộ handler.')
}
