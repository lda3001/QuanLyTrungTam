import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { drizzle } from 'drizzle-orm/mysql2'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import { createConnection } from 'mysql2/promise'
import {
  closeDatabase,
  execute,
  initDatabase,
  queryOne,
  queryRows
} from '../src/main/database/connection'
import { seedDatabase } from '../src/main/database/seed'
import { paymentRepository } from '../src/main/repositories/payment.repository'
import { attendanceRepository } from '../src/main/repositories/attendance.repository'
import { paymentService } from '../src/main/services/payment.service'
import { sessionStore } from '../src/main/services/session.store'

import { classRepository } from '../src/main/repositories/class.repository'
import { sessionRepository } from '../src/main/repositories/session.repository'
import { analyticsRepository } from '../src/main/repositories/analytics.repository'
import { prepareTuitionNotice } from '../src/main/services/sepay-tuition.service'
import { classSettlement } from '../src/main/services/class-settlement.service'
import type { SettlementCommand } from '@shared/types/settlement'

test('Quyết toán học phí trên MySQL', async (t) => {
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
  const db = 'qltt_settlement_test_' + randomBytes(8).toString('hex')
  const connection = await createConnection(url.href)
  let created = false
  t.after(async () => {
    try {
      await closeDatabase()
      if (created) await connection.query(`DROP DATABASE ${db}`)
    } finally {
      await connection.end()
    }
  })
  await connection.query(`CREATE DATABASE ${db} CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_bin`)
  created = true
  await connection.query(`USE ${db}`)
  await migrate(drizzle(connection, { mode: 'default' }), { migrationsFolder: 'drizzle/mysql' })
  url.pathname = '/' + db
  Object.assign(process.env, {
    DATABASE_URL: url.href,
    BOOTSTRAP_ADMIN_PASSWORD: randomBytes(16).toString('hex')
  })
  await initDatabase()
  await seedDatabase(true)
  await execute('UPDATE courses SET total_sessions=20 WHERE id=1')
  const makeClass = async (code: string) =>
    (
      await classRepository.create({
        code,
        name: code,
        courseId: 1,
        maxStudents: 30,
        tuitionFee: 2000000,
        status: 'ongoing',
        schedules: []
      })
    ).id
  const classId = await makeClass('CSET')
  const target = await makeClass('CTGT')
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
  for (const id of [classId, target])
    await classRepository.enroll({ classId: id, studentIds: ids, enrollDate: '2025-01-01' })
  await execute(
    "UPDATE enrollments SET enroll_date='2025-01-06' WHERE class_id=? AND student_id=7",
    classId
  )
  const student = async (n: number, c = classId) =>
    (await classRepository.studentsOfClass(c)).find((r) => r.studentId === n)!
  assert.equal((await student(1)).payableAmount, 2000000)
  await execute('UPDATE courses SET total_sessions=25 WHERE id=1')
  const session = (d: number) => ({
    classId,
    sessionDate: '2025-01-' + String(d).padStart(2, '0'),
    startTime: '08:00',
    endTime: '09:00',
    status: d <= 8 ? ('done' as const) : ('scheduled' as const)
  })
  const days = [0]
  for (let i = 1; i <= 20; i++) days.push((await sessionRepository.create(session(i))).id)
  const absent = { sessionId: days[1], items: [{ studentId: 1, status: 'absent' as const }] }
  await attendanceRepository.mark(absent, 1)
  const late = async () => (await student(7)).payableAmount
  await t.test('Ghi danh buổi 6, hủy trước và sau ngày vào lớp, học bù', async () => {
    assert.equal(await late(), 1500000)
    await sessionRepository.update(days[4], { ...session(4), status: 'cancelled' })
    assert.equal(await late(), 1500000)
    assert.equal((await student(1)).payableAmount, 1900000)
    const makeup = await sessionRepository.create(session(21))
    assert.equal(await late(), 1600000)
    await sessionRepository.update(makeup.id, {
      ...session(3),
      startTime: '10:00',
      endTime: '11:00'
    })
    assert.equal(await late(), 1500000)
    await sessionRepository.softDelete(makeup.id)
    await sessionRepository.update(days[10], { ...session(10), status: 'cancelled' })
    assert.equal(await late(), 1400000)
  })
  for (const day of [4, 10]) await sessionRepository.update(days[day], session(day))
  for (const [n, kind, fee] of [
    [8, 'monthly', 350000],
    [9, 'per_session', 110000],
    [10, 'fixed', 1500000]
  ] as const)
    await execute(
      'UPDATE enrollments SET fee_type=?,custom_fee=?,discount=20000,surcharge=5000 WHERE class_id=? AND student_id=?',
      kind,
      fee,
      classId,
      n
    )
  await execute(
    'UPDATE enrollments SET payable_override=1200000 WHERE class_id=? AND student_id=11',
    classId
  )
  const pay = async (n: number, amount: number, c = classId) =>
    paymentRepository.create(
      {
        studentId: n,
        enrollmentId: (await student(n, c)).id,
        amount,
        method: 'cash',
        paidDate: '2025-01-01',
        status: 'paid'
      },
      1,
      'PT'
    )
  const revenue = async () =>
    (await analyticsRepository.revenueReport({ from: '2000-01-01', to: '2099-12-31' }, 'month'))
      .totalRevenue
  const admin = {
    id: 1,
    roleCode: 'admin',
    fullName: 'Admin',
    username: 'admin',
    roleId: 1,
    roleName: 'Admin',
    avatar: null,
    email: null,
    teacherId: null,
    permissions: []
  }
  await sessionStore.run({ ...admin, roleCode: 'staff' }, async () => {
    await assert.rejects(classSettlement(classId), { code: 'FORBIDDEN' })
  })
  await sessionStore.run(admin, async () => {
    await t.test(
      'Hủy phiếu có phân quyền, không mất lịch sử, hoàn nguyên công nợ và doanh thu đúng một lần',
      async () => {
        const before = await revenue()
        const p = await pay(5, 750000)
        const cancel = (reason: string, version = p.updatedAt) =>
          paymentService.cancel(p.id, reason, version)
        assert.equal(await revenue(), before + 750000)
        await sessionStore.run({ ...admin, roleCode: 'staff' }, async () => {
          await assert.rejects(cancel('nhập nhầm'), { code: 'FORBIDDEN' })
        })
        await assert.rejects(cancel('  '), /lý do/)
        await assert.rejects(cancel('a'.repeat(501)), /lý do/)
        await assert.rejects(cancel('phiếu sai', p.updatedAt - 1), /thay đổi/)
        await assert.rejects(
          paymentService.update(p.id, { ...p, status: 'cancelled' }),
          /Trạng thái/
        )
        await assert.rejects(paymentService.create({ ...p, status: 'cancelled' }), /Trạng thái/)
        await execute(
          "INSERT INTO sepay_tuition_events(id,transaction_date,amount,outcome,payment_id,received_at) VALUES('test-lock','2025-01-05 11:00:00',750000,'matched',?,?)",
          p.id,
          Date.now()
        )
        await assert.rejects(cancel('phiếu đã khớp'), /SePay/)
        await execute("DELETE FROM sepay_tuition_events WHERE id='test-lock'")
        const res = await Promise.allSettled([cancel(' Nhập trùng '), cancel('Nhập trùng')])
        assert.equal(res.filter((r) => r.status === 'fulfilled').length, 1)
        const voided = await paymentService.get(p.id)
        assert.equal(voided.status, 'cancelled')
        assert.equal(voided.statusBeforeCancel, 'paid')
        assert.equal(voided.code, p.code)
        assert.equal(voided.amount, p.amount)
        assert.equal(voided.cancelReason, 'Nhập trùng')
        assert.ok(voided.cancelledAt && voided.cancelledByName)
        assert.equal((await student(5)).remainingAmount, 2000000)
        assert.equal(await revenue(), before)
        assert.equal((await paymentService.list({ status: 'cancelled', classId })).total, 1)
        assert.equal(
          (
            await queryRows(
              "SELECT id FROM logs WHERE entity='payments' AND entity_id=? AND action='cancel'",
              p.id
            )
          ).length,
          1
        )
        await assert.rejects(paymentService.receipt(p.id), /đã hủy/)
        await assert.rejects(paymentService.update(p.id, p), /đã hủy/)
        await assert.rejects(paymentService.create(p), /đã tồn tại/)
      }
    )
    await t.test('Hủy hết các buổi, chưa học và chưa thu tiền', async () => {
      const empty = await makeClass('CEMPTY')
      await classRepository.enroll({ classId: empty, studentIds: [1], enrollDate: '2025-01-01' })
      // Học viên vừa học ở CSET từ 08:00 đến 09:00 cùng ngày.
      const slot = { ...session(1), classId: empty, startTime: '09:00', endTime: '10:00' }
      const first = await sessionRepository.create({ ...slot, status: 'scheduled' })
      await sessionRepository.update(first.id, { ...slot, status: 'cancelled' })
      assert.equal((await student(1, empty)).payableAmount, 0)
      const all = await classSettlement(empty)
      assert.equal(all.rows[0].action, 'balanced')
      await classSettlement(empty, {
        kind: 'cancel',
        rows: all.rows,
        reason: 'Chưa học',
        refundMethod: 'cash'
      })
      const debts = await paymentRepository.debts({ classId: empty })
      assert.equal(debts.items[0].status, 'paid')
    })
    const old = await classSettlement(classId)
    const cmd = (rows: typeof old.rows): SettlementCommand => ({
      kind: 'cancel',
      reason: 'Kiểm thử',
      refundMethod: 'cash',
      rows
    })
    const enrollment = [0],
      dest = [0]
    for (const n of ids) {
      enrollment.push((await student(n)).id)
      dest.push((await student(n, target)).id)
    }
    for (const [i, amount] of [2000000, 1000000, 800000, 500000, 0, 1200000].entries())
      if (amount) await pay(i + 1, amount)
    await assert.rejects(classSettlement(classId, cmd(old.rows)), /thay đổi/)
    const { rows } = await classSettlement(classId)
    const row = (n: number) => rows.find((r) => r.id === enrollment[n])!
    assert.deepEqual(
      ids.map((n) => row(n).calculated),
      [800000, 800000, 800000, 800000, 800000, 800000, 300000, 335000, 865000, 585000, 480000]
    )
    row(1).action = 'refund'
    row(2).action = 'transfer'
    row(2).targetId = dest[3]
    row(4).action = 'waive'
    row(5).payable = 750000
    const before = await revenue()
    await assert.rejects(classSettlement(classId, cmd(rows)), /không hợp lệ/)
    assert.equal(await revenue(), before)
    assert.equal(
      await queryOne('SELECT * FROM class_cancellations WHERE class_id=?', classId),
      undefined
    )
    row(2).targetId = dest[2]
    await execute('UPDATE enrollments SET payable_override=100000 WHERE id=?', dest[2])
    await assert.rejects(classSettlement(classId, cmd(rows)), /vượt công nợ/)
    assert.equal((await student(2, target)).paidAmount, 0)
    await execute('UPDATE enrollments SET payable_override=NULL WHERE id=?', dest[2])
    const history = await classSettlement(classId, cmd(rows))
    assert.ok(history.cancelledAt)
    assert.ok(history.rows.find((r) => r.id === enrollment[1])?.refundCode)
    assert.equal(await revenue(), before - 1200000)
    assert.equal((await student(1)).paidAmount, 800000)
    assert.equal((await student(2, target)).paidAmount, 200000)
    assert.equal((await student(4)).remainingAmount, 0)
    assert.equal((await student(5)).remainingAmount, 750000)
    assert.equal((await student(6)).paidAmount, 800000)
    assert.equal(
      (
        await queryRows(
          "SELECT id FROM class_sessions WHERE class_id=? AND status='cancelled'",
          classId
        )
      ).length,
      12
    )
    await assert.rejects(classSettlement(classId, cmd(rows)))
    const refund = (await paymentRepository.list({ classId, status: 'refunded' })).items[0]
    assert.equal(refund.amount, 1200000)
    assert.equal((await paymentService.receipt(refund.id)).payment.refund, true)
    await assert.rejects(
      paymentService.cancel(refund.id, 'Kiểm thử', refund.updatedAt),
      /quyết toán/
    )
    await assert.rejects(
      paymentRepository.adjustTuition(
        enrollment[5],
        { feeType: 'default', discount: 0, surcharge: 0 },
        1
      )
    )
    await assert.rejects(attendanceRepository.mark(absent, 1))
    await assert.rejects(sessionRepository.create(session(21)))
    await assert.rejects(
      classRepository.enroll({ classId, studentIds: [12], enrollDate: '2025-01-30' })
    )
    await assert.rejects(pay(2, 1800001, target))
    assert.equal(history.rows.find((r) => r.id === enrollment[4])?.payable, 800000)
    await assert.rejects(prepareTuitionNotice({ studentId: 5, enrollmentId: enrollment[5] }), {
      code: 'NOT_FOUND'
    })
    await assert.rejects(classRepository.unenroll(enrollment[5]))
    const debts = await paymentRepository.debts({ classId, onlyDebt: true })
    assert.equal(debts.items.find((r) => r.enrollmentId === enrollment[5])?.remaining, 750000)
    assert.ok(debts.items.every((r) => r.settled))
    await pay(5, 750000)
    assert.equal((await student(5)).remainingAmount, 0)
    const apply = { kind: 'apply' as const, id: enrollment[6], targetId: dest[6] }
    await classSettlement(classId, apply)
    await assert.rejects(classSettlement(classId, apply))
    assert.equal((await student(6, target)).paidAmount, 400000)
    assert.equal(await revenue(), before - 1200000 + 750000)
    const noSessions = await classSettlement(target)
    assert.ok(noSessions.rows.every((r) => r.calculated === 0))
    const results = await Promise.allSettled([
      classSettlement(target, cmd(noSessions.rows)),
      classSettlement(target, cmd(noSessions.rows))
    ])
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
    assert.equal((await student(6, target)).remainingAmount, 0)
  })
})
