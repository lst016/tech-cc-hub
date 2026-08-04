// Copied from Wanta's electron/auth/browser-login.ts.
// 流程：
//   1. 系统浏览器打开 https://console.<endpoint>/launcher?protocol=<scheme>
//   2. 网页登录完成后跳回 <scheme>://signin?authID=<id>
//   3. POST api.<endpoint>/v1/auth/auth_id 用 authID 换 Set-Cookie 中的 oomol-token
//   4. 用该 token 取 /v1/users/profile。

import { consoleBaseUrl } from "./domain.js"

const signinAction = "signin"

interface UserProfileResponse {
  avatar?: unknown
  avatar_url?: unknown
  avatarUrl?: unknown
  displayname?: unknown
  email?: unknown
  image?: unknown
  nickname?: unknown
  photo?: unknown
  picture?: unknown
  uid?: unknown
  url?: unknown
  username?: unknown
}

export interface BrowserLoginProfile {
  id: string
  name: string
  avatarUrl?: string
  email?: string
  username?: string
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined
}

function normalizeAvatarUrl(value: unknown): string | undefined {
  const raw = asString(value)
  if (!raw) {
    return undefined
  }
  try {
    const url = new URL(raw)
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : undefined
  } catch {
    return undefined
  }
}

export function browserLoginUrl(protocolScheme: string): string {
  const url = new URL(`${consoleBaseUrl}/launcher`)
  url.searchParams.set("protocol", protocolScheme)
  return url.toString()
}

export function parseSigninCallback(url: string, protocolScheme: string): string | undefined {
  let callbackUrl: URL
  try {
    callbackUrl = new URL(url)
  } catch {
    return undefined
  }

  if (
    callbackUrl.protocol !== `${protocolScheme}:` ||
    callbackUrl.host !== signinAction ||
    (callbackUrl.pathname !== "" && callbackUrl.pathname !== "/")
  ) {
    return undefined
  }

  return asString(callbackUrl.searchParams.get("authID"))
}

export function extractOomolTokenFromCookies(cookies: readonly string[]): string | undefined {
  for (const cookie of cookies) {
    for (const part of cookie.split(";")) {
      const trimmed = part.trim()
      if (trimmed.startsWith("oomol-token=")) {
        return trimmed.slice("oomol-token=".length)
      }
    }
  }
  return undefined
}

export function normalizeLoginProfile(response: UserProfileResponse): BrowserLoginProfile | undefined {
  const uid = asString(response.uid)
  const email = asString(response.email)
  const username = asString(response.username)
  const name = asString(response.nickname) ?? username ?? asString(response.displayname) ?? email ?? uid
  const avatarUrl =
    normalizeAvatarUrl(response.avatar_url) ??
    normalizeAvatarUrl(response.avatarUrl) ??
    normalizeAvatarUrl(response.avatar) ??
    normalizeAvatarUrl(response.picture) ??
    normalizeAvatarUrl(response.photo) ??
    normalizeAvatarUrl(response.image) ??
    normalizeAvatarUrl(response.url)

  if (!uid || !name) {
    return undefined
  }

  return {
    id: uid,
    name,
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(email ? { email } : {}),
    ...(username ? { username } : {}),
  }
}
