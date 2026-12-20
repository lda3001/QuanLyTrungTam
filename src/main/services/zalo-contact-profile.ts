import { Gender, type API, type FindUserResponse } from 'zca-js'
import type { ZaloContactProfile } from '@shared/types/zalo-chat'
import { zaloImageData } from './zalo-cdn-image'
import { directZaloUid } from './zalo-direct.session'

type ProfileFields = Omit<ZaloContactProfile, 'uid'>

const phoneProfiles = new WeakMap<API, Map<string, ProfileFields>>()

function cleanText(value: unknown, max = 255): string | undefined {
  return typeof value === 'string' ? value.trim().slice(0, max) || undefined : undefined
}

function gender(value: unknown): ProfileFields['gender'] {
  if (value === Gender.Male) return 'male'
  if (value === Gender.Female) return 'female'
  return undefined
}

function birthday(value: unknown): string | undefined {
  const date = cleanText(value, 16)
  if (!date) return undefined
  const local = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?$/.exec(date)
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  const day = Number(local?.[1] ?? iso?.[3])
  const month = Number(local?.[2] ?? iso?.[2])
  const year = local?.[3] ?? iso?.[1]
  if (
    !day ||
    !month ||
    month > 12 ||
    (year && Number(year) < 1900) ||
    day > new Date(Date.UTC(Number(year ?? 2000), month, 0)).getUTCDate()
  ) {
    return undefined
  }
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}${year ? '/' + year : ''}`
}

export function rememberZaloPhoneProfile(api: API, uid: string, profile: FindUserResponse): void {
  const byUid = phoneProfiles.get(api) ?? new Map<string, ProfileFields>()
  if (byUid.size >= 32) byUid.delete(byUid.keys().next().value!)
  byUid.set(uid, {
    zaloName: cleanText(profile.zalo_name),
    displayName: cleanText(profile.display_name),
    avatar: cleanText(profile.avatar, 4096),
    cover: cleanText(profile.cover, 4096),
    description: cleanText(profile.status, 512),
    gender: gender(profile.gender),
    birthday: birthday(profile.sdob)
  })
  phoneProfiles.set(api, byUid)
}

export async function zaloPhoneProfile(
  api: API | undefined,
  uid: string,
  contactName: string
): Promise<ZaloContactProfile> {
  const basic = api ? phoneProfiles.get(api)?.get(uid) : undefined
  const result = await (api ? api.getUserInfo(uid).catch(() => undefined) : undefined)
  const info = result?.changed_profiles?.[uid] ?? result?.changed_profiles?.[`${uid}_0`]
  const sameUser = info && (!info.userId || directZaloUid(info.userId) === uid) ? info : undefined
  if (!sameUser)
    return withProfileImages({ ...basic, uid, zaloName: basic?.zaloName ?? contactName })

  return withProfileImages(
    {
      uid,
      zaloName: cleanText(sameUser.zaloName) ?? basic?.zaloName ?? contactName,
      displayName: cleanText(sameUser.displayName) ?? basic?.displayName,
      username: cleanText(sameUser.username),
      avatar: cleanText(sameUser.avatar, 4096) ?? basic?.avatar,
      cover: cleanText(sameUser.cover, 4096) ?? basic?.cover,
      description:
        sameUser.status === undefined ? basic?.description : cleanText(sameUser.status, 512),
      gender: gender(sameUser.gender) ?? basic?.gender,
      birthday: sameUser.sdob === undefined ? basic?.birthday : birthday(sameUser.sdob)
    },
    basic
  )
}

async function imageWithFallback(value?: string, fallback?: string): Promise<string | undefined> {
  const image = await zaloImageData(value)
  return image ?? (fallback && fallback !== value ? zaloImageData(fallback) : undefined)
}

export async function withProfileImages(
  profile: ZaloContactProfile,
  fallback?: Pick<ProfileFields, 'avatar' | 'cover'>
): Promise<ZaloContactProfile> {
  const [avatar, cover] = await Promise.all([
    imageWithFallback(profile.avatar, fallback?.avatar),
    imageWithFallback(profile.cover, fallback?.cover)
  ])
  return { ...profile, avatar, cover }
}
