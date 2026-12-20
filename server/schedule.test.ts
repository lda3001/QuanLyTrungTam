import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { drizzle } from 'drizzle-orm/mysql2'
import { migrate } from 'drizzle-orm/mysql2/migrator'
import { createConnection } from 'mysql2/promise'
import { closeDatabase, execute, initDatabase, queryRows } from '../src/main/database/connection'
import { seedDatabase } from '../src/main/database/seed'

import { saveRoom, listRooms, importLegacyRooms, roomBookings } from '../src/main/services/rooms'
import { sessionStore } from '../src/main/services/session.store'

import { classRepository } from '../src/main/repositories/class.repository'
import { sessionRepository } from '../src/main/repositories/session.repository'

test('Sinh lịch và xử lý trùng trên MySQL', async (t) => {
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
  const db = 'qltt_schedule_test_' + randomBytes(8).toString('hex')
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
  await importLegacyRooms()
  const makeRoom = (code: string, capacity: number | null = null) =>
    saveRoom({
      code,
      name: code,
      capacity,
      location: '',
      equipment: '',
      note: '',
      status: 'active'
    })
  for (const code of ['P201', 'P205', 'P206', 'P301', 'P350', 'P500']) await makeRoom(code)

  const slot = (startTime = '08:00', endTime = '10:00', room: string | null = null) => ({
    weekday: 1,
    startTime,
    endTime,
    room
  })
  const make = async (
    code: string,
    room: string | null,
    teacherId: number | null,
    days = 5,
    schedules = [slot()],
    endDate = '2027-04-12'
  ) => {
    await execute('UPDATE courses SET total_sessions=? WHERE id=1', days)
    return (
      await classRepository.create({
        code,
        name: code,
        room,
        teacherId,
        courseId: 1,
        maxStudents: 30,
        startDate: '2027-03-01',
        endDate,
        status: 'ongoing',
        schedules
      })
    ).id
  }
  const add = (classId: number, d: string, status: 'scheduled' | 'cancelled' = 'scheduled') =>
    sessionRepository.create({
      classId,
      sessionDate: '2027-03-' + d,
      startTime: '09:00',
      endTime: '11:00',
      status
    })
  const room = await make('ROOM', 'P201', 2)
  const teacher = await make('TEACH', 'P205', 1)
  const other = await make('OTHER', 'P206', 3)
  const classId = await make('AUTO', 'p201', 1)
  for (const id of [classId, other])
    await classRepository.enroll({
      classId: id,
      studentIds: [1],
      enrollDate: id === other ? '2027-03-02' : '2027-03-01'
    })
  await add(room, '01')
  await add(room, '22')
  await add(teacher, '08')
  await add(other, '01')
  await add(other, '15')
  await add(other, '16')
  await add(other, '29', 'cancelled')
  const preview = sessionRepository.preview.bind(sessionRepository)
  const generate = sessionRepository.generate.bind(sessionRepository)
  const list = async () =>
    queryRows<{ d: string; t: string; r: string }>(
      'SELECT session_date d,start_time t,room r FROM class_sessions WHERE class_id=? AND deleted_at IS NULL ORDER BY session_date,start_time',
      classId
    )
  await sessionStore.run(
    {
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
    },
    async () => {
      await t.test('Đồng bộ phòng cũ, chống trùng mã, bảo toàn thông tin đã sửa', async () => {
        const legacy = (await listRooms()).find((r) => r.code === 'P.101')!
        assert.equal(legacy.capacity, null)
        await saveRoom({ ...legacy, capacity: 30, name: 'Phòng nghe' })
        await assert.rejects(makeRoom('Phòng 101'), /đã tồn tại/)
        await assert.rejects(saveRoom({ ...legacy, capacity: 40 }), /thay đổi/)
        await importLegacyRooms()
        assert.equal((await listRooms()).find((r) => r.id === legacy.id)?.capacity, 30)
        assert.equal((await classRepository.detail(1)).room, 'P.101')
      })
      await t.test(
        'Đề xuất theo sĩ số và phòng trống, chặn bảo trì, dừng dùng và quá tải',
        async () => {
          await makeRoom('P901', 1)
          await makeRoom('P902', 3)
          await makeRoom('P903', 2)
          const id = await make('SEATS', 'P901', null, 1)
          await classRepository.enroll({
            classId: id,
            studentIds: [2, 3],
            enrollDate: '2027-03-01'
          })
          const p = await preview({ classId: id })
          const row = p.rows[0]
          assert.equal(row.students, 2)
          assert.match(row.conflicts.join(), /không đủ chỗ/)
          assert.equal(row.availableRooms[0].code, 'P903')
          assert.ok(!row.availableRooms.find((r) => r.code === 'P201'))
          await assert.rejects(add(id, '01'), /không đủ chỗ/)
          const input = {
            classId: id,
            choices: [{ key: row.key, action: 'room' as const, room: 'P.903' }]
          }
          const before = await preview(input)
          assert.equal(before.rows[0].conflicts.length, 0)
          for (const status of ['maintenance', 'inactive'] as const) {
            const r = (await listRooms()).find((r) => r.code === 'P903')!
            await saveRoom({ ...r, status })
            await assert.rejects(generate({ ...input, version: before.version }), /thay đổi/)
            const changed = (await preview(input)).rows[0]
            assert.match(changed.conflicts.join(), /Bảo trì|Ngừng sử dụng/)
            assert.equal(changed.availableRooms[0].code, 'P902')
            await assert.rejects(make('DENY', 'P903', null), /đang/)
          }
          const bookings = await roomBookings('2027-03-01', '2027-03-01')
          assert.ok(bookings.some((b) => b.room === 'P201' && b.startTime === '09:00'))
          assert.equal(
            (await roomBookings('2027-03-29', '2027-03-29')).filter((b) =>
              b.label.startsWith('OTHER')
            ).length,
            0
          )
          await assert.rejects(make('BAD', 'UNLISTED', null), /danh mục/)
        }
      )
      const plan = await preview({ classId })
      const keys = plan.rows.map((r) => r.key)
      await t.test('Phòng, giáo viên, học viên, ngày vào lớp và buổi hủy', async () => {
        assert.equal(plan.rows.length, 5)
        assert.match(plan.rows[0].conflicts.join(), /Phòng/)
        assert.doesNotMatch(plan.rows[0].conflicts.join(), /Học viên/)
        assert.match(plan.rows[1].conflicts.join(), /Giáo viên/)
        assert.match(plan.rows[2].conflicts.join(), /Học viên HV0001/)
        assert.equal(plan.rows[4].conflicts.length, 0)
        await assert.rejects(generate({ classId }), /Trùng lịch/)
        assert.equal((await list()).length, 0)
        await assert.rejects(add(classId, '15'), /Học viên/)
        await execute("UPDATE enrollments SET status='withdrawn' WHERE class_id=?", other)
        assert.equal((await preview({ classId })).rows[2].conflicts.length, 0)
        await execute("UPDATE enrollments SET status='studying' WHERE class_id=?", other)
      })
      const choices = [
        { key: keys[0], action: 'room' as const, room: 'P301' },
        { key: keys[1], action: 'time' as const, startTime: '11:00', endTime: '12:00' },
        { key: keys[2], action: 'auto' as const },
        { key: keys[3], action: 'skip' as const }
      ]
      await t.test('Không cho đổi sang giờ sai hoặc đổi phòng khi vẫn trùng học viên', async () => {
        await assert.rejects(
          preview({
            classId,
            choices: [{ ...choices[1], action: 'time', startTime: '16:00', endTime: '12:00' }]
          })
        )
        const p = await preview({
          classId,
          choices: [{ key: keys[2], action: 'room', room: 'P500' }]
        })
        assert.match(p.rows[2].conflicts.join(), /Học viên/)
        await assert.rejects(generate({ classId, choices }), /thay đổi/)
      })
      await t.test(
        'Dời ngày trống gần nhất, giới hạn theo lịch tuần và ngày kết thúc',
        async () => {
          const p = await preview({ classId, choices })
          assert.equal(p.rows[2].slot?.sessionDate, '2027-03-17')
          const weekly = await preview({ classId, choices, weekdaysOnly: true })
          assert.equal(weekly.rows[2].slot?.sessionDate, '2027-04-05')
          const short = await make('SHORT', 'P201', null, 1, [slot()], '2027-03-01')
          const impossible = await preview({
            classId: short,
            choices: [{ key: keys[0], action: 'auto' }]
          })
          assert.match(impossible.rows[0].conflicts.join(), /Không còn ngày/)
        }
      )
      await t.test(
        'Kiểm tra lại trước khi ghi, đổi phòng, giờ, dời và bỏ qua, chống lưu hai lần',
        async () => {
          const p = await preview({ classId, choices })
          const stale = await add(other, '17')
          await assert.rejects(generate({ classId, choices, version: p.version }), /thay đổi/)
          assert.equal((await list()).length, 0)
          await sessionRepository.softDelete(stale.id)
          const commit = () => generate({ classId, choices, version: p.version })
          const saved = await Promise.allSettled([commit(), commit()])
          assert.equal(saved.filter((s) => s.status === 'fulfilled' && s.value === 4).length, 1)
          assert.deepEqual(
            (await list()).map((r) => [r.d, r.t, r.r]),
            [
              ['2027-03-01', '08:00', 'P301'],
              ['2027-03-08', '11:00', 'p201'],
              ['2027-03-17', '08:00', 'p201'],
              ['2027-03-29', '08:00', 'p201']
            ]
          )
        }
      )
      await t.test('Sinh lại chỉ đề xuất buổi đã bỏ qua', async () => {
        const p = await preview({ classId })
        assert.deepEqual(
          p.rows.map((r) => r.key),
          [keys[3]]
        )
        const rest = [
          {
            key: keys[3],
            action: 'both' as const,
            room: 'P350',
            startTime: '11:00',
            endTime: '12:00'
          }
        ]
        const final = await preview({ classId, choices: rest })
        assert.equal(await generate({ classId, choices: rest, version: final.version }), 1)
        assert.equal((await preview({ classId })).rows.length, 0)
      })
      await t.test('Chặn trùng trong cùng lớp dù chưa có phòng hoặc giáo viên', async () => {
        const id = await make('ONE', null, null, 2, [slot(), slot('09:00', '11:00')])
        const p = await preview({ classId: id })
        assert.match(p.rows[1].conflicts.join(), /cùng lớp/)
        await assert.rejects(generate({ classId: id }), /cùng lớp/)
      })
    }
  )
})
