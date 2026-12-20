import { execute, queryOne } from '../database/connection'
import { AppError } from './errors'

type CodeTable = 'students' | 'teachers' | 'courses' | 'classes' | 'payments'

/** Cấp mã trong cùng transaction với bản ghi sử dụng mã đó. */
export async function generateCode(
  table: CodeTable,
  prefix: string,
  padLength = 4
): Promise<string> {
  // Upsert lấy khóa ghi trên đúng cặp (loại, tiền tố) cho đến khi commit.
  await execute(
    `INSERT INTO code_sequences (scope, prefix, current_value) VALUES (?,?,0)
     ON DUPLICATE KEY UPDATE current_value = current_value`,
    table,
    prefix
  )
  const sequence = await queryOne<{ currentValue: number }>(
    `SELECT current_value AS currentValue FROM code_sequences WHERE scope = ? AND prefix = ?`,
    table,
    prefix
  )
  const pattern = `${prefix.replace(/[!%_]/g, (character) => `!${character}`)}%`
  const existing = await queryOne<{ lastValue: number | string | null }>(
    `SELECT MAX(CAST(NULLIF(REGEXP_REPLACE(SUBSTRING(code, CHAR_LENGTH(?) + 1), '[^0-9]', ''), '') AS UNSIGNED)) AS lastValue
     FROM ${table} WHERE code LIKE ? ESCAPE '!'`,
    prefix,
    pattern
  )
  const next = Math.max(sequence?.currentValue ?? 0, Number(existing?.lastValue ?? 0)) + 1
  if (!Number.isSafeInteger(next)) throw AppError.validation('Số thứ tự của mã vượt giới hạn.')
  await execute(
    `UPDATE code_sequences SET current_value = ? WHERE scope = ? AND prefix = ?`,
    next,
    table,
    prefix
  )
  return `${prefix}${String(next).padStart(padLength, '0')}`
}

export function generateReceiptCode(prefix: string, date: string): Promise<string> {
  const [year, month] = date.split('-')
  return generateCode('payments', `${prefix}${year}${month}`)
}
