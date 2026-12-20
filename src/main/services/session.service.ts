import { sessionRepository } from '../repositories/session.repository'
import { audit } from './audit'
import type { ClassSession, ClassSessionDetail } from '@shared/types/entities'
import type {
  GenerateSessionsInput,
  MoveSessionInput,
  SessionInput,
  SessionQuery
} from '@shared/types/dto'

export class ClassSessionService {
  async list(query: SessionQuery): Promise<ClassSessionDetail[]> {
    return sessionRepository.list(query ?? {})
  }

  async get(id: number): Promise<ClassSessionDetail> {
    return sessionRepository.detail(id)
  }

  async create(input: SessionInput): Promise<ClassSession> {
    const s = await sessionRepository.create(input)
    await audit(
      'create',
      'class_sessions',
      s.id,
      `Thêm buổi học ngày ${s.sessionDate} (${s.startTime}–${s.endTime})`
    )
    return s
  }

  async update(id: number, input: SessionInput): Promise<ClassSession> {
    const s = await sessionRepository.update(id, input)
    await audit('update', 'class_sessions', s.id, `Cập nhật buổi học ngày ${s.sessionDate}`)
    return s
  }

  async remove(id: number): Promise<boolean> {
    const s = await sessionRepository.findByIdOrFail(id, 'Buổi học')
    await sessionRepository.assertDeletable(id)
    const done = await sessionRepository.softDelete(id)
    if (done) await audit('delete', 'class_sessions', id, `Xoá buổi học ngày ${s.sessionDate}`)
    return done
  }

  /** Kéo–thả trên lịch */
  async move(input: MoveSessionInput): Promise<ClassSession> {
    const s = await sessionRepository.move(input)
    await audit(
      'move',
      'class_sessions',
      s.id,
      `Dời buổi học sang ${s.sessionDate} ${s.startTime}–${s.endTime}`
    )
    return s
  }

  preview(input: GenerateSessionsInput) {
    return sessionRepository.preview(input)
  }

  async generate(input: GenerateSessionsInput): Promise<number> {
    const count = await sessionRepository.generate(input)
    await audit(
      'generate',
      'class_sessions',
      input.classId,
      `Sinh ${count} buổi học cho lớp #${input.classId}`,
      { choices: input.choices, weekdaysOnly: input.weekdaysOnly }
    )
    return count
  }
}

export const classSessionService = new ClassSessionService()
