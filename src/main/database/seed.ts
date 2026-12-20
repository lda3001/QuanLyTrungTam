import { sql } from 'drizzle-orm'
import { getDb, inTransaction, type DB } from './connection'
import {
  attendance,
  classSchedules,
  classSessions,
  classes,
  courses,
  enrollments,
  payments,
  permissions,
  rolePermissions,
  roles,
  settings,
  students,
  teachers,
  users
} from './schema'
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  PERMISSION_GROUPS,
  PERMISSION_LABELS,
  ROLE_CODES,
  ROLE_LABELS
} from '@shared/constants/permissions'
import { hashPassword } from '../utils/crypto'

/** Khởi tạo quyền, cấu hình và tài khoản cho database mới. */
export async function seedDatabase(demo: boolean): Promise<void> {
  await inTransaction(async () => {
    const db = getDb()
    const now = Date.now()
    await seedPermissions(db, now)
    await seedRoles(db, now)
    const adminId = await seedAdminUser(db, now)
    await seedSettings(db, now)
    if (demo) {
      const [student] = await db.select({ id: students.id }).from(students).limit(1)
      if (student) throw new Error('Dữ liệu mẫu chỉ được tạo khi chưa có học viên.')
      await seedDemoData(db, now, adminId)
    }
  })
}

/* ------------------------------------------------------------------ */

async function seedPermissions(db: DB, now: number): Promise<void> {
  const groupOf = new Map<string, string>()
  for (const g of PERMISSION_GROUPS) {
    for (const p of g.permissions) groupOf.set(p, g.key)
  }

  const rows = ALL_PERMISSIONS.map((code) => ({
    code,
    name: PERMISSION_LABELS[code] ?? code,
    groupKey: groupOf.get(code) ?? 'other',
    createdAt: now,
    updatedAt: now,
    deletedAt: null
  }))

  // Bổ sung quyền mới khi cập nhật ứng dụng.
  await db
    .insert(permissions)
    .values(rows)
    .onDuplicateKeyUpdate({ set: { code: sql`${permissions.code}` } })
}

async function seedRoles(db: DB, now: number): Promise<void> {
  const existing = await db.select({ id: roles.id, code: roles.code }).from(roles)
  const byCode = new Map(existing.map((r) => [r.code, r.id]))

  for (const code of Object.values(ROLE_CODES)) {
    let roleId = byCode.get(code)

    if (!roleId) {
      const [inserted] = await db
        .insert(roles)
        .values({
          code,
          name: ROLE_LABELS[code] ?? code,
          description: `Vai trò ${ROLE_LABELS[code] ?? code}`,
          isSystem: 1,
          createdAt: now,
          updatedAt: now,
          deletedAt: null
        })
        .$returningId()
      roleId = inserted.id
    }

    const perms = DEFAULT_ROLE_PERMISSIONS[code].map((permissionCode) => ({
      roleId: roleId as number,
      permissionCode,
      createdAt: now,
      updatedAt: now,
      deletedAt: null
    }))
    if (perms.length > 0) {
      await db
        .insert(rolePermissions)
        .values(perms)
        .onDuplicateKeyUpdate({ set: { roleId: sql`${rolePermissions.roleId}` } })
    }
  }
}

async function seedAdminUser(db: DB, now: number): Promise<number> {
  const [existingUser] = await db.select({ id: users.id }).from(users).limit(1)
  if (existingUser) return existingUser.id
  const password = process.env['BOOTSTRAP_ADMIN_PASSWORD']
  if (!password || password.length < 8 || password.length > 64) {
    throw new Error('Đặt BOOTSTRAP_ADMIN_PASSWORD từ 8 đến 64 ký tự để tạo tài khoản admin.')
  }

  const [adminRole] = await db
    .select()
    .from(roles)
    .where(sql`${roles.code} = 'admin'`)
    .limit(1)
  if (!adminRole) throw new Error('Chưa có vai trò admin.')

  const [admin] = await db
    .insert(users)
    .values({
      username: 'admin',
      passwordHash: hashPassword(password),
      fullName: 'Quản trị viên',
      email: 'admin@trungtam.vn',
      phone: null,
      roleId: adminRole.id,
      teacherId: null,
      avatar: null,
      isActive: 1,
      lastLoginAt: null,
      securityQuestion: null,
      securityAnswerHash: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null
    })
    .onDuplicateKeyUpdate({ set: { id: sql`${users.id}` } })
    .$returningId()
  return admin.id
}

async function seedSettings(db: DB, now: number): Promise<void> {
  const defaults: { key: string; value: string; groupKey: string; description: string }[] = [
    {
      key: 'centerName',
      value: 'Trung Tâm Đào Tạo ABC',
      groupKey: 'center',
      description: 'Tên trung tâm'
    },
    {
      key: 'centerAddress',
      value: '123 Nguyễn Trãi, Thanh Xuân, Hà Nội',
      groupKey: 'center',
      description: 'Địa chỉ'
    },
    { key: 'centerPhone', value: '0243 123 4567', groupKey: 'center', description: 'Điện thoại' },
    { key: 'centerEmail', value: 'lienhe@trungtam.vn', groupKey: 'center', description: 'Email' },
    { key: 'centerTaxCode', value: '0101234567', groupKey: 'center', description: 'Mã số thuế' },
    { key: 'receiptPrefix', value: 'PT', groupKey: 'code', description: 'Tiền tố mã phiếu thu' },
    { key: 'studentPrefix', value: 'HV', groupKey: 'code', description: 'Tiền tố mã học viên' },
    { key: 'teacherPrefix', value: 'GV', groupKey: 'code', description: 'Tiền tố mã giáo viên' },
    { key: 'currency', value: 'VND', groupKey: 'general', description: 'Đơn vị tiền tệ' }
  ]

  await db
    .insert(settings)
    .values(defaults.map((d) => ({ ...d, createdAt: now, updatedAt: now, deletedAt: null })))
    .onDuplicateKeyUpdate({ set: { id: sql`${settings.id}` } })
}

/* ------------------------------------------------------------------ *
 * Dữ liệu mẫu — giúp Dashboard và biểu đồ có nội dung ngay lần chạy đầu
 * ------------------------------------------------------------------ */

function pad(n: number, len = 4): string {
  return String(n).padStart(len, '0')
}

function ymd(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

async function seedDemoData(db: DB, now: number, adminId: number): Promise<void> {
  const today = new Date()
  const base = { createdAt: now, updatedAt: now, deletedAt: null }

  /* --- Giáo viên --- */
  const teacherSeed = [
    { name: 'Nguyễn Thu Hà', spec: 'Tiếng Anh giao tiếp', degree: 'Thạc sĩ', salary: 18_000_000 },
    { name: 'Trần Minh Quân', spec: 'IELTS', degree: 'Cử nhân', salary: 22_000_000 },
    { name: 'Lê Hoàng Nam', spec: 'Toán tư duy', degree: 'Thạc sĩ', salary: 16_000_000 },
    { name: 'Phạm Thuỳ Linh', spec: 'Tin học văn phòng', degree: 'Cử nhân', salary: 14_000_000 },
    { name: 'Vũ Đức Anh', spec: 'Lập trình', degree: 'Kỹ sư', salary: 25_000_000 }
  ]
  const teacherIds: number[] = []
  for (const [i, t] of teacherSeed.entries()) {
    const [row] = await db
      .insert(teachers)
      .values({
        code: `GV${pad(i + 1)}`,
        fullName: t.name,
        gender: i % 2 === 0 ? 'female' : 'male',
        birthDate: `199${i}-0${(i % 9) + 1}-15`,
        email: `gv${i + 1}@trungtam.vn`,
        phone: `09${pad(10000000 + i * 111111, 8)}`,
        address: 'Hà Nội',
        specialization: t.spec,
        degree: t.degree,
        salary: t.salary,
        hireDate: `202${i % 5}-03-01`,
        status: 'active',
        note: null,
        ...base
      })
      .$returningId()
    teacherIds.push(row.id)
  }

  /* --- Khoá học --- */
  const courseSeed = [
    { name: 'Tiếng Anh Giao Tiếp Cơ Bản', fee: 4_500_000, hours: 48, sessions: 24 },
    { name: 'Luyện Thi IELTS 6.5+', fee: 12_000_000, hours: 96, sessions: 48 },
    { name: 'Toán Tư Duy Tiểu Học', fee: 3_200_000, hours: 36, sessions: 18 },
    { name: 'Tin Học Văn Phòng', fee: 2_800_000, hours: 30, sessions: 15 },
    { name: 'Lập Trình Python Cho Người Mới', fee: 6_500_000, hours: 60, sessions: 30 }
  ]
  const courseIds: number[] = []
  for (const [i, c] of courseSeed.entries()) {
    const [row] = await db
      .insert(courses)
      .values({
        code: `KH${pad(i + 1)}`,
        name: c.name,
        description: `Khoá học ${c.name} — lộ trình bài bản, lớp nhỏ, có kiểm tra định kỳ.`,
        tuitionFee: c.fee,
        durationHours: c.hours,
        totalSessions: c.sessions,
        status: 'active',
        ...base
      })
      .$returningId()
    courseIds.push(row.id)
  }

  /* --- Học viên --- */
  const firstNames = ['An', 'Bình', 'Chi', 'Dũng', 'Giang', 'Hà', 'Hùng', 'Khánh', 'Lan', 'Minh']
  const lastNames = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi']
  const middle = ['Văn', 'Thị', 'Đức', 'Ngọc', 'Quang', 'Thu']
  const studentIds: number[] = []

  for (let i = 0; i < 60; i++) {
    const name = `${lastNames[i % lastNames.length]} ${middle[i % middle.length]} ${firstNames[i % firstNames.length]}`
    const [row] = await db
      .insert(students)
      .values({
        code: `HV${pad(i + 1)}`,
        fullName: name,
        gender: i % 3 === 0 ? 'female' : 'male',
        birthDate: `${2000 + (i % 12)}-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
        email: `hocvien${i + 1}@gmail.com`,
        phone: `03${pad(20000000 + i * 137, 8)}`,
        address: `Số ${i + 1}, Quận ${(i % 12) + 1}, Hà Nội`,
        // Lớp ở trường phổ thông: khối 6–12, ban A/B/C/D
        schoolClass: `${6 + (i % 7)}${['A', 'B', 'C', 'D'][i % 4]}${(i % 3) + 1}`,
        guardianName: i % 2 === 0 ? `${lastNames[(i + 1) % lastNames.length]} Văn Phụ Huynh` : null,
        guardianPhone: i % 2 === 0 ? `098${pad(1000000 + i * 31, 7)}` : null,
        note: null,
        status: i % 17 === 0 ? 'inactive' : 'active',
        avatar: null,
        ...base
      })
      .$returningId()
    studentIds.push(row.id)
  }

  /* --- Lớp học + khung giờ --- */
  const classIds: number[] = []
  for (const [i, courseId] of courseIds.entries()) {
    const start = new Date(today)
    start.setMonth(start.getMonth() - 2)
    const end = new Date(today)
    end.setMonth(end.getMonth() + 2)

    const [row] = await db
      .insert(classes)
      .values({
        code: `L${pad(i + 1, 3)}`,
        name: `${courseSeed[i].name.split(' ').slice(0, 3).join(' ')} - K${i + 1}`,
        courseId,
        teacherId: teacherIds[i % teacherIds.length],
        room: `P.${101 + i}`,
        startDate: ymd(start),
        endDate: ymd(end),
        maxStudents: 25,
        tuitionFee: courseSeed[i].fee,
        plannedSessions: courseSeed[i].sessions,
        status: 'ongoing',
        note: null,
        ...base
      })
      .$returningId()
    classIds.push(row.id)

    // Mỗi lớp học 2 buổi/tuần
    const weekdays = i % 2 === 0 ? [2, 5] : [3, 6]
    for (const weekday of weekdays) {
      await db.insert(classSchedules).values({
        classId: row.id,
        weekday,
        startTime: i % 2 === 0 ? '18:00' : '08:00',
        endTime: i % 2 === 0 ? '20:00' : '10:00',
        room: `P.${101 + i}`,
        ...base
      })
    }
  }

  /* --- Ghi danh --- */
  const enrollmentIds: { id: number; studentId: number; fee: number }[] = []
  for (const [i, studentId] of studentIds.entries()) {
    const classIdx = i % classIds.length
    const fee = courseSeed[classIdx].fee
    const enrollDate = new Date(today)
    enrollDate.setDate(enrollDate.getDate() - (60 - i))

    const [row] = await db
      .insert(enrollments)
      .values({
        studentId,
        classId: classIds[classIdx],
        enrollDate: ymd(enrollDate),
        status: 'studying',
        agreedFee: fee,
        discount: i % 10 === 0 ? 500_000 : 0,
        note: null,
        ...base
      })
      .$returningId()
    enrollmentIds.push({ id: row.id, studentId, fee: fee - (i % 10 === 0 ? 500_000 : 0) })
  }

  /* --- Buổi học: 6 tuần gần đây + 4 tuần tới --- */
  const sessionIds: { id: number; classId: number; date: string }[] = []
  for (const [ci, classId] of classIds.entries()) {
    const weekdays = ci % 2 === 0 ? [2, 5] : [3, 6]
    for (let w = -6; w <= 4; w++) {
      for (const wd of weekdays) {
        const d = new Date(today)
        d.setDate(d.getDate() - d.getDay() + wd + w * 7)
        const dateStr = ymd(d)
        const isPast = d.getTime() < today.getTime()

        const [row] = await db
          .insert(classSessions)
          .values({
            classId,
            sessionDate: dateStr,
            startTime: ci % 2 === 0 ? '18:00' : '08:00',
            endTime: ci % 2 === 0 ? '20:00' : '10:00',
            room: `P.${101 + ci}`,
            teacherId: teacherIds[ci % teacherIds.length],
            topic: `Buổi ${w + 7}`,
            status: isPast ? 'done' : 'scheduled',
            note: null,
            ...base
          })
          .$returningId()
        sessionIds.push({ id: row.id, classId, date: dateStr })
      }
    }
  }

  /* --- Điểm danh cho các buổi đã diễn ra --- */
  const enrollmentsByClass = new Map<number, number[]>()
  for (const [i, studentId] of studentIds.entries()) {
    const classId = classIds[i % classIds.length]
    const arr = enrollmentsByClass.get(classId) ?? []
    arr.push(studentId)
    enrollmentsByClass.set(classId, arr)
  }

  let seedTick = 0
  for (const s of sessionIds) {
    if (new Date(s.date).getTime() >= today.getTime()) continue
    const list = enrollmentsByClass.get(s.classId) ?? []
    for (const studentId of list) {
      seedTick++
      const status =
        seedTick % 13 === 0
          ? 'absent'
          : seedTick % 7 === 0
            ? 'excused'
            : seedTick % 11 === 0
              ? 'late'
              : 'present'
      await db
        .insert(attendance)
        .values({
          sessionId: s.id,
          studentId,
          status,
          note: null,
          markedBy: adminId,
          markedAt: now,
          ...base
        })
        .onDuplicateKeyUpdate({ set: { id: sql`${attendance.id}` } })
    }
  }

  /* --- Phiếu thu: trải đều 6 tháng gần nhất để biểu đồ có xu hướng --- */
  let receiptNo = 0
  for (const [i, e] of enrollmentIds.entries()) {
    // ~75% học viên đã đóng ít nhất một phần
    if (i % 4 === 3) continue

    const full = i % 3 !== 0
    const amount = full ? e.fee : Math.round(e.fee / 2 / 100_000) * 100_000
    const d = new Date(today)
    d.setMonth(d.getMonth() - (i % 6))
    d.setDate(((i * 3) % 27) + 1)

    receiptNo++
    await db.insert(payments).values({
      code: `PT${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${pad(receiptNo)}`,
      studentId: e.studentId,
      enrollmentId: e.id,
      amount,
      method: i % 3 === 0 ? 'transfer' : i % 5 === 0 ? 'card' : 'cash',
      status: 'paid',
      paidDate: ymd(d),
      note: full ? 'Đóng đủ học phí' : 'Đóng đợt 1',
      createdBy: adminId,
      ...base
    })
  }
}
