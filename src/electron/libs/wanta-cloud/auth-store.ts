// Copied from Wanta's electron/auth/store.ts. The file name is scoped so it
// cannot collide with tech-cc-hub's other account stores.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import path from "node:path"
import { ooEndpoint } from "./domain.js"

export interface AuthAccount {
  id: string
  name: string
  avatarUrl?: string
  email?: string
  username?: string
}

export interface AuthRuntimeAccount extends AuthAccount {
  sessionToken: string
}

export interface PersistedAuth {
  currentId?: string
  accounts?: AuthAccount[]
}

function asAccounts(value: PersistedAuth): AuthAccount[] {
  return Array.isArray(value.accounts) ? value.accounts : []
}

function persistableAccount(account: AuthRuntimeAccount): AuthAccount {
  return {
    id: account.id,
    name: account.name,
    ...(account.avatarUrl ? { avatarUrl: account.avatarUrl } : {}),
    ...(account.email ? { email: account.email } : {}),
    ...(account.username ? { username: account.username } : {}),
  }
}

export function upsertAccount(auth: PersistedAuth, account: AuthRuntimeAccount): PersistedAuth {
  const next = persistableAccount(account)
  const accounts = asAccounts(auth)
  const index = accounts.findIndex((existing) => existing.id === next.id)
  return {
    currentId: next.id,
    accounts: index === -1 ? [...accounts, next] : accounts.map((a, i) => (i === index ? next : a)),
  }
}

export function removeAccount(auth: PersistedAuth, account: { id: string }): PersistedAuth {
  const accounts = asAccounts(auth).filter((existing) => existing.id !== account.id)
  const currentStillExists = accounts.some((a) => a.id === auth.currentId)
  return {
    currentId: currentStillExists ? auth.currentId : undefined,
    accounts,
  }
}

export function selectAccount(auth: PersistedAuth): AuthAccount | null {
  const accounts = asAccounts(auth)
  return accounts.find((a) => a.id === auth.currentId) ?? accounts[0] ?? null
}

function migrateLegacyAccounts(auth: PersistedAuth): PersistedAuth {
  const accounts = asAccounts(auth) as Array<AuthAccount & { endpoint?: string; apiKey?: string }>
  if (!accounts.some((a) => a.endpoint !== undefined || a.apiKey !== undefined)) {
    return auth
  }
  const normalized: AuthAccount[] = accounts
    .filter((a) => a.endpoint === undefined || a.endpoint === ooEndpoint)
    .map((a) => ({
      id: a.id,
      name: a.name,
      ...(a.avatarUrl ? { avatarUrl: a.avatarUrl } : {}),
      ...(a.email ? { email: a.email } : {}),
      ...(a.username ? { username: a.username } : {}),
    }))
  const currentId = normalized.some((a) => a.id === auth.currentId) ? auth.currentId : undefined
  return { currentId, accounts: normalized }
}

export class AuthStore {
  private readonly file: string

  public constructor(dir: string) {
    this.file = path.join(dir, "wanta-cloud-auth.json")
  }

  public read(): PersistedAuth {
    try {
      return migrateLegacyAccounts(JSON.parse(readFileSync(this.file, "utf-8")) as PersistedAuth)
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code !== "ENOENT") {
        console.warn("[openconnector] failed to read auth store:", error)
      }
      return {}
    }
  }

  public write(auth: PersistedAuth): void {
    mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp-${process.pid}`
    try {
      writeFileSync(tmp, JSON.stringify(auth, null, 2), { encoding: "utf-8", mode: 0o600 })
      renameSync(tmp, this.file)
    } catch (error) {
      rmSync(tmp, { force: true })
      throw error
    }
  }
}
