import { Avatar } from 'antd'
import { colorFromString, initials } from '@/utils/format'

export function MessageAvatar({
  name,
  avatar,
  size = 40
}: {
  name: string
  avatar?: string | null
  size?: number
}) {
  return (
    <Avatar
      size={size}
      src={avatar || undefined}
      style={{ backgroundColor: colorFromString(name), flexShrink: 0 }}
    >
      {initials(name)}
    </Avatar>
  )
}
