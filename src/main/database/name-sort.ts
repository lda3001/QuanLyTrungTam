/** Khóa sắp xếp theo tên gọi, gom các biến thể có dấu và không dấu. */
export function nameSort(column: string): string {
  return `REPLACE(LOWER(SUBSTRING_INDEX(TRIM(REGEXP_REPLACE(COALESCE(${column}, ''), '[[:space:]]+', ' ')), ' ', -1)), 'đ', 'd') COLLATE utf8mb4_0900_ai_ci`
}
