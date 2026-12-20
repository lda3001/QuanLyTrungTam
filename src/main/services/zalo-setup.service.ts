import type { ZaloConnectionStatus } from '@shared/types/zalo-chat'
import { readZaloConfig } from './zalo-crm.config'
import { zaloRequest } from './zalo-crm.client'
import { directZaloSession } from './zalo-direct.session'

export const zaloSetupService = {
  ...directZaloSession,
  async status(): Promise<ZaloConnectionStatus> {
    const direct = await directZaloSession.status()
    if (direct.state !== 'unconfigured') return direct
    try {
      const legacy = readZaloConfig()
      if (!legacy) return direct
      const { liveStatus } = await zaloRequest<{ liveStatus: string }>(
        legacy,
        `zalo-accounts/${legacy.accountId}/status`
      )
      return { state: liveStatus === 'connected' ? 'connected' : 'disconnected', provider: 'crm' }
    } catch {
      // Quét QR trực tiếp vẫn khả dụng khi kết nối CRM cũ không phản hồi.
    }
    return direct
  }
}
