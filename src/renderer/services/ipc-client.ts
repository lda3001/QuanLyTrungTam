import axios from 'axios'
import type { AppApi } from '@shared/ipc/api'
import type { IpcResult } from '@shared/types/common'
import type { ZaloStickerQuery } from '@shared/types/zalo-chat'

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export async function call<T>(promise: Promise<IpcResult<T>>): Promise<T> {
  const result = await promise
  if (result?.ok === true) return result.data

  // Proxy và máy chủ cũ có thể trả HTML, kể cả khi HTTP báo thành công.
  const error = result?.error
  if (typeof error?.code !== 'string' || typeof error.message !== 'string')
    throw new ApiError(
      'UNKNOWN',
      'Máy chủ trả về phản hồi không hợp lệ. Hãy kiểm tra phiên bản máy chủ và tải lại trang.'
    )
  throw new ApiError(error.code, error.message, error.details)
}

const client = axios.create({ baseURL: '/api', withCredentials: true })
type Config = { method: string; url: string; data?: unknown; params?: unknown }

function endpoint(group: string, action: string, args: unknown[]): Config {
  const [a, b, c, d] = args
  const id = Number(a)
  const base: Record<string, string> = {
    students: '/students',
    teachers: '/teachers',
    courses: '/courses',
    classes: '/classes',
    sessions: '/sessions',
    payments: '/payments',
    users: '/users',
    roles: '/roles'
  }
  if (group === 'auth') {
    const auth: Record<string, Config> = {
      login: { method: 'post', url: '/auth/login', data: a },
      logout: { method: 'post', url: '/auth/logout' },
      me: { method: 'get', url: '/auth/me' },
      changePassword: { method: 'post', url: '/auth/change-password', data: a },
      securityQuestion: { method: 'get', url: '/auth/security-question', params: { username: a } },
      resetPassword: { method: 'post', url: '/auth/reset-password', data: a }
    }
    if (auth[action]) return auth[action]
  }
  if (base[group]) {
    if (action === 'list') return { method: 'get', url: base[group], params: a }
    if (action === 'get') return { method: 'get', url: `${base[group]}/${id}` }
    if (action === 'create') return { method: 'post', url: base[group], data: a }
    if (action === 'update') return { method: 'put', url: `${base[group]}/${id}`, data: b }
    if (action === 'remove') return { method: 'delete', url: `${base[group]}/${id}` }
  }
  const routes: Record<string, Config> = {
    'zalo.status': { method: 'get', url: '/zalo/status' },
    'zalo.inbox': { method: 'get', url: '/zalo/inbox', params: a },
    'zalo.startQr': { method: 'post', url: '/zalo/qr' },
    'zalo.qrStatus': { method: 'get', url: '/zalo/qr' },
    'zalo.disconnect': { method: 'post', url: '/zalo/disconnect' },
    'students.bulkRemove': { method: 'post', url: '/students/bulk-delete', data: { ids: a } },
    'students.options': { method: 'get', url: '/students/options', params: { keyword: a } },
    'students.schoolClasses': { method: 'get', url: '/students/school-classes' },
    'students.importRows': { method: 'post', url: '/students/import', data: { rows: a } },
    'students.classes': { method: 'get', url: `/students/${id}/classes` },
    'students.payments': { method: 'get', url: `/students/${id}/payments` },
    'students.zaloResolve': {
      method: 'get', url: `/students/${id}/zalo`, params: { recipient: b }
    },
    'students.zaloProfile': {
      method: 'get', url: `/students/${id}/zalo/profile`,
      params: { recipient: b, contactId: c }
    },
    'students.zaloHistory': {
      method: 'get', url: `/students/${id}/zalo/messages`,
      params: { recipient: b, conversationId: c, page: d }
    },
    'students.zaloSend': {
      method: 'post', url: `/students/${id}/zalo/messages`, data: { recipient: b, input: c }
    },
    'students.zaloStickers': {
      method: 'get', url: `/students/${id}/zalo/stickers`,
      params: { ...(c as ZaloStickerQuery), recipient: b }
    },
    'students.zaloFriendStatus': {
      method: 'get', url: `/students/${id}/zalo/friend-request`,
      params: { recipient: b, contactId: c }
    },
    'students.zaloFriendInvite': {
      method: 'post', url: `/students/${id}/zalo/friend-request`, data: { recipient: b, input: c }
    },
    'teachers.options': { method: 'get', url: '/teachers/options' },
    'courses.options': { method: 'get', url: '/courses/options' },
    'classes.options': {
      method: 'get',
      url: '/classes/options',
      params: { includeFinished: a }
    },
    'classes.settlement': { method: b ? 'post' : 'get', url: `/classes/${id}/settlement`, data: b },
    'classes.students': { method: 'get', url: `/classes/${id}/students` },
    'classes.availableStudents': {
      method: 'get',
      url: `/classes/${id}/available-students`,
      params: { keyword: b }
    },
    'classes.enroll': {
      method: 'post',
      url: `/classes/${(a as { classId?: number } | undefined)?.classId ?? 0}/enroll`,
      data: a
    },
    'classes.updateEnrollment': {
      method: 'put',
      url: `/classes/enrollments/${(a as { id?: number } | undefined)?.id ?? 0}`,
      data: a
    },
    'classes.continueClass': {
      method: 'post',
      url: `/classes/${id}/continue`,
      data: b
    },
    'classes.unenroll': { method: 'post', url: '/classes/0/unenroll', data: { enrollmentId: a } },
    'sessions.move': {
      method: 'post',
      url: `/sessions/${(a as { id?: number } | undefined)?.id ?? 0}/move`,
      data: a
    },
    'rooms.list': { method: 'get', url: '/rooms' },
    'rooms.save': { method: 'post', url: '/rooms', data: a },
    'rooms.bookings': { method: 'get', url: '/rooms/bookings', params: { from:a, to:b } },
    'sessions.preview': { method: 'post', url: '/sessions/preview', data: a },
    'sessions.generate': { method: 'post', url: '/sessions/generate', data: a },
    'attendance.bySession': { method: 'get', url: `/attendance/session/${id}` },
    'attendance.mark': { method: 'post', url: '/attendance/mark', data: a },
    'attendance.markMulti': { method: 'post', url: '/attendance/mark-multi', data: a },
    'attendance.history': { method: 'get', url: '/attendance/history', params: a },
    'attendance.grid': { method: 'get', url: '/attendance/grid', params: a },
    'attendance.studentSummary': { method: 'get', url: `/attendance/student/${id}/summary` },
     'payments.cancel': { method: 'post', url: `/payments/${id}/cancel`, data: { reason: b, updatedAt: c } },
    'payments.debts': { method: 'get', url: '/payments/debts', params: a },
    'payments.receipt': { method: 'get', url: `/payments/${id}/receipt` },
    'payments.prepareTuitionNotice': { method: 'post', url: '/payments/tuition-notice', data: a },
    'payments.sepayEvents': { method: 'get', url: '/payments/sepay-events', params: { reviewOnly: a } },
    'payments.resolveSepay': { method: 'post', url: '/payments/sepay-events/resolve', data: a },
    'payments.studentEnrollments': {
      method: 'get',
      url: '/payments/student-enrollments',
      params: { studentId: a }
    },
    'payments.adjustTuition': {
      method: 'put',
      url: `/payments/enrollments/${id}/tuition`,
      data: b
    },
    'payments.tuitionHistory': {
      method: 'get',
      url: `/payments/enrollments/${id}/tuition-history`
    },
    'users.resetPassword': {
      method: 'post',
      url: `/users/${(a as { userId?: number } | undefined)?.userId ?? 0}/reset-password`,
      data: a
    },
    'roles.options': { method: 'get', url: '/roles/options' },
    'dashboard.data': { method: 'get', url: '/dashboard' },
    'reports.revenue': { method: 'get', url: '/reports/revenue', params: a },
    'reports.tuition': { method: 'get', url: '/reports/tuition', params: a },
    'reports.attendance': { method: 'get', url: '/reports/attendance', params: a },
    'reports.students': { method: 'get', url: '/reports/student', params: a },
    'reports.teachers': { method: 'get', url: '/reports/teacher', params: a },
    'settings.getAll': { method: 'get', url: '/settings' },
    'settings.update': { method: 'put', url: '/settings', data: a },
    'logs.list': { method: 'get', url: '/logs', params: a },
    'app.info': { method: 'get', url: '/app/info' }
  }
  const route = routes[`${group}.${action}`]
  if (!route) throw new ApiError('UNKNOWN', `API web chưa hỗ trợ ${group}.${action}.`)
  return route
}

/** HTTP facade: renderer feature services retain their existing typed contracts. */
export function api(): AppApi {
  // Electron exposes the typed IPC bridge through preload. Calling HTTP from a
  // file:// renderer has no /api origin, which made every Dashboard request
  // fail silently and left its cards at zero. The browser build has no bridge,
  // so it continues to use the HTTP facade below.
  if (typeof window !== 'undefined' && window.api) return window.api

  return new Proxy(
    {},
    {
      get: (_target, group: string) =>
        new Proxy(
          {},
          {
            get:
              (_child, action: string) =>
              (...args: unknown[]) => {
                const config = endpoint(group, action, args)
                return client
                  .request<IpcResult<unknown>>(config)
                  .then((r) => r.data)
                  .catch(
                    (error) =>
                      error.response?.data ?? {
                        ok: false,
                        error: { code: 'UNKNOWN', message: 'Không thể kết nối đến máy chủ.' }
                      }
                  )
              }
          }
        )
    }
  ) as AppApi
}
