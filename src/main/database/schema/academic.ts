import { bigint, index, int, mysqlTable, text, uniqueIndex, varchar } from 'drizzle-orm/mysql-core'
import type { AnyMySqlColumn } from 'drizzle-orm/mysql-core'
import { timestamps } from './base'
import { teachers } from './people'

export const rooms = mysqlTable('rooms', {
  id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
  roomKey: varchar('room_key', { length: 255 }).notNull().unique(),
  code: varchar('code', { length: 255 }).notNull(),
  name: varchar('name', { length: 255 }).notNull(),
  location: varchar('location', { length: 255 }).notNull().default(''),
  capacity: int('capacity'),
  equipment: text('equipment'),
  note: text('note'),
  status: varchar('status', { length: 20 }).notNull().default('active'),
  ...timestamps
})

/** Khoá học (chương trình đào tạo) */
export const courses = mysqlTable(
  'courses',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    code: varchar('code', { length: 255 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    description: text('description'),
    /** Đơn vị VND, số nguyên — không dùng float để tránh sai số tiền tệ */
    tuitionFee: bigint('tuition_fee', { mode: 'number' }).notNull().default(0),
    durationHours: int('duration_hours').notNull().default(0),
    totalSessions: int('total_sessions').notNull().default(0),
    status: varchar('status', { length: 255 }).notNull().default('active'),
    ...timestamps
  },
  (t) => ({
    codeIdx: uniqueIndex('courses_code_unique').on(t.code),
    nameIdx: index('courses_name_idx').on(t.name),
    deletedIdx: index('courses_deleted_idx').on(t.deletedAt)
  })
)

/** Lớp học — một lần mở của khoá học */
export const classes = mysqlTable(
  'classes',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    code: varchar('code', { length: 255 }).notNull(),
    name: varchar('name', { length: 255 }).notNull(),
    courseId: bigint('course_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => courses.id),
    teacherId: bigint('teacher_id', { mode: 'number', unsigned: true }).references(
      () => teachers.id
    ),
    room: text('room'),
    startDate: varchar('start_date', { length: 32 }),
    endDate: varchar('end_date', { length: 32 }),
    maxStudents: int('max_students').notNull().default(30),
    plannedSessions: int('planned_sessions'),
    /** Học phí chốt riêng cho lần mở lớp này; không đổi khi sửa giá khóa học. */
    tuitionFee: bigint('tuition_fee', { mode: 'number' }),
    /** Năm học/giai đoạn vận hành, ví dụ 2026–2027. */
    academicYear: varchar('academic_year', { length: 255 }),
    /** Lớp liền trước trong chuỗi học tiếp qua các năm. */
    previousClassId: bigint('previous_class_id', { mode: 'number', unsigned: true }).references(
      (): AnyMySqlColumn => classes.id
    ),
    status: varchar('status', { length: 255 }).notNull().default('planned'),
    note: text('note'),
    ...timestamps
  },
  (t) => ({
    codeIdx: uniqueIndex('classes_code_unique').on(t.code),
    courseIdx: index('classes_course_idx').on(t.courseId),
    teacherIdx: index('classes_teacher_idx').on(t.teacherId),
    statusIdx: index('classes_status_idx').on(t.status),
    academicYearIdx: index('classes_academic_year_idx').on(t.academicYear),
    previousClassIdx: index('classes_previous_class_idx').on(t.previousClassId),
    deletedIdx: index('classes_deleted_idx').on(t.deletedAt)
  })
)

/**
 * Khung giờ học lặp theo tuần của một lớp.
 * Ví dụ: lớp IELTS-01 học Thứ 2 & Thứ 4, 18:00–20:00.
 * Đây là "công thức"; bảng class_sessions bên dưới là các buổi đã quy ra ngày.
 */
export const classSchedules = mysqlTable(
  'class_schedules',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    classId: bigint('class_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => classes.id, { onDelete: 'cascade' }),
    /** 0 = Chủ nhật ... 6 = Thứ bảy */
    weekday: int('weekday').notNull(),
    startTime: varchar('start_time', { length: 32 }).notNull(),
    endTime: varchar('end_time', { length: 32 }).notNull(),
    room: text('room'),
    ...timestamps
  },
  (t) => ({
    classIdx: index('class_schedules_class_idx').on(t.classId),
    deletedIdx: index('class_schedules_deleted_idx').on(t.deletedAt)
  })
)

/** Buổi học cụ thể — đơn vị dùng để điểm danh và hiển thị trên lịch */
export const classSessions = mysqlTable(
  'class_sessions',
  {
    id: bigint('id', { mode: 'number', unsigned: true }).autoincrement().primaryKey(),
    classId: bigint('class_id', { mode: 'number', unsigned: true })
      .notNull()
      .references(() => classes.id, { onDelete: 'cascade' }),
    /** 'YYYY-MM-DD' */
    sessionDate: varchar('session_date', { length: 255 }).notNull(),
    // Giữ khung gốc khi đổi giờ hoặc dời ngày để lần sinh tiếp theo không tạo lại.
    generatedFrom: varchar('generated_from', { length: 64 }),
    startTime: varchar('start_time', { length: 32 }).notNull(),
    endTime: varchar('end_time', { length: 32 }).notNull(),
    room: text('room'),
    /** Cho phép giáo viên dạy thay ở buổi lẻ */
    teacherId: bigint('teacher_id', { mode: 'number', unsigned: true }).references(
      () => teachers.id
    ),
    topic: text('topic'),
    status: varchar('status', { length: 255 }).notNull().default('scheduled'),
    note: text('note'),
    ...timestamps
  },
  (t) => ({
    classIdx: index('class_sessions_class_idx').on(t.classId),
    dateIdx: index('class_sessions_date_idx').on(t.sessionDate),
    teacherIdx: index('class_sessions_teacher_idx').on(t.teacherId),
    deletedIdx: index('class_sessions_deleted_idx').on(t.deletedAt)
  })
)

export type CourseRow = typeof courses.$inferSelect
export type ClassRow = typeof classes.$inferSelect
export type ClassScheduleRow = typeof classSchedules.$inferSelect
export type ClassSessionRow = typeof classSessions.$inferSelect
