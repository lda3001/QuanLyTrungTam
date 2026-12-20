import { execute, inTransaction, queryOne, queryRows } from '../database/connection'
import { AppError } from '../utils/errors'

export abstract class BaseRepository<TEntity extends { id: number }> {
  protected abstract readonly tableName: string
  protected abstract readonly selectColumns: string

  protected readonly queryRows = queryRows
  protected readonly queryOne = queryOne
  protected readonly execute = execute
  protected readonly transaction = inTransaction

  findById(id: number): Promise<TEntity | undefined> {
    return queryOne<TEntity>(
      `SELECT ${this.selectColumns} FROM ${this.tableName} WHERE id = ? AND deleted_at IS NULL`,
      id
    )
  }

  async findByIdOrFail(id: number, label = 'Bản ghi'): Promise<TEntity> {
    const row = await this.findById(id)
    if (!row) throw AppError.notFound(label)
    return row
  }

  protected findByIdForUpdate(id: number): Promise<TEntity | undefined> {
    return queryOne<TEntity>(
      `SELECT ${this.selectColumns} FROM ${this.tableName} WHERE id = ? AND deleted_at IS NULL FOR UPDATE`,
      id
    )
  }

  async exists(id: number): Promise<boolean> {
    return Boolean(
      await queryOne(`SELECT 1 FROM ${this.tableName} WHERE id = ? AND deleted_at IS NULL`, id)
    )
  }

  async count(where = '1=1', params: (string | number)[] = []): Promise<number> {
    const row = await queryOne<{ c: number }>(
      `SELECT COUNT(*) AS c FROM ${this.tableName} WHERE deleted_at IS NULL AND ${where}`,
      ...params
    )
    return row?.c ?? 0
  }

  // Các lệnh xóa hiện tại dùng DELETE. deleted_at vẫn được giữ cho dữ liệu cũ.
  async softDelete(id: number): Promise<boolean> {
    const result = await execute(
      `DELETE FROM ${this.tableName} WHERE id = ? AND deleted_at IS NULL`,
      id
    )
    return result.affectedRows > 0
  }

  async softDeleteMany(ids: number[]): Promise<number> {
    if (ids.length === 0) return 0
    const placeholders = ids.map(() => '?').join(',')
    const result = await execute(
      `DELETE FROM ${this.tableName} WHERE id IN (${placeholders}) AND deleted_at IS NULL`,
      ...ids
    )
    return result.affectedRows
  }

  protected async isDuplicate(column: string, value: string, excludeId?: number): Promise<boolean> {
    const sql = excludeId
      ? `SELECT 1 FROM ${this.tableName} WHERE ${column} = ? AND id <> ? LIMIT 1`
      : `SELECT 1 FROM ${this.tableName} WHERE ${column} = ? LIMIT 1`
    const params = excludeId ? [value, excludeId] : [value]
    return Boolean(await queryOne(sql, ...params))
  }
}
