import { courseRepository } from '../repositories/course.repository'
import { audit } from './audit'
import { AppError } from '../utils/errors'
import type { PageResult, SelectOption } from '@shared/types/common'
import type { Course } from '@shared/types/entities'
import type { CourseInput, CourseQuery } from '@shared/types/dto'

export class CourseService {
  async list(query: CourseQuery): Promise<PageResult<Course>> {
    return courseRepository.list(query ?? {})
  }

  async get(id: number): Promise<Course> {
    return courseRepository.findByIdOrFail(id, 'Khoá học')
  }

  async create(input: CourseInput): Promise<Course> {
    this.validate(input)
    const course = await courseRepository.create(input)
    await audit('create', 'courses', course.id, `Thêm khoá học ${course.code} — ${course.name}`)
    return course
  }

  async update(id: number, input: CourseInput): Promise<Course> {
    this.validate(input)
    const course = await courseRepository.update(id, input)
    await audit('update', 'courses', course.id, `Cập nhật khoá học ${course.code} — ${course.name}`)
    return course
  }

  async remove(id: number): Promise<boolean> {
    const course = await courseRepository.findByIdOrFail(id, 'Khoá học')
    await courseRepository.assertDeletable(id)
    const done = await courseRepository.softDelete(id)
    if (done) await audit('delete', 'courses', id, `Xoá khoá học ${course.code} — ${course.name}`)
    return done
  }

  async options(): Promise<SelectOption[]> {
    return courseRepository.options()
  }

  private validate(input: CourseInput): void {
    if (!input.name?.trim()) throw AppError.validation('Tên khoá học không được để trống.')
    if (input.tuitionFee < 0) throw AppError.validation('Học phí không được âm.')
    if (input.totalSessions < 0) throw AppError.validation('Số buổi không được âm.')
    if (input.durationHours < 0) throw AppError.validation('Thời lượng không được âm.')
  }
}

export const courseService = new CourseService()
