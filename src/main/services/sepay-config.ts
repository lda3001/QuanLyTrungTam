export function sepayAccount() {
  const bank = process.env.SEPAY_BANK?.trim() ?? ''
  const accountNumber = process.env.SEPAY_ACCOUNT_NUMBER?.trim() ?? ''
  const gateway = normalizeSepayGateway(process.env.SEPAY_GATEWAY?.trim() || bank)
  if (!/^[\w-]{2,48}$/.test(bank) || !/^\d{3,34}$/.test(accountNumber) || !gateway) return undefined
  const accountName = process.env.SEPAY_ACCOUNT_NAME?.trim().slice(0, 120) || ''
  return { bank, gateway, accountNumber, accountName }
}

export function normalizeSepayGateway(gateway: string) {
  return gateway
    .toLowerCase()
    .replace(/[\s_-]+/g, '')
    .slice(0, 64)
}
