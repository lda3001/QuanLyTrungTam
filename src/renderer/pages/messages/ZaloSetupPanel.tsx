import { useCallback, useEffect, useState } from 'react'
import { QrcodeOutlined, ReloadOutlined } from '@ant-design/icons'
import { Alert, Button, Flex, Spin, Typography, theme } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ZaloQrStatus } from '@shared/types/zalo-chat'
import { api, call } from '@/services/ipc-client'

interface Props {
  userId: number
  message?: string
  onConnected: () => void
  onCancel?: () => void
}

export function ZaloSetupPanel({ userId, message, onConnected, onCancel }: Props) {
  const { token } = theme.useToken()
  const client = useQueryClient()
  const [poll, setPoll] = useState(false)
  const [error, setError] = useState('')
  const status = useQuery({
    queryKey: ['zalo-qr', userId],
    queryFn: () => call(api().zalo.qrStatus()),
    enabled: poll,
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) =>
      query.state.error || ['connected', 'error'].includes(query.state.data?.state ?? '')
        ? false
        : 1200
  })

  const begin = useCallback(async () => {
    setError('')
    setPoll(false)
    try {
      const result = await call(api().zalo.startQr())
      client.setQueryData<ZaloQrStatus>(['zalo-qr', userId], result)
      setPoll(true)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Không thể tạo mã QR.')
    }
  }, [client, userId])

  useEffect(() => {
    void begin()
  }, [begin])
  useEffect(() => {
    if (status.data?.state === 'connected') onConnected()
  }, [status.data?.state, onConnected])

  const qr = poll ? status.data : undefined
  const errorMessage =
    error ||
    (poll && status.error?.message) ||
    (qr?.state === 'error' && (qr.message || 'Không đăng nhập được Zalo.'))

  return (
    <section
      aria-label="Đăng nhập Zalo bằng QR"
      style={{
        width: '100%',
        maxWidth: 520,
        padding: '20px clamp(16px, 3vw, 28px)',
        border: `1px solid ${token.colorBorderSecondary}`,
        borderRadius: token.borderRadiusLG,
        background: token.colorBgContainer
      }}
    >
      <Flex vertical gap={16}>
        <Flex align="center" gap={12}>
          <Flex
            align="center"
            justify="center"
            style={{
              flex: '0 0 44px',
              height: 44,
              borderRadius: token.borderRadiusLG,
              background: token.colorPrimaryBg,
              color: token.colorPrimary,
              fontSize: 22
            }}
          >
            <QrcodeOutlined />
          </Flex>
          <div>
            <Typography.Title level={4} style={{ margin: 0 }}>
              Đăng nhập Zalo
            </Typography.Title>
            <Typography.Text type="secondary">
              Mở Zalo trên điện thoại, quét mã QR và xác nhận đăng nhập.
            </Typography.Text>
          </div>
        </Flex>

        {message && !qr && !errorMessage && <Alert type="info" showIcon message={message} />}
        {errorMessage ? (
          <Alert type="error" showIcon message={errorMessage} />
        ) : (
          <Flex
            vertical
            align="center"
            justify="center"
            gap={12}
            style={{
              minHeight: 246,
              padding: 12,
              borderRadius: token.borderRadiusLG,
              background: token.colorFillQuaternary,
              textAlign: 'center'
            }}
          >
            {qr?.state === 'scannable' && qr.image ? (
              <img
                src={`data:image/png;base64,${qr.image}`}
                alt="Mã QR đăng nhập Zalo"
                width={222}
                height={222}
                style={{ maxWidth: '100%', height: 'auto', padding: 8, background: '#fff' }}
              />
            ) : (
              <>
                <Spin />
                <Typography.Text type="secondary" role="status">
                  {qr?.state === 'scanned'
                    ? 'Đã quét mã. Vui lòng xác nhận trên điện thoại.'
                    : qr?.state === 'connected'
                      ? 'Đã đăng nhập. Đang mở chat…'
                      : 'Đang tạo mã QR…'}
                </Typography.Text>
              </>
            )}
          </Flex>
        )}
        {(errorMessage || onCancel) && (
          <Flex wrap="wrap" gap={8}>
            {errorMessage && (
              <Button type="primary" icon={<ReloadOutlined />} onClick={() => void begin()}>
                Tạo mã QR mới
              </Button>
            )}
            {onCancel && <Button onClick={onCancel}>Quay lại</Button>}
          </Flex>
        )}
      </Flex>
    </section>
  )
}
