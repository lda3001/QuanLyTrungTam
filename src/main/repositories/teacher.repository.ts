import { nameSort } from '../database/name-sort'
import { BaseRepository } from './base.repository'
import { AppError } from '../utils/errors'
import { generateCode } from '../utils/code-generator'
import { likeParam, normalizePage, safeSort, toPageResult } from '../utils/pagination'
import type { PageResult, SelectOption } from '@shared/types/common'
import type { Teacher } from '@shared/types/entities'
import type { TeacherInput, TeacherQuery } from '@shared/types/dto'

const SORTABLE: Record<string, string> = {
  code: 'code',
  fullName: nameSort('full_name'),
  salary: 'salary',
  hireDate: 'hire_date',
  createdAt: 'created_at'
}

export class TeacherRepository extends BaseRepository<Teacher> {
  protected readonly tableName = 'teachers'
  protected readonly selectColumns = `
    id, code, full_name AS fullName, gender, birth_date AS birthDate, email, phone,
    address, specialization, degree, salary, hire_date AS hireDate, status, note,
    created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt`

  async list(query: TeacherQuery): Promise<PageResult<Teacher>> {
    const p = normalizePage(query)
    const where: string[] = ['deleted_at IS NULL']
    const params: (string | number)[] = []

    const kw = likeParam(query.keyword)
    if (kw) {
      where.push(`(code COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR full_name COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!'
                   OR phone COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!' OR email COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!'
                   OR specialization COLLATE utf8mb4_0900_as_ci LIKE ? ESCAPE '!')`)
      params.push(kw, kw, kw, kw, kw)
    }
    if (query.status) {
      where.push('status = ?')
      params.push(query.status)
    }
    if (query.specialization) {
      where.push('specialization = ?')
      params.push(query.specialization)
    }

    const whereSql = where.join(' AND ')
    const orderBy = query.sortBy
      ? safeSort(query.sortBy, query.sortOrder, SORTABLE, 'created_at')
      : `${nameSort('full_name')} ASC, full_name ASC`

    const total = (
      (await this.queryOne(`SELECT COUNT(*) AS c FROM teachers WHERE ${whereSql}`, ...params)) as {
        c: number
      }
    ).c

    const items = await this.queryRows<Teacher>(
      `SELECT ${this.selectColumns} FROM teachers
         WHERE ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      ...params,
      String(p.limit),
      String(p.offset)
    )

    return toPageResult(items, total, p)
  }

  async create(input: TeacherInput, prefix: string): Promise<Teacher> {
    return this.transaction(async () => {
      const code = input.code?.trim() || (await generateCode('teachers', prefix))
      if (await this.isDuplicate('code', code)) {
        throw AppError.duplicate(`Mã giáo viên "${code}" đã tồn tại.`)
      }

      const now = Date.now()
      const res = await this.execute(
        `INSERT INTO teachers
            (code, full_name, gender, birth_date, email, phone, address,
             specialization, degree, salary, hire_date, status, note,
             created_at, updated_at, deleted_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL)`,
        code,
        input.fullName.trim(),
        input.gender,
        input.birthDate ?? null,
        input.email?.trim() || null,
        input.phone?.trim() || null,
        input.address?.trim() || null,
        input.specialization?.trim() || null,
        input.degree?.trim() || null,
        Math.max(0, Math.round(input.salary || 0)),
        input.hireDate ?? null,
        input.status,
        input.note?.trim() || null,
        now,
        now
      )

      return this.findByIdOrFail(Number(res.insertId), 'Giáo viên')
    })
  }

  async update(id: number, input: TeacherInput): Promise<Teacher> {
    return this.transaction(async () => {
      const current = await this.findByIdOrFail(id, 'Giáo viên')
      const code = input.code?.trim() || current.code
      if (code !== current.code && (await this.isDuplicate('code', code, id))) {
        throw AppError.duplicate(`Mã giáo viên "${code}" đã tồn tại.`)
      }

      await this.execute(
        `UPDATE teachers SET
             code = ?, full_name = ?, gender = ?, birth_date = ?, email = ?, phone = ?,
             address = ?, specialization = ?, degree = ?, salary = ?, hire_date = ?,
             status = ?, note = ?, updated_at = ?
           WHERE id = ? AND deleted_at IS NULL`,
        code,
        input.fullName.trim(),
        input.gender,
        input.birthDate ?? null,
        input.email?.trim() || null,
        input.phone?.trim() || null,
        input.address?.trim() || null,
        input.specialization?.trim() || null,
        input.degree?.trim() || null,
        Math.max(0, Math.round(input.salary || 0)),
        input.hireDate ?? null,
        input.status,
        input.note?.trim() || null,
        Date.now(),
        id
      )

      return this.findByIdOrFail(id, 'Giáo viên')
    })
  }

  /** Không cho xoá giáo viên còn được phân công lớp đang hoạt động */
  async assertDeletable(id: number): Promise<void> {
    const row = (await this.queryOne(
      `SELECT COUNT(*) AS c FROM classes
         WHERE teacher_id = ? AND deleted_at IS NULL AND status IN ('planned','ongoing')`,
      id
    )) as { c: number }

    if (row.c > 0) {
      throw AppError.conflict(
        'Giáo viên đang phụ trách lớp học. Hãy chuyển lớp cho giáo viên khác trước.'
      )
    }
  }

  async options(): Promise<SelectOption[]> {
    const rows = await this.queryRows<{
      id: number
      code: string
      fullName: string
    }>(`SELECT id, code, full_name AS fullName FROM teachers
         WHERE deleted_at IS NULL AND status = 'active' ORDER BY full_name`)
    return rows.map((r) => ({ label: `${r.code} — ${r.fullName}`, value: r.id }))
  }
}

export const teacherRepository = new TeacherRepository()
