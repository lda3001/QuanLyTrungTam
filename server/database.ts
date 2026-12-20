import { createConnection, type RowDataPacket } from 'mysql2/promise'
import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/mysql2'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import {
  closeDatabase,
  execute,
  getDb,
  initDatabase,
  inTransaction
} from '../src/main/database/connection'
import { sepayTuitionEvents } from '../src/main/database/schema'
import { sepaySamples } from '@shared/sepay-samples'
import { mysqlConfig } from '../src/main/database/mysql-config'
import { seedDatabase } from '../src/main/database/seed'
import { importLegacyRooms } from '../src/main/services/rooms'
import { importSqlite } from './import-sqlite'

async function main(): Promise<void> {
  const [command, argument, extra] = process.argv.slice(2)
  if (command === 'seed-sepay' && !argument) {
    try {
      await initDatabase()
      // Webhook thật chỉ nhận ID dạng số. Không dùng paymentId giả làm khóa ngoại.
      const rows = sepaySamples.map((sample) => ({
        id: `sample:${sample.id}`,
        reference: sample.reference,
        transactionReference: sample.transactionReference,
        transactionDate: sample.transactionDate,
        amount: sample.amount,
        content: sample.content,
        outcome: sample.outcome,
        receivedAt: Date.parse(sample.transactionDate.replace(' ', 'T') + '+07:00')
      }))
      await inTransaction(async () => {
        // Đổi mã của bộ mẫu cũ tại chỗ để tránh nhân đôi sau khi nâng cấp.
        for (const row of rows) {
          await execute(
            `UPDATE sepay_tuition_events
             SET id = ?, transaction_reference = ?, reference = ?, content = ?
             WHERE id REGEXP '^MAU-100[1-8]$' AND transaction_reference = CONCAT('DEMO-', RIGHT(id, 4))
               AND transaction_date = ? AND outcome = ? AND payment_id IS NULL`,
            row.id,
            row.transactionReference,
            row.reference,
            row.content,
            row.transactionDate,
            row.outcome
          )
        }
        await getDb()
          .insert(sepayTuitionEvents)
          .values(rows)
          .onDuplicateKeyUpdate({ set: { id: sql`${sepayTuitionEvents.id}` } })
      })
      console.info('[db] Đã chuẩn bị dữ liệu đối soát SePay mẫu.')
    } finally {
      await closeDatabase()
    }
    return
  }

  if (command === 'migrate' && !argument) {
    const connection = await createConnection(mysqlConfig())
    try {
      const [rows] = await connection.execute<RowDataPacket[]>(
        "SELECT GET_LOCK(CONCAT('qltt-schema:', LEFT(SHA2(DATABASE(), 256), 48)), 15) AS acquired"
      )
      if (rows[0]?.acquired !== 1) throw new Error('Database đang được chuẩn bị ở tiến trình khác.')
      await migrate(drizzle(connection, { mode: 'default' }), { migrationsFolder: 'drizzle/mysql' })
      try {
        await initDatabase()
        await importLegacyRooms()
      } finally {
        await closeDatabase()
      }
      console.info('[db] Migration MySQL đã sẵn sàng.')
    } finally {
      await connection.end()
    }
    return
  }

  if (command === 'seed' && (!argument || argument === '--demo') && !extra) {
    try {
      await initDatabase()
      await seedDatabase(argument === '--demo')
      await importLegacyRooms()
      console.info('[db] Đã khởi tạo dữ liệu.')
    } finally {
      await closeDatabase()
    }
    return
  }

  if (command === 'import-sqlite' && argument && !extra) {
    await importSqlite(argument)
    try {
      await initDatabase()
      await importLegacyRooms()
    } finally {
      await closeDatabase()
    }
    return
  }

  throw new Error(
    'Dùng lệnh migrate, seed [--demo], seed-sepay hoặc import-sqlite <đường dẫn center.db>.'
  )
}

void main().catch((error: unknown) => {
  console.error('[db]', error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
