import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { test } from 'node:test'
import { drizzle } from 'drizzle-orm/mysql2'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import express from 'express'
import { createConnection } from 'mysql2/promise'
import {
  closeDatabase,
  execute,
  initDatabase,
  queryOne,
  queryRows
} from '../src/main/database/connection'
import { seedDatabase } from '../src/main/database/seed'
import { listSepayTuitionEvents, resolveSepay } from '../src/main/services/sepay-tuition.service'
import { paymentRepository } from '../src/main/repositories/payment.repository'
import { sessionStore } from '../src/main/services/session.store'
import { PERMISSIONS } from '@shared/constants/permissions'
import { sampleReferences, sepaySamples } from '@shared/sepay-samples'
import { sepayWebhook } from './sepay-webhook'

test('Đối soát SePay qua webhook và MySQL', async (t) => {
  const url = new URL(process.env.SEPAY_TEST_MYSQL_URL || 'mysql://localhost')
  assert.ok(
    process.env.SEPAY_TEST_MYSQL_URL &&
      url.protocol === 'mysql:' &&
      ['localhost', '127.0.0.1'].includes(url.hostname) &&
      !url.search &&
      !url.hash &&
      !url.pathname.replace('/', ''),
    'Đặt SEPAY_TEST_MYSQL_URL trỏ tới MySQL cục bộ, không kèm tên database.'
  )
  const db = 'qltt_sepay_test_' + randomBytes(8).toString('hex')
  const connection = await createConnection(url.href)
  const app = express()
  app.use('/api/webhooks/sepay', sepayWebhook)
  const server = app.listen(0, '127.0.0.1')
  let created = false
  t.after(async () => {
    server.close()
    try {
      await closeDatabase()
      if (created) await connection.query(`DROP DATABASE ${db}`)
    } finally {
      await connection.end()
    }
  })
  await once(server, 'listening')
  await connection.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin`)
  created = true
  await connection.query(`USE ${db}`)
  await migrate(drizzle(connection, { mode: 'default' }), { migrationsFolder: 'drizzle/mysql' })
  url.pathname = '/' + db
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    BOOTSTRAP_ADMIN_PASSWORD: randomBytes(16).toString('hex'),
    SEPAY_BANK: 'DemoBank',
    SEPAY_GATEWAY: 'DemoBank',
    SEPAY_ACCOUNT_NUMBER: '00000123',
    SEPAY_WEBHOOK_API_KEY: 'test-key'
  })
  await initDatabase()
  await seedDatabase(true)
  const unpaid = await queryRows(
    'SELECT id, student_id FROM enrollments WHERE NOT EXISTS (SELECT 1 FROM payments WHERE enrollment_id = enrollments.id) ORDER BY id LIMIT 3'
  )
  const requests = [
    [sampleReferences.paid, 1_200_000, 1_200_000],
    [sampleReferences.pending, 1_200_000, 1_200_000],
    [sampleReferences.changed, 1_500_000, 1_000_000]
  ] as const
  for (const [i, [reference, amount, balance]] of requests.entries()) {
    const enrollment = unpaid[i]
    await execute(
      'UPDATE enrollments SET payable_override = ? WHERE id = ?',
      balance,
      enrollment.id
    )
    await execute(
      `INSERT INTO tuition_payment_requests
        (reference, student_id, enrollment_id, amount, gateway, account_number, created_at)
        VALUES (?, ?, ?, ?, 'demobank', '00000123', ?)`,
      reference,
      enrollment.student_id,
      enrollment.id,
      amount,
      Date.parse('2026-09-05T09:00:00+07:00')
    )
  }

  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const endpoint = `http://127.0.0.1:${address.port}/api/webhooks/sepay`
  async function send(data: object, status = 200, key = 'test-key') {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Apikey ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gateway: 'Demo Bank',
        accountNumber: '00000123',
        transferType: 'in',
        id: 9999,
        transactionDate: '2026-09-05 09:00:00',
        transferAmount: 100_000,
        ...data
      })
    })
    assert.equal(res.status, status)
    assert.deepEqual(await res.json(), { success: status === 200 })
  }

  await t.test(
    'Từ chối khóa sai và dữ liệu không hợp lệ, bỏ qua tiền ra và tài khoản khác',
    async () => {
      await send({}, 401, 'wrong')
      await send({ transferAmount: 0 }, 400)
      await send({ transactionDate: '2026-02-30 12:00:00' }, 400)
      await send({ transferType: 'out' })
      await send({ accountNumber: '12345678' })
      assert.equal((await queryRows('SELECT id FROM sepay_tuition_events')).length, 0)
    }
  )

  for (const row of [...sepaySamples].reverse()) {
    await t.test(row.outcome, async () => {
      const payload = {
        id: Number(row.id),
        transferAmount: row.amount,
        content: row.content,
        referenceCode: row.transactionReference,
        transactionDate: row.transactionDate
      }
      await send(payload)
      if (row.outcome === 'matched') await send(payload)
      const saved = await queryOne('SELECT * FROM sepay_tuition_events WHERE id = ?', row.id)
      assert.equal(saved?.outcome, row.outcome)
      assert.equal(saved?.reference, row.reference)
      assert.equal(saved?.transaction_reference, row.transactionReference)
      assert.equal(saved?.amount, row.amount)
      assert.equal(Boolean(saved?.payment_id), row.outcome === 'matched')
    })
  }
  await t.test(
    'Chỉ ghi một phiếu chuyển khoản khi gửi lại webhook và thanh toán lại mã cũ',
    async () => {
      const receipts = await queryRows('SELECT * FROM payments WHERE created_by IS NULL')
      assert.equal(receipts.length, 1)
      assert.equal(receipts[0].amount, 1_200_000)
      assert.equal(receipts[0].method, 'transfer')
      assert.equal(receipts[0].enrollment_id, unpaid[0].id)
      assert.equal(
        (
          await queryOne(
            'SELECT payment_id FROM tuition_payment_requests WHERE reference = ?',
            requests[0][0]
          )
        )?.payment_id,
        receipts[0].id
      )
    }
  )
  await t.test('Kiểm tra quyền xem phiếu thu và hai bộ lọc', async () => {
    assert.throws(() => listSepayTuitionEvents(false), { code: 'FORBIDDEN' })
    await sessionStore.run(
      {
        id: 1,
        username: 'test',
        fullName: 'Test',
        email: null,
        avatar: null,
        roleId: 1,
        roleCode: 'staff',
        roleName: 'Staff',
        teacherId: null,
        permissions: [PERMISSIONS.PAYMENT_VIEW]
      },
      async () => {
        await assert.rejects(resolveSepay({ id: '38034', action: 'close', note: 'Test' }), {
          code: 'FORBIDDEN'
        })
        const all = await listSepayTuitionEvents(false)
        const review = await listSepayTuitionEvents(true)
        assert.equal(all.length, 8)
        assert.ok(all.find((row) => row.outcome === 'matched')?.paymentCode)
        assert.equal(review.length, 7)
        assert.deepEqual(
          review,
          all.filter((row) => row.outcome !== 'matched')
        )
      }
    )
  })

  await sessionStore.run(
    {
      id: 1,
      username: 'admin',
      fullName: 'Admin',
      roleCode: 'staff',
      roleId: 1,
      roleName: 'Staff',
      permissions: [PERMISSIONS.PAYMENT_VIEW, PERMISSIONS.PAYMENT_CREATE],
      email: null,
      avatar: null,
      teacherId: null
    },
    async () => {
      const note = 'Đã kiểm tra sao kê'
      const input = {
        id: '50890',
        action: 'create',
        note,
        studentId: unpaid[1].student_id,
        enrollmentId: unpaid[1].id
      } as const
      await t.test(
        'Từ chối giao dịch đã khớp, thiếu ghi chú, sai học viên hoặc vượt công nợ',
        async () => {
          await assert.rejects(resolveSepay({ ...input, id: '63448' }), { code: 'CONFLICT' })
          await assert.rejects(resolveSepay({ ...input, note: '  ' }), { code: 'VALIDATION' })
          await assert.rejects(resolveSepay({ ...input, studentId: unpaid[0].student_id }), {
            code: 'VALIDATION'
          })
          await assert.rejects(resolveSepay({ ...input, id: '47707' }), { code: 'CONFLICT' })
          assert.equal((await listSepayTuitionEvents(true)).length, 7)
        }
      )
      await t.test(
        'Hai người xác nhận đồng thời chỉ tạo một phiếu thu và giảm đúng công nợ',
        async () => {
          const results = await Promise.allSettled([resolveSepay(input), resolveSepay(input)])
          assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
          const receipts = await queryRows(
            'SELECT * FROM payments WHERE enrollment_id = ?',
            input.enrollmentId
          )
          assert.equal(receipts.length, 1)
          assert.equal(receipts[0].status, 'partial')
          assert.equal(receipts[0].amount, 900000)
          assert.equal(receipts[0].paid_date, '2026-09-05')
          assert.equal(receipts[0].created_by, 1)
          const event = (await listSepayTuitionEvents(false)).find((e) => e.id === input.id)
          assert.equal(event?.paymentId, receipts[0].id)
          assert.equal(event?.outcome, 'amount_mismatch')
          assert.equal(event?.resolution, 'create')
          assert.equal(event?.resolutionNote, note)
          assert.ok(event?.resolvedAt && event.resolvedByName)
          assert.equal(
            (
              await queryOne(
                'SELECT payment_id FROM tuition_payment_requests WHERE reference = ?',
                sampleReferences.pending
              )
            )?.payment_id,
            receipts[0].id
          )
          const debts = await paymentRepository.debts({ pageSize: 100 })
          assert.equal(
            debts.items.find((d) => d.enrollmentId === input.enrollmentId)?.remaining,
            300000
          )
        }
      )
      await t.test(
        'Liên kết phiếu có sẵn, không thu lần hai và không dùng lại cùng một phiếu',
        async () => {
          const payment = await paymentRepository.create(
            {
              studentId: unpaid[2].student_id,
              enrollmentId: unpaid[2].id,
              amount: 750000,
              status: 'partial',
              method: 'transfer',
              paidDate: '2026-09-05'
            },
            1,
            'PT'
          )
          const link = { id: '38034', action: 'link', paymentId: payment.id, note } as const
          await assert.rejects(resolveSepay({ ...link, id: '44726' }), { code: 'VALIDATION' })
          const candidates = () =>
            paymentRepository.list({ sepayAmount: 750000, keyword: payment.code })
          assert.equal((await candidates()).total, 1)
          assert.equal((await resolveSepay(link)).paymentCode, payment.code)
          assert.equal((await candidates()).total, 0)
          await send({ id: 9998, transferAmount: 750000 })
          await assert.rejects(resolveSepay({ ...link, id: '9998' }), { code: 'CONFLICT' })
          assert.equal(
            (await queryRows('SELECT id FROM payments WHERE enrollment_id = ?', unpaid[2].id))
              .length,
            1
          )
        }
      )
      await execute(
        `INSERT INTO sepay_tuition_events (id, transaction_date, amount, outcome, received_at)
         VALUES ('sample:12345','2026-09-05 09:13:00',100000,'reference_missing',?),
                ('sample:12346','2026-09-05 09:14:00',100000,'reference_missing',?),
                ('sample:12347','2026-09-05 09:15:00',100000,'reference_missing',?)`,
        Date.now(),
        Date.now(),
        Date.now()
      )
      await t.test('Giao dịch mẫu lập phiếu và giảm công nợ đúng một lần', async () => {
        const create = { ...input, id: 'sample:12345' }
        const result = await resolveSepay(create)
        assert.ok(result.paymentCode)
        const receipt = await queryOne('SELECT * FROM payments WHERE code = ?', result.paymentCode)
        assert.equal(receipt?.amount, 100000)
        assert.equal(receipt?.enrollment_id, input.enrollmentId)
        assert.equal(receipt?.method, 'transfer')
        assert.equal(receipt?.status, 'partial')
        await assert.rejects(resolveSepay(create), { code: 'CONFLICT' })
        const debts = await paymentRepository.debts({ pageSize: 100 })
        assert.equal(
          debts.items.find((d) => d.enrollmentId === input.enrollmentId)?.remaining,
          200000
        )
      })
      await t.test('Giao dịch mẫu liên kết phiếu có sẵn mà không tăng doanh thu', async () => {
        const receipt = await paymentRepository.create(
          {
            studentId: unpaid[2].student_id,
            enrollmentId: unpaid[2].id,
            amount: 100000,
            status: 'partial',
            method: 'transfer',
            paidDate: '2026-09-05'
          },
          1,
          'PT'
        )
        const before = await queryOne('SELECT COUNT(*) n, SUM(amount) total FROM payments')
        const link = { id: 'sample:12346', action: 'link', paymentId: receipt.id, note } as const
        assert.equal((await resolveSepay(link)).paymentCode, receipt.code)
        assert.equal(
          (await listSepayTuitionEvents(false)).find((e) => e.id === link.id)?.paymentId,
          receipt.id
        )
        await assert.rejects(resolveSepay({ ...link, id: 'sample:12347' }), { code: 'CONFLICT' })
        assert.deepEqual(
          await queryOne('SELECT COUNT(*) n, SUM(amount) total FROM payments'),
          before
        )
      })
      await t.test(
        'Đóng giao dịch mẫu và giao dịch webhook không lập phiếu, giữ lịch sử',
        async () => {
          const before = await queryOne('SELECT COUNT(*) n, SUM(amount) total FROM payments')
          for (const id of ['sample:12347', '74433']) {
            const close = { id, action: 'close', note } as const
            await resolveSepay(close)
            await assert.rejects(resolveSepay(close), { code: 'CONFLICT' })
            assert.ok(!(await listSepayTuitionEvents(true)).some((e) => e.id === id))
            assert.equal(
              (await listSepayTuitionEvents(false)).find((e) => e.id === id)?.resolution,
              'close'
            )
          }
          assert.deepEqual(
            await queryOne('SELECT COUNT(*) n, SUM(amount) total FROM payments'),
            before
          )
          assert.equal(
            (await queryRows("SELECT id FROM logs WHERE action = 'sepay-resolve'")).length,
            6
          )
        }
      )
    }
  )
})
