import { BaseRepository } from './base.repository'
import type { AppSetting, CenterSettings } from '@shared/types/entities'

const DEFAULTS: CenterSettings = {
  centerName: 'Trung Tâm Đào Tạo',
  centerAddress: '',
  centerPhone: '',
  centerEmail: '',
  centerTaxCode: '',
  receiptPrefix: 'PT',
  studentPrefix: 'HV',
  teacherPrefix: 'GV',
  currency: 'VND'
}

export class SettingRepository extends BaseRepository<AppSetting> {
  protected readonly tableName = 'settings'
  protected readonly selectColumns = `
    id, \`key\`, value, group_key AS \`group\`, description,
    created_at AS createdAt, updated_at AS updatedAt, deleted_at AS deletedAt`

  async getAll(): Promise<AppSetting[]> {
    return await this.queryRows<AppSetting>(
      `SELECT ${this.selectColumns} FROM settings WHERE deleted_at IS NULL ORDER BY group_key, \`key\``
    )
  }

  /** Trả về object đã có sẵn giá trị mặc định — nơi gọi không cần kiểm tra null */
  async getCenterSettings(): Promise<CenterSettings> {
    const rows = await this.queryRows<{
      key: string
      value: string
    }>(`SELECT \`key\`, value FROM settings WHERE deleted_at IS NULL`)

    const map = new Map(rows.map((r) => [r.key, r.value]))
    const result = { ...DEFAULTS }
    for (const key of Object.keys(DEFAULTS) as (keyof CenterSettings)[]) {
      const v = map.get(key)
      if (v !== undefined && v !== '') result[key] = v
    }
    return result
  }

  async getValue(key: string, fallback = ''): Promise<string> {
    const row = await this.queryOne<{ value: string }>(
      `SELECT value FROM settings WHERE \`key\` = ? AND deleted_at IS NULL`,
      key
    )
    return row?.value ?? fallback
  }

  async updateMany(values: Record<string, string>): Promise<void> {
    await this.transaction(async () => {
      const now = Date.now()
      const upsert = `INSERT INTO settings (\`key\`, value, group_key, description, created_at, updated_at, deleted_at)
         VALUES (?,?,'general',NULL,?,?,NULL)
         ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = VALUES(updated_at)`
      for (const [key, value] of Object.entries(values)) {
        await this.execute(upsert, key, String(value ?? ''), now, now)
      }
    })
  }
}

export const settingRepository = new SettingRepository()
