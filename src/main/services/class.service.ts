import { classRepository } from '../repositories/class.repository'
import { courseRepository } from '../repositories/course.repository'
import { audit } from './audit'
import { AppError } from '../utils/errors'
import type { PageResult, SelectOption } from '@shared/types/common'
import type { ClassRoomDetail, EnrollmentDetail, Student } from '@shared/types/entities'
import type {
  ClassInput,
  ClassQuery,
  ContinueClassInput,
  EnrollImportInput,
  EnrollInput,
  ImportResult,
  UpdateEnrollmentInput
} from '@shared/types/dto'

export class ClassService {
  async list(query: ClassQuery): Promise<PageResult<ClassRoomDetail>> {
    return classRepository.list(query ?? {})
  }

  async get(id: number): Promise<ClassRoomDetail> {
    return classRepository.detail(id)
  }

  async create(input: ClassInput): Promise<ClassRoomDetail> {
    await this.validate(input)
    const cls = await classRepository.create(input)
    await audit('create', 'classes', cls.id, `Thêm lớp ${cls.code} — ${cls.name}`)
    return cls
  }

  async update(id: number, input: ClassInput): Promise<ClassRoomDetail> {
    await this.validate(input)
    const cls = await classRepository.update(id, input)
    await audit('update', 'classes', cls.id, `Cập nhật lớp ${cls.code} — ${cls.name}`)
    return cls
  }

  async continueClass(sourceClassId: number, input: ContinueClassInput): Promise<ClassRoomDetail> {
    if (!Number.isInteger(sourceClassId) || sourceClassId < 1) {
      throw AppError.validation('Lớp nguồn không hợp lệ.')
    }
    if (!input.name?.trim()) throw AppError.validation('Tên lớp mới không được để trống.')
    if (!/^\d{4}\s*[–-]\s*\d{4}$/.test(input.academicYear?.trim() ?? '')) {
      throw AppError.validation('Năm học phải có dạng 2026–2027.')
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate ?? '')) {
      throw AppError.validation('Ngày bắt đầu không hợp lệ.')
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.endDate ?? '') || input.endDate < input.startDate) {
      throw AppError.validation('Ngày kết thúc phải từ ngày bắt đầu trở đi.')
    }
    if (input.maxStudents < 1) throw AppError.validation('Sĩ số tối đa phải lớn hơn 0.')
    if (!Number.isFinite(input.tuitionFee) || input.tuitionFee < 0) {
      throw AppError.validation('Học phí lớp mới phải là số không âm.')
    }
    if (!input.schedules?.length) throw AppError.validation('Cần ít nhất một lịch học hàng tuần.')

    const seen = new Set<string>()
    for (const schedule of input.schedules) {
      if (schedule.weekday < 0 || schedule.weekday > 6 || schedule.startTime >= schedule.endTime) {
        throw AppError.validation('Lịch học chuyển tiếp không hợp lệ.')
      }
      const key = `${schedule.weekday}|${schedule.startTime}`
      if (seen.has(key)) throw AppError.validation('Có hai lịch học trùng thời gian.')
      seen.add(key)
    }

    const nextClass = await classRepository.continueClass(sourceClassId, input)
    await audit(
      'continue',
      'classes',
      nextClass.id,
      `Mở lớp tiếp tục ${nextClass.code} — ${nextClass.name} từ lớp #${sourceClassId}`,
      {
        sourceClassId,
        academicYear: input.academicYear,
        transferredStudents: input.transferStudentIds?.length ?? 0,
        tuitionFee: input.tuitionFee,
        carryDiscounts: input.carryDiscounts === true
      }
    )
    return nextClass
  }

  async remove(id: number): Promise<boolean> {
    const cls = await classRepository.findByIdOrFail(id, 'Lớp học')
    await classRepository.assertDeletable(id)
    const done = await classRepository.softDelete(id)
    if (done) await audit('delete', 'classes', id, `Xoá lớp ${cls.code} — ${cls.name}`)
    return done
  }

  async options(includeFinished = false): Promise<SelectOption[]> {
    return classRepository.options(includeFinished)
  }

  async students(classId: number): Promise<EnrollmentDetail[]> {
    return classRepository.studentsOfClass(classId)
  }

  async availableStudents(classId: number, keyword?: string): Promise<Student[]> {
    return classRepository.availableStudents(classId, keyword)
  }

  async enroll(input: EnrollInput): Promise<number> {
    if (!input.studentIds?.length) throw AppError.validation('Chưa chọn học viên nào.')
    const count = await classRepository.enroll(input)
    await audit(
      'enroll',
      'enrollments',
      input.classId,
      `Xếp ${count} học viên vào lớp #${input.classId}`,
      {
        studentIds: input.studentIds
      }
    )
    return count
  }

  async updateEnrollment(input: UpdateEnrollmentInput): Promise<EnrollmentDetail> {
    if (!input?.id) throw AppError.validation('Thiếu thông tin ghi danh.')
    const parsedDate = input.enrollDate ? new Date(`${input.enrollDate}T00:00:00Z`) : null
    if (
      !input.enrollDate ||
      !/^\d{4}-\d{2}-\d{2}$/.test(input.enrollDate) ||
      !parsedDate ||
      Number.isNaN(parsedDate.getTime()) ||
      parsedDate.toISOString().slice(0, 10) !== input.enrollDate
    ) {
      throw AppError.validation('Ngày ghi danh không hợp lệ.')
    }

    const { enrollment, oldDate, oldPayable } = await classRepository.updateEnrollmentDate(
      input.id,
      input.enrollDate
    )
    await audit(
      'update',
      'enrollments',
      input.id,
      `Sửa ngày ghi danh của ${enrollment.studentName}: ${oldDate} → ${input.enrollDate}`,
      {
        oldDate,
        newDate: input.enrollDate,
        oldPayable,
        newPayable: enrollment.payableAmount
      }
    )
    return enrollment
  }

  async unenroll(enrollmentId: number): Promise<boolean> {
    const done = await classRepository.unenroll(enrollmentId)
    if (done)
      await audit(
        'unenroll',
        'enrollments',
        enrollmentId,
        `Gỡ học viên khỏi lớp (ghi danh #${enrollmentId})`
      )
    return done
  }

  /** Xếp học viên vào lớp hàng loạt từ file Excel (chỉ khớp học viên đã có) */
  async enrollImport(input: EnrollImportInput): Promise<ImportResult> {
    if (!input?.rows?.length) throw AppError.validation('Không có dòng nào để nhập.')
    const result = await classRepository.enrollImport(input)
    await audit(
      'enroll',
      'enrollments',
      input.classId,
      `Nhập Excel xếp lớp: ${result.inserted}/${result.total} học viên vào lớp #${input.classId}`,
      { failed: result.failed }
    )
    return result
  }

  private async validate(input: ClassInput): Promise<void> {
    if (!input.name?.trim()) throw AppError.validation('Tên lớp không được để trống.')
    if (!(await courseRepository.exists(input.courseId)))
      throw AppError.validation('Khoá học không tồn tại.')
    if (input.maxStudents < 1) throw AppError.validation('Sĩ số tối đa phải lớn hơn 0.')
    if (input.tuitionFee != null && (!Number.isFinite(input.tuitionFee) || input.tuitionFee < 0)) {
      throw AppError.validation('Học phí lớp phải là số không âm.')
    }

    if (input.startDate && input.endDate && input.startDate > input.endDate) {
      throw AppError.validation('Ngày kết thúc phải sau ngày bắt đầu.')
    }

    // Chặn hai khung giờ trùng nhau trong cùng một lớp
    const seen = new Set<string>()
    for (const s of input.schedules ?? []) {
      if (s.weekday < 0 || s.weekday > 6) throw AppError.validation('Thứ trong tuần không hợp lệ.')
      const key = `${s.weekday}|${s.startTime}`
      if (seen.has(key))
        throw AppError.validation('Có hai khung giờ trùng nhau trong cùng một ngày.')
      seen.add(key)
    }
  }
}

export const classService = new ClassService()
