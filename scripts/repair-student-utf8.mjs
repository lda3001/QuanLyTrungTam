// Run from the deployed app directory. No writes without --apply.
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadEnvFile } from 'node:process'
import mysql from 'mysql2/promise'

const columns = ['full_name', 'guardian_name', 'address']
// MySQL latin1 maps these bytes as Windows-1252, including undefined C1 bytes.
const c1 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ'
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const marker = /[ÃÄÆ][^\x00-\x7f]|á[º»]/
const vietnamese = /[ÀÁÂÃÈÉÊÌÍÒÓÔÕÙÚÝàáâãèéêìíòóôõùúýĂăĐđĨĩŨũƠơƯưẠ-ỹ]/

export function recover(value) {
  if (!value || !marker.test(value)) return null
  const bytes = []
  for (const char of value) {
    const i = c1.indexOf(char)
    const byte = i < 0 ? char.codePointAt(0) : 128 + i
    if (byte > 255) return null
    bytes.push(byte)
  }
  try {
    const fixed = decoder.decode(Uint8Array.from(bytes))
    if (!vietnamese.test(fixed) || marker.test(fixed) || /[\u0080-\u009f\ufffd]/.test(fixed)) return null
    return fixed
  } catch {
    // Mixed or incomplete byte sequences require manual review.
    return null
  }
}

export async function repair(db, apply = false, preview = false) {
  const [rows] = await db.query(
    'SELECT id, full_name, guardian_name, address FROM students WHERE deleted_at IS NULL ORDER BY id'
  )
  const changes = []
  let skipped = 0
  for (const row of rows) {
    for (const column of columns) {
      const before = row[column]
      const after = recover(before)
      if (after) changes.push({ id: row.id, column, before, after })
      else if (before && (marker.test(before) || before.includes('\ufffd'))) skipped++
    }
  }
  console.log('Học viên đã kiểm tra:', rows.length, '| Ô có thể sửa:', changes.length, '| Ô nghi lỗi bỏ qua:', skipped)
  if (preview) console.table(changes.slice(0, 8))
  if (!apply || !changes.length) {
    console.log('Chưa thay đổi dữ liệu.')
    return
  }

  const [tables] = await db.query(
    "SELECT ENGINE FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'students'"
  )
  if (tables[0]?.ENGINE !== 'InnoDB') throw new Error('Cần bảng students dùng InnoDB.')
  await mkdir('data', { recursive: true })
  const backup = resolve('data', 'students-before-utf8-' + Date.now() + '.json')
  await writeFile(backup, JSON.stringify(changes), { flag: 'wx', mode: 0o600, flush: true })
  console.log('Bản sao các ô trước và sau khi sửa:', backup)
  await db.beginTransaction()
  try {
    for (const { id, column, before, after } of changes) {
      // Only allowlisted columns. Abort the batch if a concurrent edit changed the value.
      const [result] = await db.execute(
        'UPDATE students SET ' + column + ' = ? WHERE id = ? AND deleted_at IS NULL AND CAST(' +
          column + ' AS BINARY) = CAST(? AS BINARY)',
        [after, id, before]
      )
      if (result.affectedRows !== 1 || result.warningStatus) {
        throw new Error('Dữ liệu đã thay đổi hoặc MySQL cảnh báo. Hủy cả đợt sửa.')
      }
    }
    await db.commit()
    console.log('Đã sửa', changes.length, 'ô.')
  } catch (error) {
    await db.rollback()
    throw error
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length && !['--apply', '--preview'].includes(args[0]))) {
    throw new Error('Dùng node repair-student-utf8.mjs [--preview hoặc --apply]')
  }
  if (existsSync('.env')) loadEnvFile('.env')
  const uri = process.env.DATABASE_URL
  if (!uri) throw new Error('Thiếu DATABASE_URL. Hãy chạy từ thư mục chứa .env.')
  const db = await mysql.createConnection({
    uri, charset: 'utf8mb4', supportBigNumbers: true, bigNumberStrings: true
  })
  try {
    await repair(db, args[0] === '--apply', args[0] === '--preview')
  } finally {
    await db.end()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.code || error.message)
    process.exitCode = 1
  })
}
