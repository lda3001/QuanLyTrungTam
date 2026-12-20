import { teacherRepository } from '../repositories/teacher.repository'
import { settingRepository } from '../repositories/setting.repository'
import { audit } from './audit'
import { AppError } from '../utils/errors'
import type { PageResult, SelectOption } from '@shared/types/common'
import type { Teacher } from '@shared/types/entities'
import type { TeacherInput, TeacherQuery } from '@shared/types/dto'

export class TeacherService {
  async list(query: TeacherQuery): Promise<PageResult<Teacher>> {
    return teacherRepository.list(query ?? {})
  }

  async get(id: number): Promise<Teacher> {
    return teacherRepository.findByIdOrFail(id, 'Giáo viên')
  }

  async create(input: TeacherInput): Promise<Teacher> {
    this.validate(input)
    const prefix = await settingRepository.getValue('teacherPrefix', 'GV')
    const teacher = await teacherRepository.create(input, prefix)
    await audit(
      'create',
      'teachers',
      teacher.id,
      `Thêm giáo viên ${teacher.code} — ${teacher.fullName}`
    )
    return teacher
  }

  async update(id: number, input: TeacherInput): Promise<Teacher> {
    this.validate(input)
    const teacher = await teacherRepository.update(id, input)
    await audit(
      'update',
      'teachers',
      teacher.id,
      `Cập nhật giáo viên ${teacher.code} — ${teacher.fullName}`
    )
    return teacher
  }

  async remove(id: number): Promise<boolean> {
    const teacher = await teacherRepository.findByIdOrFail(id, 'Giáo viên')
    await teacherRepository.assertDeletable(id)
    const done = await teacherRepository.softDelete(id)
    if (done)
      await audit('delete', 'teachers', id, `Xoá giáo viên ${teacher.code} — ${teacher.fullName}`)
    return done
  }

  async options(): Promise<SelectOption[]> {
    return teacherRepository.options()
  }

  private validate(input: TeacherInput): void {
    if (!input.fullName?.trim()) throw AppError.validation('Họ tên không được để trống.')
    if (input.salary < 0) throw AppError.validation('Mức lương không được âm.')
    if (input.email?.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email.trim())) {
      throw AppError.validation('Email không hợp lệ.')
    }
    if (input.phone?.trim() && !/^[0-9+\-\s()]{8,15}$/.test(input.phone.trim())) {
      throw AppError.validation('Số điện thoại không hợp lệ.')
    }
  }
}

export const teacherService = new TeacherService()
