// Ported directly from Wanta's electron/auth/node.ts. The @oomol/connection
// service wrapper is replaced by existing tech-cc-hub IPC handlers; browser
// login, authID exchange, account confirmation, races and cookie lifecycle are
// kept the same.
import { app, dialog, shell } from "electron"
import { randomUUID } from "node:crypto"
import {
  browserLoginUrl,
  extractOomolTokenFromCookies,
  normalizeLoginProfile,
  parseSigninCallback,
  type BrowserLoginProfile,
} from "./browser-login.js"
import { apiBaseUrl } from "./domain.js"
import { clearOomolSessionCookies, persistOomolSessionCookie, readOomolSessionCookie } from "./session-cookie.js"
import { AuthStore, removeAccount, selectAccount, upsertAccount, type AuthRuntimeAccount } from "./auth-store.js"

export type WantaCloudAuthState = {
  status: "authenticated" | "unauthenticated"
  account?: {
    id: string
    name: string
    avatarUrl?: string
    email?: string
    username?: string
  }
  updatedAt: string
}

interface PendingLogin {
  id: string
  promise: Promise<WantaCloudAuthState>
  resolve: (state: WantaCloudAuthState) => void
  reject: (error: Error) => void
  timeout: NodeJS.Timeout
}

const loginTimeoutMs = 10 * 60_000

export class WantaCloudAuthManager {
  private readonly store: AuthStore
  private readonly protocolScheme: string
  private pending: PendingLogin | undefined
  private callbackQueue: Promise<void> = Promise.resolve()
  private authEpoch = 0
  private sessionInvalidated = false

  public constructor(input: { store: AuthStore; protocolScheme: string }) {
    this.store = input.store
    this.protocolScheme = input.protocolScheme
  }

  public getProtocolScheme(): string {
    return this.protocolScheme
  }

  public async getAuthState(): Promise<WantaCloudAuthState> {
    return this.currentState()
  }

  public async login(): Promise<WantaCloudAuthState> {
    if (this.pending) {
      return this.pending.promise
    }

    const pending = this.createPending()
    this.authEpoch += 1
    this.pending = pending
    try {
      await shell.openExternal(browserLoginUrl(this.protocolScheme))
    } catch (error) {
      this.rejectPending(error instanceof Error ? error : new Error(String(error)))
      throw error
    }
    return pending.promise
  }

  public async logout(): Promise<WantaCloudAuthState> {
    this.authEpoch += 1
    this.sessionInvalidated = true
    this.rejectPending(new Error("Sign-in was cancelled."))
    const account = selectAccount(this.store.read())
    if (account) {
      this.store.write(removeAccount(this.store.read(), account))
    }
    await clearOomolSessionCookies()
    return this.currentState()
  }

  public async completeBrowserLoginCallback(url: string): Promise<boolean> {
    const authId = parseSigninCallback(url, this.protocolScheme)
    if (!authId) {
      return false
    }

    const request = { authId, epoch: this.authEpoch, pendingId: this.pending?.id }
    const operation = this.callbackQueue.catch(() => undefined).then(() => this.handleBrowserLoginCallback(request))
    this.callbackQueue = operation.then(
      () => undefined,
      () => undefined,
    )
    return operation
  }

  private async handleBrowserLoginCallback(request: {
    authId: string
    epoch: number
    pendingId?: string
  }): Promise<boolean> {
    try {
      const account = await exchangeLogin(request.authId)
      if (request.epoch !== this.authEpoch || (request.pendingId && this.pending?.id !== request.pendingId)) {
        return true
      }
      if (!(await confirmBrowserLogin(account))) {
        if (request.pendingId && this.pending?.id === request.pendingId) {
          this.rejectPending(new Error("Sign-in was cancelled."), request.pendingId)
        }
        return true
      }
      if (request.epoch !== this.authEpoch || (request.pendingId && this.pending?.id !== request.pendingId)) return true
      const state = await this.adoptAccount(account)
      if (request.pendingId && this.pending?.id === request.pendingId) {
        this.resolvePending(state, request.pendingId)
      }
    } catch (error) {
      const wrapped = error instanceof Error ? error : new Error(String(error))
      console.error("[openconnector] browser sign-in failed:", wrapped)
      if (request.pendingId && this.pending?.id === request.pendingId) {
        this.rejectPending(wrapped, request.pendingId)
      }
    }
    return true
  }

  private async currentState(): Promise<WantaCloudAuthState> {
    const account = selectAccount(this.store.read())
    const updatedAt = new Date().toISOString()
    if (!account || this.sessionInvalidated) {
      return { status: "unauthenticated", updatedAt }
    }
    const sessionToken = await readOomolSessionCookie()
    if (!sessionToken) {
      return { status: "unauthenticated", updatedAt }
    }
    return {
      status: "authenticated",
      account: {
        id: account.id,
        name: account.name,
        ...(account.avatarUrl ? { avatarUrl: account.avatarUrl } : {}),
        ...(account.email ? { email: account.email } : {}),
        ...(account.username ? { username: account.username } : {}),
      },
      updatedAt,
    }
  }

  private async adoptAccount(account: AuthRuntimeAccount): Promise<WantaCloudAuthState> {
    const previousAuth = this.store.read()
    const previousToken = await readOomolSessionCookie()
    this.sessionInvalidated = true
    this.store.write(upsertAccount(previousAuth, account))
    try {
      await persistOomolSessionCookie(account.sessionToken)
    } catch (error) {
      try {
        this.store.write(previousAuth)
        if (previousToken) await persistOomolSessionCookie(previousToken)
        else await clearOomolSessionCookies()
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "Failed to persist and roll back the signed-in account")
      }
      this.sessionInvalidated = false
      throw error
    }
    this.sessionInvalidated = false
    return this.currentState()
  }

  private createPending(): PendingLogin {
    const id = randomUUID()
    let resolve!: (state: WantaCloudAuthState) => void
    let reject!: (error: Error) => void
    const promise = new Promise<WantaCloudAuthState>((innerResolve, innerReject) => {
      resolve = innerResolve
      reject = innerReject
    })
    const timeout = setTimeout(() => {
      this.rejectPending(new Error("Sign-in timed out."), id)
    }, loginTimeoutMs)
    timeout.unref()
    return { id, promise, resolve, reject, timeout }
  }

  private resolvePending(state: WantaCloudAuthState, expectedId?: string): void {
    const pending = this.pending
    if (!pending || (expectedId && pending.id !== expectedId)) {
      return
    }
    clearTimeout(pending.timeout)
    this.pending = undefined
    pending.resolve(state)
  }

  private rejectPending(error: Error, expectedId?: string): void {
    const pending = this.pending
    if (!pending || (expectedId && pending.id !== expectedId)) {
      return
    }
    clearTimeout(pending.timeout)
    this.pending = undefined
    pending.reject(error)
  }
}

async function confirmBrowserLogin(account: AuthRuntimeAccount): Promise<boolean> {
  await app.whenReady()
  const { response } = await dialog.showMessageBox({
    type: "question",
    message: `使用账号 "${account.name}" 登录？`,
    detail: "收到来自浏览器的登录请求。如果这不是你发起的登录，请取消。",
    buttons: ["登录", "取消"],
    defaultId: 0,
    cancelId: 1,
  })
  return response === 0
}

async function exchangeLogin(authId: string): Promise<AuthRuntimeAccount> {
  const token = await requestSigninWithAuthId(apiBaseUrl, authId)
  const profile = await requestLoginProfile(apiBaseUrl, token)
  return {
    id: profile.id,
    name: profile.name,
    ...(profile.avatarUrl ? { avatarUrl: profile.avatarUrl } : {}),
    ...(profile.email ? { email: profile.email } : {}),
    ...(profile.username ? { username: profile.username } : {}),
    sessionToken: token,
  }
}

function getSetCookieHeaders(headers: Headers): string[] {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] }
  const setCookies = withGetSetCookie.getSetCookie?.()
  if (setCookies && setCookies.length > 0) {
    return setCookies
  }
  const single = headers.get("set-cookie")
  return single ? [single] : []
}

function authRequestSignal(): AbortSignal {
  return AbortSignal.timeout(15_000)
}

async function requestSigninWithAuthId(api: string, authId: string): Promise<string> {
  const response = await fetch(`${api}/v1/auth/auth_id`, {
    method: "POST",
    signal: authRequestSignal(),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ authID: authId }),
  })
  if (!response.ok) {
    throw new Error(`Failed to complete OpenConnector sign-in: ${response.status}`)
  }
  const token = extractOomolTokenFromCookies(getSetCookieHeaders(response.headers))
  if (!token) {
    throw new Error("OpenConnector sign-in did not return a session token.")
  }
  return token
}

async function requestLoginProfile(api: string, token: string): Promise<BrowserLoginProfile> {
  const response = await fetch(`${api}/v1/users/profile`, {
    method: "GET",
    signal: authRequestSignal(),
    headers: { Accept: "application/json", Authorization: `Bearer ${token}` },
  })
  if (!response.ok) {
    throw new Error(`Failed to get OpenConnector profile: ${response.status}`)
  }
  const profile = normalizeLoginProfile((await response.json()) as Parameters<typeof normalizeLoginProfile>[0])
  if (!profile) {
    throw new Error("OpenConnector profile response is invalid.")
  }
  return profile
}
