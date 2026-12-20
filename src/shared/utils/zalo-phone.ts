export function normalizeZaloPhone(value: string | null | undefined): string | null {
  const raw = value?.trim()
  if (!raw || !/^\+?[\d\s().-]+$/.test(raw)) return null
  const digits = raw.replace(/\D/g, '')
  if (/^(?:00)?84\d{9}$/.test(digits)) return '0' + digits.slice(-9)
  return /^\d{8,15}$/.test(digits) ? digits : null
}
