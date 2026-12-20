import { BaseRepository } from './base.repository'
import { AppError } from '../utils/errors'
import { generateCode } from '../utils/code-generator'
import { likeParam, normalizePage, safeSort, toPageResult } from '../utils/pagination'
import type { PageResult, SelectOption } from '@shared/types/common'
import type { Course } from '@shared/types/entities'
import type { CourseInput, CourseQuery } from '@shared/types/dto'

const SORTABLE: Record<string, string> = {
  code: 'code',
  name: 'name',
  tuitionFee: 'tuition_fee',
  totalSessions: 'total_sessions',
  createdAt: 'created_at'
}

export class CourseRepository extends BaseRepository<Course> {
  protected readonly tableName = 'courses'
  protected readonly selectColumns = `
    id, code, name, description, tuition_fee AS tuitionFee,
    duration_hours AS durationHours, total_sessions AS totalSessions, status,
    created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt`

  async list(query: CourseQuery): Promise<PageResult<Course>> {
    const p = normalizePage(query)
    const where: string[] = ['deleted_at IS NULL']
    const params: (string | number)[] = []

    const kw = likeParam(query.keyword)
    if (kw) {
      where.push(
        `(code COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR name COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR description COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!')`
      )
      params.push(kw, kw, kw)
    }
    if (query.status) {
      where.push('status = ?')
      params.push(query.status)
    }

    const whereSql = where.join(' AND ')
    const orderBy = safeSort(query.sortBy, query.sortOrder, SORTABLE, 'created_at')

    const total = (
      (await this.queryOne(`SELECT COUNT(*) AS c FROM courses WHERE ${whereSql}`, ...params)) as {
        c: number
      }
    ).c

    const items = await this.queryRows<Course>(
      `SELECT ${this.selectColumns} FROM courses
         WHERE ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      ...params,
      String(p.limit),
      String(p.offset)
    )

    return toPageResult(items, total, p)
  }

  async create(input: CourseInput): Promise<Course> {
    return this.transaction(async () => {
      const code = input.code?.trim() || (await generateCode('courses', 'KH'))
      if (await this.isDuplicate('code', code)) {
        throw AppError.duplicate(`Mã khoá học "${code}" đã tồn tại.`)
      }

      const now = Date.now()
      const res = await this.execute(
        `INSERT INTO courses
            (code, name, description, tuition_fee, duration_hours, total_sessions, status,
             created_at, updated_at, deleted_at)
           VALUES (?,?,?,?,?,?,?,?,?,NULL)`,
        code,
        input.name.trim(),
        input.description?.trim() || null,
        Math.max(0, Math.round(input.tuitionFee || 0)),
        Math.max(0, Math.round(input.durationHours || 0)),
        Math.max(0, Math.round(input.totalSessions || 0)),
        input.status,
        now,
        now
      )

      return this.findByIdOrFail(Number(res.insertId), 'Khoá học')
    })
  }

  async update(id: number, input: CourseInput): Promise<Course> {
    return this.transaction(async () => {
      const current = await this.findByIdOrFail(id, 'Khoá học')
      const code = input.code?.trim() || current.code
      if (code !== current.code && (await this.isDuplicate('code', code, id))) {
        throw AppError.duplicate(`Mã khoá học "${code}" đã tồn tại.`)
      }

      await this.execute(
        `UPDATE courses SET
             code = ?, name = ?, description = ?, tuition_fee = ?, duration_hours = ?,
             total_sessions = ?, status = ?, updated_at = ?
           WHERE id = ? AND deleted_at IS NULL`,
        code,
        input.name.trim(),
        input.description?.trim() || null,
        Math.max(0, Math.round(input.tuitionFee || 0)),
        Math.max(0, Math.round(input.durationHours || 0)),
        Math.max(0, Math.round(input.totalSessions || 0)),
        input.status,
        Date.now(),
        id
      )

      return this.findByIdOrFail(id, 'Khoá học')
    })
  }

  async assertDeletable(id: number): Promise<void> {
    const row = (await this.queryOne(
      `SELECT COUNT(*) AS c FROM classes WHERE course_id = ? AND deleted_at IS NULL`,
      id
    )) as { c: number }

    if (row.c > 0) {
      throw AppError.conflict(
        `Khoá học đang có ${row.c} lớp. Hãy xoá các lớp thuộc khoá này trước.`
      )
    }
  }

  async options(): Promise<SelectOption[]> {
    const rows = await this.queryRows<{
      id: number
      code: string
      name: string
    }>(`SELECT id, code, name FROM courses
         WHERE deleted_at IS NULL AND status = 'active' ORDER BY name`)
    return rows.map((r) => ({ label: `${r.code} — ${r.name}`, value: r.id }))
  }
}

export const courseRepository = new CourseRepository()
