import type { ZaloInboxEntry, ZaloInboxQuery } from '@shared/types/zalo-chat'
import { queryOne, queryRows } from '../database/connection'
import { likeParam, normalizePage, toPageResult } from '../utils/pagination'
import type { DirectZaloAccount } from './zalo-direct.repository'

export type MessagePreview = NonNullable<ZaloInboxEntry['lastMessage']> & { phone: string }

type RecipientRow = Omit<ZaloInboxEntry, 'lastMessage'> & {
  content: string | null
  contentType: string
  outgoing: number
  deleted: number
  sentAt: number | null
}

// Keep the accepted phone formats in sync with normalizeZaloPhone.
const recipients = `
WITH profiles AS (
  SELECT id AS studentId, code AS studentCode, full_name AS studentName,
    'student' AS recipient, full_name AS name, phone, avatar
  FROM students WHERE deleted_at IS NULL AND phone IS NOT NULL
  UNION ALL
  SELECT id, code, full_name, 'guardian', COALESCE(NULLIF(TRIM(guardian_name), ''), 'Người giám hộ'),
    guardian_phone, NULL
  FROM students WHERE deleted_at IS NULL AND guardian_phone IS NOT NULL
),
digits AS (
  SELECT profiles.*, REGEXP_REPLACE(phone, '[^0-9]', '') AS phone_digits
  FROM profiles WHERE REGEXP_LIKE(TRIM(phone), '^[+]?[-0-9().[:space:]]+$')
),
recipients AS (
  SELECT digits.*, CASE
    WHEN REGEXP_LIKE(phone_digits, '^(00)?84[0-9]{9}$') THEN CONCAT('0', RIGHT(phone_digits, 9))
    ELSE phone_digits
  END AS normalized_phone
  FROM digits WHERE CHAR_LENGTH(phone_digits) BETWEEN 8 AND 15
)`

const directJoin = `JOIN zalo_direct_contacts c
  ON c.user_id = ? AND c.account_uid = ? AND c.phone = r.normalized_phone
JOIN zalo_direct_messages m ON m.id = (
  SELECT history.id FROM zalo_direct_messages history
  WHERE history.user_id = c.user_id AND history.account_uid = c.account_uid
    AND history.contact_uid = c.contact_uid
  ORDER BY history.sent_at DESC, history.id DESC LIMIT 1
)`

const crmJoin = `JOIN JSON_TABLE(?, '$[*]' COLUMNS (
  phone VARCHAR(20) PATH '$.phone',
  content TEXT PATH '$.content',
  content_type VARCHAR(32) PATH '$.contentType',
  outgoing INT PATH '$.outgoing',
  deleted INT PATH '$.deleted',
  sent_at BIGINT PATH '$.sentAt'
)) m ON m.phone = r.normalized_phone`

export async function listZaloRecipients(
  query: ZaloInboxQuery,
  source?: { account: DirectZaloAccount } | { previews: MessagePreview[] }
) {
  const page = normalizePage(query)
  if (query.mode === 'recent' && !source) return toPageResult<ZaloInboxEntry>([], 0, page)
  const join = source && ('account' in source ? directJoin : crmJoin)
  const parameters: (string | number)[] = source
    ? 'account' in source
      ? [source.account.userId, source.account.accountUid]
      : [
          JSON.stringify(
            source.previews.map((preview) => ({
              ...preview,
              outgoing: Number(preview.outgoing),
              deleted: Number(preview.deleted)
            }))
          )
        ]
    : []
  const keyword = typeof query.keyword === 'string' ? query.keyword.trim() : ''
  const search = likeParam(keyword)
  const numberSearch = /^[+\d\s().-]+$/.test(keyword) ? likeParam(keyword.replace(/\D/g, '')) : null
  const filters: string[] = []
  if (search) {
    const conditions = ['name', 'studentName', 'studentCode', 'phone'].map(
      (column) => `r.${column} COLLATE utf8mb4_0900_ai_ci LIKE ? ESCAPE '!'`
    )
    parameters.push(search, search, search, search)
    if (numberSearch) {
      conditions.push("r.normalized_phone LIKE ? ESCAPE '!'", "r.phone_digits LIKE ? ESCAPE '!'")
      parameters.push(numberSearch, numberSearch)
    }
    filters.push(`(${conditions.join(' OR ')})`)
  }

  const from = `FROM recipients r ${join ?? ''} ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}`
  const selection = `r.studentId, r.studentCode, r.studentName, r.recipient, r.name, r.phone, r.avatar,
    ${
      source
        ? 'LEFT(m.content, 240) AS content, m.content_type AS contentType, m.outgoing, m.deleted, m.sent_at AS sentAt'
        : "NULL AS content, 'text' AS contentType, 0 AS outgoing, 0 AS deleted, NULL AS sentAt"
    }`
  const order = `${source ? 'm.sent_at DESC, ' : ''}r.studentName COLLATE utf8mb4_0900_ai_ci, r.studentId, r.recipient DESC`
  const [rows, count] = await Promise.all([
    queryRows<RecipientRow>(
      `${recipients} SELECT ${selection} ${from} ORDER BY ${order} LIMIT ? OFFSET ?`,
      ...parameters,
      page.limit,
      page.offset
    ),
    queryOne<{ total: number }>(`${recipients} SELECT COUNT(*) AS total ${from}`, ...parameters)
  ])
  const items = rows.map(({ content, contentType, outgoing, deleted, sentAt, ...row }) => ({
    ...row,
    lastMessage:
      sentAt === null
        ? null
        : {
            content,
            contentType,
            outgoing: !!outgoing,
            deleted: !!deleted,
            sentAt: Number(sentAt)
          }
  }))
  return toPageResult(items, Number(count?.total ?? 0), page)
}
