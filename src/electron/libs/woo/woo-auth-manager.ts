import { safeStorage } from "electron";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "fs";
import { join } from "path";
import { loadGlobalRuntimeConfig } from "../config-store.js";

type WooRuntimeEnv = Record<string, unknown>;

export type WooAuthConfig = {
  baseUrl: string;
  projectId: string;
  metadataProjectId?: string;
  metadataClientSecret?: string;
  metadataProjectSecrets?: Record<string, string>;
};

export type WooAuthenticatedRequestOptions = {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  projectId?: string;
};

// Desktop OAuth clients cannot keep a client secret. These public deployment
// identifiers are packaged so a fresh install can start the hosted login flow;
// controlled runtime config can still replace the pair for another deployment.
export const DEFAULT_WOO_AUTH_CONFIG = Object.freeze({
  baseUrl: "https://iaccount.hwlnk.com",
  projectId: "4ca11f5f21214dd2970ab5ad4b984431",
  // Ligu metadata is synchronized under a separate public Woo project domain.
  metadataProjectId: "942177d5ad0a41cea83f53095818655b",
});

export const WOO_BROWSER_AUTH_COOKIE_NAMES = ["_WOO_ACCESS_TOKEN", "_WOO_REFRESH_TOKEN"] as const;

export function isWooBrowserAuthCookieName(name: string): boolean {
  return WOO_BROWSER_AUTH_COOKIE_NAMES.some((cookieName) => cookieName === name);
}

type WooTokenInfo = {
  universalUserId: string;
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresAt?: string;
  refreshExpiresAt?: string;
};

type WooUser = {
  universalUserId: string;
  realName?: string;
  userHandle?: string;
  userEmail?: string;
  avatarUrl?: string;
  ifEnabled?: boolean;
};

export type WooAuthState = {
  status: "anonymous" | "authenticated";
  user: WooUser | null;
  hasStoredSession: boolean;
  challenges: string[];
  loginMethods: {
    password: boolean;
    email: boolean;
    thirdParty: boolean;
  } | null;
  error?: string;
};

type StoredWooSession = {
  tokenInfo: WooTokenInfo;
  challenges: string[];
};

const STORE_FILE_NAME = "woo-auth-session.bin";
const SHARED_WOO_AUTH_DIR_ENV = "TECH_CC_HUB_SHARED_WOO_AUTH_DIR";
const THIRD_PARTY_LOGIN_TIMEOUT_MS = 3 * 60 * 1000;
const THIRD_PARTY_POLL_INTERVAL_MS = 1000;

// 主动刷新：access token 寿命通常 30min。检查间隔 5min，到期前 5min 主动刷新，
// 保证 SSE header 注入的 token 始终新鲜。失败则清会话（被动刷新兜底仍保留）。
const REFRESH_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const REFRESH_LEAD_TIME_MS = 5 * 60 * 1000;

export type WooAuthCredentials = {
  universalUserId: string;
  accessToken: string;
  /** token 版本号：每次刷新自增。runner 据此判断 SSE header 是否需要重建连接。 */
  version: number;
};

export type WooProjectAuthorization = {
  ticket: string;
  universalUserId: string;
};

export type WooAuthChangeListener = (credentials: WooAuthCredentials | null) => void;

type ThirdPartyLoginOptions = {
  timeoutMs?: number;
  pollIntervalMs?: number;
};

class WooRequestError extends Error {
  constructor(
    message: string,
    readonly httpStatus?: number,
    readonly code?: number,
  ) {
    super(message);
    this.name = "WooRequestError";
  }
}

class WooSessionInvalidError extends Error {
  constructor(cause: unknown) {
    super("Woo 登录凭据已失效。", { cause });
    this.name = "WooSessionInvalidError";
  }
}

export class WooAuthenticationRequiredError extends Error {
  constructor() {
    super("请先在 Tech CC Hub 登录 Woo 账号。");
    this.name = "WooAuthenticationRequiredError";
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseMetadataProjectSecrets(value: unknown): Record<string, string> {
  if (typeof value !== "string" || !value.trim()) return {};
  try {
    const parsed = asRecord(JSON.parse(value));
    if (!parsed) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([projectId, secret]) => (
      /^[A-Za-z0-9_-]{1,160}$/.test(projectId)
        && typeof secret === "string"
        && secret.trim()
        ? [[projectId, secret.trim()]]
        : []
    )));
  } catch {
    return {};
  }
}

export function resolveWooAuthConfig(runtime: unknown): WooAuthConfig {
  const env = asRecord(asRecord(runtime)?.env) as WooRuntimeEnv | null;
  const baseUrl = typeof env?.WOO_BASE_URL === "string" ? env.WOO_BASE_URL.trim().replace(/\/$/, "") : "";
  const projectId = typeof env?.WOO_CLIENT_ID === "string" ? env.WOO_CLIENT_ID.trim() : "";
  const metadataProjectId = typeof env?.WOO_METADATA_PROJECT_ID === "string" ? env.WOO_METADATA_PROJECT_ID.trim() : "";
  const metadataClientSecret = typeof env?.WOO_METADATA_CLIENT_SECRET === "string"
    ? env.WOO_METADATA_CLIENT_SECRET.trim()
    : "";
  const metadataProjectSecrets = parseMetadataProjectSecrets(env?.WOO_METADATA_PROJECT_SECRETS);
  if (metadataProjectId && metadataClientSecret && !metadataProjectSecrets[metadataProjectId]) {
    metadataProjectSecrets[metadataProjectId] = metadataClientSecret;
  }
  if (!baseUrl && !projectId) {
    return {
      ...DEFAULT_WOO_AUTH_CONFIG,
      ...(metadataProjectId ? { metadataProjectId } : {}),
      ...(metadataClientSecret ? { metadataClientSecret } : {}),
      ...(Object.keys(metadataProjectSecrets).length > 0 ? { metadataProjectSecrets } : {}),
    };
  }
  if (!baseUrl || !projectId) {
    throw new Error("Woo 登录尚未配置。请在受控运行时配置中设置 WOO_BASE_URL 与 WOO_CLIENT_ID。");
  }
  return {
    baseUrl,
    projectId,
    ...(metadataProjectId ? { metadataProjectId } : {}),
    ...(metadataClientSecret ? { metadataClientSecret } : {}),
    ...(Object.keys(metadataProjectSecrets).length > 0 ? { metadataProjectSecrets } : {}),
  };
}

export function resolveWooAuthStoreDirectory(
  userDataPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return env[SHARED_WOO_AUTH_DIR_ENV]?.trim() || userDataPath;
}

function getRuntimeConfig(): WooAuthConfig {
  const runtime = loadGlobalRuntimeConfig();
  const runtimeEnv = asRecord(runtime)?.env;
  const processWooEnv = Object.fromEntries([
    "WOO_BASE_URL",
    "WOO_CLIENT_ID",
    "WOO_METADATA_PROJECT_ID",
    "WOO_METADATA_CLIENT_SECRET",
    "WOO_METADATA_PROJECT_SECRETS",
  ].flatMap((key) => {
    const value = process.env[key]?.trim();
    return value ? [[key, value]] : [];
  }));
  return resolveWooAuthConfig({
    env: {
      ...(asRecord(runtimeEnv) ?? {}),
      ...processWooEnv,
    },
  });
}

function unwrapResponse(payload: unknown): unknown {
  const record = asRecord(payload);
  if (!record || !("code" in record)) return payload;
  if (record.code !== 0) {
    throw new WooRequestError(
      typeof record.message === "string" ? record.message : "Woo 请求失败",
      undefined,
      typeof record.code === "number" ? record.code : undefined,
    );
  }
  return record.data;
}

function isAuthenticationRejected(error: unknown): boolean {
  return error instanceof WooRequestError
    && error.httpStatus === 401;
}

function isExpiredAccessToken(error: unknown): boolean {
  return error instanceof WooRequestError
    && error.httpStatus === 401
    && error.code === 10000;
}

/** access token 是否在 lead time 内即将过期或已过期，需要主动刷新。 */
function shouldRefreshSoon(expiresAt?: string): boolean {
  if (!expiresAt) return true; // 无过期时间，保守刷新
  const expiry = Date.parse(expiresAt);
  if (!Number.isFinite(expiry)) return true;
  return expiry - Date.now() <= REFRESH_LEAD_TIME_MS;
}

function logOrFallback(fn: () => void): void {
  try { fn(); } catch { /* console 可能不可用 */ }
}

function normalizeTokenInfo(payload: unknown): WooTokenInfo {
  const record = asRecord(payload);
  if (!record || typeof record.accessToken !== "string" || !record.accessToken.trim()) {
    throw new Error("Woo 登录未返回 accessToken。");
  }
  return {
    universalUserId: typeof record.universalUserId === "string" ? record.universalUserId : "",
    accessToken: record.accessToken,
    refreshToken: typeof record.refreshToken === "string" ? record.refreshToken : "",
    tokenType: typeof record.tokenType === "string" && record.tokenType ? record.tokenType : "Bearer",
    expiresAt: typeof record.expiresAt === "string" ? record.expiresAt : undefined,
    refreshExpiresAt: typeof record.refreshExpiresAt === "string" ? record.refreshExpiresAt : undefined,
  };
}

function normalizeChallenges(payload: unknown): string[] {
  const record = asRecord(payload);
  const challenges = record?.authChallenges;
  return Array.isArray(challenges) ? challenges.filter((item): item is string => typeof item === "string") : [];
}

function wait(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

export class WooAuthManager {
  private state: WooAuthState = {
    status: "anonymous",
    user: null,
    hasStoredSession: false,
    challenges: [],
    loginMethods: null,
  };
  private restorePromise: Promise<WooAuthState> | null = null;
  private refreshPromise: Promise<StoredWooSession> | null = null;
  private restoreAttempted = false;
  private credentialsVersion = 0;
  private refreshTimer: NodeJS.Timeout | null = null;
  private refreshInProgress: Promise<WooAuthCredentials | null> | null = null;
  private readonly listeners = new Set<WooAuthChangeListener>();
  private readonly storeDirectory: string;
  private readonly projectSessions = new Map<string, StoredWooSession>();
  private readonly projectSessionPromises = new Map<string, Promise<StoredWooSession>>();

  constructor(
    userDataPath: string,
    private readonly resolveRuntimeConfig: () => WooAuthConfig = getRuntimeConfig,
  ) {
    this.storeDirectory = resolveWooAuthStoreDirectory(userDataPath);
  }

  getState(): WooAuthState {
    return this.state;
  }

  /**
   * 读取当前登录凭据（供 SSE/HTTP header 注入用）。不触发网络请求，不进大模型上下文。
   * 返回的 accessToken 可能即将过期；主动刷新定时器负责提前换新。
   * 未登录或无可用 token 返回 null。
   */
  getCredentials(): WooAuthCredentials | null {
    if (this.state.status !== "authenticated") return null;
    const session = this.readSession();
    if (!session?.tokenInfo.accessToken) return null;
    const universalUserId = session.tokenInfo.universalUserId
      || this.state.user?.universalUserId
      || "";
    if (!universalUserId) return null;
    return {
      universalUserId,
      accessToken: session.tokenInfo.accessToken,
      version: this.credentialsVersion,
    };
  }

  /** 订阅凭据变化（登录/登出/刷新）。runner 用它在 token 版本变化时重建 woo-authed 连接。 */
  addCredentialsListener(listener: WooAuthChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notifyCredentialsChanged(): void {
    const credentials = this.getCredentials();
    for (const listener of this.listeners) {
      try { listener(credentials); } catch { /* listener 故障不影响主流程 */ }
    }
  }

  /**
   * 启动主动刷新定时器。access token 到期前 5min 主动 refresh，保证注入到 SSE header
   * 的 token 始终新鲜。失败则下次 tick（REFRESH_CHECK_INTERVAL_MS）再试。
   */
  startRefreshTimer(): void {
    if (this.refreshTimer) return;
    this.refreshTimer = setInterval(() => { void this.tickRefresh(); }, REFRESH_CHECK_INTERVAL_MS);
    // 首次启动后立即检查一次，避免刚启动就快过期的 token 拖到下一个 tick。
    void this.tickRefresh();
  }

  stopRefreshTimer(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  private async tickRefresh(): Promise<void> {
    if (this.state.status !== "authenticated") return;
    const session = this.readSession();
    if (!session?.tokenInfo.accessToken) return;
    if (!shouldRefreshSoon(session.tokenInfo.expiresAt)) return;

    try {
      await this.refreshCredentialsNow();
    } catch (error) {
      logOrFallback(() => console.warn("[woo-refresh] tick failed", error));
    }
  }

  /**
   * 立即刷新凭据（提前续期）。并发去重，避免登录/刷新/定时器同时触发重复 refresh。
   * 刷新成功后 version 自增并通知监听者，runner 据此重建 SSE 连接注入新 token。
   * 失败按 SessionInvalid 处理：清会话 + 通知 null（被动 401 兜底仍保留在 completeSession）。
   */
  async refreshCredentialsNow(): Promise<WooAuthCredentials | null> {
    if (this.refreshInProgress) return await this.refreshInProgress;
    this.refreshInProgress = (async () => {
      const session = this.readSession();
      if (!session?.tokenInfo.accessToken) return null;
      const config = getRuntimeConfig();
      try {
        const refreshed = await this.refreshSession(session, config);
        this.writeSession(refreshed);
        this.credentialsVersion += 1;
        this.state = {
          ...this.state,
          status: "authenticated",
          hasStoredSession: true,
          challenges: refreshed.challenges,
        };
        this.notifyCredentialsChanged();
        return this.getCredentials();
      } catch (error) {
        if (error instanceof WooSessionInvalidError || isAuthenticationRejected(error)) {
          this.clearStoredSession();
          this.state = {
            ...this.state,
            status: "anonymous",
            user: null,
            hasStoredSession: false,
            challenges: [],
            error: "Woo 登录已失效，请重新登录。",
          };
          this.notifyCredentialsChanged();
          return null;
        }
        throw error;
      }
    })();
    try {
      return await this.refreshInProgress;
    } finally {
      this.refreshInProgress = null;
    }
  }

  async getRestoredState(): Promise<WooAuthState> {
    if (this.restorePromise) return await this.restorePromise;
    if (!this.restoreAttempted) return await this.restore();
    return this.state;
  }

  async createProjectAuthorization(projectId: string): Promise<WooProjectAuthorization> {
    const normalizedProjectId = projectId.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(normalizedProjectId)) {
      throw new Error("Woo projectId format is invalid.");
    }
    const state = await this.getRestoredState();
    const universalUserId = state.user?.universalUserId?.trim();
    if (state.status !== "authenticated" || !universalUserId) {
      throw new WooAuthenticationRequiredError();
    }
    const authorization = asRecord(await this.requestAuthenticated("/api/v1/auth/authorize", {
      method: "POST",
      body: { clientId: normalizedProjectId, clientType: "project" },
    }));
    const ticket = typeof authorization?.ticket === "string" ? authorization.ticket.trim() : "";
    if (!ticket) throw new Error("Woo did not return a project authorization ticket.");
    return { ticket, universalUserId };
  }

  async requestAuthenticated(pathname: string, options: WooAuthenticatedRequestOptions = {}): Promise<unknown> {
    let authState = await this.getRestoredState();
    if (authState.status !== "authenticated" && authState.hasStoredSession) {
      authState = await this.restore();
    }
    if (authState.status !== "authenticated") {
      throw new WooAuthenticationRequiredError();
    }

    const config = this.resolveRuntimeConfig();
    let session = this.readSession();
    if (!session) {
      this.markSessionInvalid();
      throw new WooAuthenticationRequiredError();
    }

    const url = this.buildAuthenticatedUrl(config, pathname, options.query);
    const explicitProjectId = options.projectId?.trim();
    if (explicitProjectId && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(explicitProjectId)) {
      throw new Error("Woo projectId 格式无效。");
    }
    const targetProjectId = pathname.trim().startsWith("/api/manage/")
      ? explicitProjectId || config.metadataProjectId || config.projectId
      : undefined;
    const metadataClientSecret = targetProjectId
      ? config.metadataProjectSecrets?.[targetProjectId]
        ?? (targetProjectId === config.metadataProjectId ? config.metadataClientSecret : undefined)
      : undefined;
    const usesProjectSso = Boolean(
      targetProjectId
      && targetProjectId !== config.projectId
      && metadataClientSecret,
    );
    let activeRequestSession = usesProjectSso && targetProjectId
      ? await this.getProjectSession(session, config, targetProjectId, metadataClientSecret!)
      : session;
    const execute = async (requestSession: StoredWooSession): Promise<unknown> => unwrapResponse(await this.request(url, {
      method: options.method ?? "GET",
      body: options.body,
      token: requestSession.tokenInfo.accessToken,
      headers: pathname.trim().startsWith("/api/manage/")
        ? { "WOO-PROJECTID": targetProjectId ?? config.projectId }
        : undefined,
    }));

    try {
      return await execute(activeRequestSession);
    } catch (error) {
      if (!isExpiredAccessToken(error)) {
        if (!usesProjectSso && isAuthenticationRejected(error)) this.markSessionInvalid();
        throw error;
      }

      if (usesProjectSso && targetProjectId) {
        this.projectSessions.delete(targetProjectId);
        activeRequestSession = await this.getProjectSession(session, config, targetProjectId, metadataClientSecret!);
        return await execute(activeRequestSession);
      }

      try {
        session = await this.refreshPersistedSession(session, config);
      } catch (refreshError) {
        if (refreshError instanceof WooSessionInvalidError || isAuthenticationRejected(refreshError)) {
          this.markSessionInvalid();
        }
        throw refreshError;
      }
      try {
        return await execute(session);
      } catch (retryError) {
        if (isAuthenticationRejected(retryError)) this.markSessionInvalid();
        throw retryError;
      }
    }
  }

  async getLoginMethods(): Promise<WooAuthState> {
    const config = this.resolveRuntimeConfig();
    const response = await this.request(`${config.baseUrl}/api/v1/auth/config?clientId=${encodeURIComponent(config.projectId)}&continueUrl=${encodeURIComponent("tech-cc-hub://woo/auth/callback")}`);
    const data = asRecord(unwrapResponse(response));
    this.state = {
      ...this.state,
      loginMethods: {
        password: data?.ifPwd === true,
        email: data?.ifMail === true,
        thirdParty: data?.ifThirdParty === true,
      },
      error: undefined,
    };
    return this.state;
  }

  async loginWithPassword(input: { userName: string; password: string }): Promise<WooAuthState> {
    const result = await this.requestLogin("/api/v1/auth/login/password", input);
    return await this.completeLogin(result);
  }

  async sendEmailCode(input: { mail: string }): Promise<void> {
    const config = this.resolveRuntimeConfig();
    await this.request(`${config.baseUrl}/api/v1/auth/login/email/code`, {
      method: "POST",
      body: { mail: input.mail, projectId: config.projectId },
    });
  }

  async loginWithEmail(input: { mail: string; code: string }): Promise<WooAuthState> {
    const config = this.resolveRuntimeConfig();
    const result = await this.requestLogin("/api/v1/auth/login/email", {
      mail: input.mail,
      code: input.code,
      projectId: config.projectId,
    });
    return await this.completeLogin(result);
  }

  async loginWithThirdParty(
    openExternal: (url: string) => Promise<void>,
    options: ThirdPartyLoginOptions = {},
  ): Promise<WooAuthState> {
    const config = this.resolveRuntimeConfig();
    const generated = asRecord(unwrapResponse(await this.request(`${config.baseUrl}/api/v1/auth/challenge/generate`, {
      method: "POST",
      body: {},
    })));
    const challengeCode = typeof generated?.challengeCode === "string" ? generated.challengeCode.trim() : "";
    const challengeSecret = typeof generated?.challengeSecret === "string" ? generated.challengeSecret.trim() : "";
    if (!challengeCode || !challengeSecret) {
      throw new Error("Woo 未返回第三方登录挑战，请稍后重试。");
    }

    const loginUrl = new URL("/login", `${config.baseUrl}/`);
    loginUrl.searchParams.set("popup", "true");
    loginUrl.searchParams.set("challengeCode", challengeCode);
    await openExternal(loginUrl.toString());

    const timeoutMs = Math.max(1, options.timeoutMs ?? THIRD_PARTY_LOGIN_TIMEOUT_MS);
    const pollIntervalMs = Math.max(0, options.pollIntervalMs ?? THIRD_PARTY_POLL_INTERVAL_MS);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      await wait(pollIntervalMs);
      const pollUrl = new URL("/api/v1/auth/challenge/poll", `${config.baseUrl}/`);
      pollUrl.searchParams.set("challengeCode", challengeCode);
      pollUrl.searchParams.set("challengeSecret", challengeSecret);
      const result = asRecord(unwrapResponse(await this.request(pollUrl.toString())));
      if (result?.status === "success" && result.tokenInfo) {
        return await this.completeLogin(result);
      }
      if (result?.status === "fail") {
        throw new Error(typeof result.message === "string" ? result.message : "Woo 第三方登录失败，请重试。");
      }
    }
    throw new Error("Woo 第三方登录已超时，请重新登录。");
  }

  async restore(): Promise<WooAuthState> {
    if (this.restorePromise) return await this.restorePromise;

    const restorePromise = this.restoreStoredSession();
    this.restorePromise = restorePromise;
    try {
      return await restorePromise;
    } finally {
      if (this.restorePromise === restorePromise) {
        this.restorePromise = null;
      }
      this.restoreAttempted = true;
    }
  }

  private async restoreStoredSession(): Promise<WooAuthState> {
    const session = this.readSession();
    if (!session) return this.state;
    try {
      return await this.completeSession(session);
    } catch (error) {
      if (error instanceof WooSessionInvalidError || isAuthenticationRejected(error)) {
        this.clearStoredSession();
        this.state = {
          ...this.state,
          status: "anonymous",
          user: null,
          hasStoredSession: false,
          challenges: [],
          error: "Woo 登录已失效，请重新登录。",
        };
        return this.state;
      }

      this.state = {
        ...this.state,
        status: "anonymous",
        user: null,
        hasStoredSession: true,
        challenges: session.challenges,
        error: "暂时无法恢复 Woo 登录，请检查网络后重试。",
      };
      return this.state;
    }
  }

  async logout(): Promise<WooAuthState> {
    const session = this.readSession();
    if (session) {
      try {
        const config = this.resolveRuntimeConfig();
        await this.request(`${config.baseUrl}/api/v1/auth/logout`, {
          method: "POST",
          token: session.tokenInfo.accessToken,
        });
      } catch {
        // Local credentials must be removed even when the remote logout request fails.
      }
    }
    this.clearStoredSession();
    this.stopRefreshTimer();
    this.credentialsVersion += 1;
    this.projectSessions.clear();
    this.projectSessionPromises.clear();
    this.state = {
      status: "anonymous",
      user: null,
      hasStoredSession: false,
      challenges: [],
      loginMethods: this.state.loginMethods,
    };
    this.notifyCredentialsChanged();
    return this.state;
  }

  private async requestLogin(path: string, body: Record<string, string>): Promise<unknown> {
    const config = this.resolveRuntimeConfig();
    const response = await this.request(`${config.baseUrl}${path}`, { method: "POST", body });
    return unwrapResponse(response);
  }

  private async completeLogin(payload: unknown): Promise<WooAuthState> {
    const record = asRecord(payload);
    const tokenInfo = normalizeTokenInfo(record?.tokenInfo ?? payload);
    // A fresh primary login may belong to a different Woo user. Never reuse
    // target-project sessions created by the previous account.
    this.projectSessions.clear();
    this.projectSessionPromises.clear();
    const state = await this.completeSession({ tokenInfo, challenges: normalizeChallenges(payload) });
    this.credentialsVersion += 1;
    this.startRefreshTimer();
    this.notifyCredentialsChanged();
    return state;
  }

  private async completeSession(session: StoredWooSession): Promise<WooAuthState> {
    const config = this.resolveRuntimeConfig();
    let activeSession = session;
    let response: unknown;
    try {
      response = await this.request(`${config.baseUrl}/api/v1/account/current`, {
        token: activeSession.tokenInfo.accessToken,
      });
    } catch (error) {
      if (!isExpiredAccessToken(error)) throw error;
      activeSession = await this.refreshPersistedSession(activeSession, config);
      try {
        response = await this.request(`${config.baseUrl}/api/v1/account/current`, {
          token: activeSession.tokenInfo.accessToken,
        });
      } catch (retryError) {
        if (isAuthenticationRejected(retryError)) {
          throw new WooSessionInvalidError(retryError);
        }
        throw retryError;
      }
    }
    const user = asRecord(unwrapResponse(response));
    if (!user || typeof user.universalUserId !== "string") {
      throw new Error("Woo 未返回当前用户信息。");
    }
    this.writeSession(activeSession);
    this.state = {
      status: "authenticated",
      user: {
        universalUserId: user.universalUserId,
        realName: typeof user.realName === "string" ? user.realName : undefined,
        userHandle: typeof user.userHandle === "string" ? user.userHandle : undefined,
        userEmail: typeof user.userEmail === "string" ? user.userEmail : undefined,
        avatarUrl: typeof user.avatarUrl === "string" ? user.avatarUrl : undefined,
        ifEnabled: typeof user.ifEnabled === "boolean" ? user.ifEnabled : undefined,
      },
      hasStoredSession: true,
      challenges: activeSession.challenges,
      loginMethods: this.state.loginMethods,
    };
    return this.state;
  }

  private async refreshSession(session: StoredWooSession, config: WooAuthConfig): Promise<StoredWooSession> {
    const refreshToken = session.tokenInfo.refreshToken.trim();
    if (!refreshToken) {
      throw new WooSessionInvalidError(new Error("Woo 登录未返回 refresh token。"));
    }

    let response: unknown;
    try {
      response = await this.request(`${config.baseUrl}/api/v1/auth/token/refresh`, {
        method: "POST",
        token: refreshToken,
      });
    } catch (error) {
      if (isAuthenticationRejected(error)) {
        throw new WooSessionInvalidError(error);
      }
      throw error;
    }

    const refreshed = normalizeTokenInfo(unwrapResponse(response));
    return {
      ...session,
      tokenInfo: {
        ...refreshed,
        universalUserId: refreshed.universalUserId || session.tokenInfo.universalUserId,
        refreshToken: refreshed.refreshToken || session.tokenInfo.refreshToken,
      },
    };
  }

  private async refreshPersistedSession(session: StoredWooSession, config: WooAuthConfig): Promise<StoredWooSession> {
    const latestStoredSession = this.readSession();
    if (
      latestStoredSession
      && latestStoredSession.tokenInfo.accessToken !== session.tokenInfo.accessToken
    ) {
      return latestStoredSession;
    }
    if (this.refreshPromise) return await this.refreshPromise;

    const refreshPromise = this.refreshSession(latestStoredSession ?? session, config)
      .then((refreshedSession) => {
        this.writeSession(refreshedSession);
        return refreshedSession;
      });
    this.refreshPromise = refreshPromise;
    try {
      return await refreshPromise;
    } finally {
      if (this.refreshPromise === refreshPromise) this.refreshPromise = null;
    }
  }

  private async getProjectSession(
    userSession: StoredWooSession,
    config: WooAuthConfig,
    projectId: string,
    clientSecret: string,
  ): Promise<StoredWooSession> {
    const cached = this.projectSessions.get(projectId);
    if (cached) return cached;
    const pending = this.projectSessionPromises.get(projectId);
    if (pending) return await pending;

    const exchange = this.exchangeProjectSession(userSession, config, projectId, clientSecret)
      .then((projectSession) => {
        this.projectSessions.set(projectId, projectSession);
        return projectSession;
      })
      .finally(() => {
        this.projectSessionPromises.delete(projectId);
      });
    this.projectSessionPromises.set(projectId, exchange);
    return await exchange;
  }

  private async exchangeProjectSession(
    userSession: StoredWooSession,
    config: WooAuthConfig,
    projectId: string,
    clientSecret: string,
  ): Promise<StoredWooSession> {
    if (!clientSecret.trim()) {
      throw new Error("Woo 元数据项目缺少受控 SSO client 配置。");
    }

    const authorization = asRecord(unwrapResponse(await this.request(`${config.baseUrl}/api/v1/auth/authorize`, {
      method: "POST",
      token: userSession.tokenInfo.accessToken,
      body: { clientId: projectId, clientType: "project" },
    })));
    const ticket = typeof authorization?.ticket === "string" ? authorization.ticket.trim() : "";
    if (!ticket) throw new Error("Woo 未返回项目授权票据。");

    const clientSession = normalizeTokenInfo(unwrapResponse(await this.request(`${config.baseUrl}/api/internal/sso/client/token`, {
      method: "POST",
      body: { clientId: projectId, clientSecret, clientType: "project" },
    })));
    const projectUserSession = normalizeTokenInfo(unwrapResponse(await this.request(`${config.baseUrl}/api/internal/sso/user/token`, {
      method: "POST",
      token: clientSession.accessToken,
      body: { ticket },
    })));
    return { tokenInfo: projectUserSession, challenges: [] };
  }

  private buildAuthenticatedUrl(
    config: WooAuthConfig,
    pathname: string,
    query: WooAuthenticatedRequestOptions["query"],
  ): string {
    const normalizedPath = pathname.trim();
    if (!normalizedPath.startsWith("/") || normalizedPath.startsWith("//")) {
      throw new Error("Woo API path 必须是以单个 / 开头的站内路径。");
    }

    const baseUrl = new URL(`${config.baseUrl}/`);
    const url = new URL(normalizedPath, baseUrl);
    if (url.origin !== baseUrl.origin) {
      throw new Error("Woo API 请求不能跨越已配置的 Woo 服务域名。");
    }
    for (const [key, value] of Object.entries(query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return url.toString();
  }

  private async request(url: string, options: {
    method?: WooAuthenticatedRequestOptions["method"];
    body?: unknown;
    token?: string;
    headers?: Record<string, string>;
  } = {}): Promise<unknown> {
    const headers: Record<string, string> = { accept: "application/json", ...options.headers };
    if (options.body !== undefined) headers["content-type"] = "application/json";
    if (options.token) headers.authorization = `Bearer ${options.token}`;
    const response = await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const record = asRecord(payload);
      throw new WooRequestError(
        typeof record?.message === "string" ? record.message : `Woo 请求失败（HTTP ${response.status}）。`,
        response.status,
        typeof record?.code === "number" ? record.code : undefined,
      );
    }
    return payload;
  }

  private getStorePath(): string {
    return join(this.storeDirectory, STORE_FILE_NAME);
  }

  private readSession(): StoredWooSession | null {
    try {
      const path = this.getStorePath();
      if (!existsSync(path) || !safeStorage.isEncryptionAvailable()) return null;
      const encrypted = readFileSync(path, "utf8");
      const decoded = safeStorage.decryptString(Buffer.from(encrypted, "base64"));
      const parsed = JSON.parse(decoded) as StoredWooSession;
      return parsed?.tokenInfo?.accessToken ? parsed : null;
    } catch {
      return null;
    }
  }

  private writeSession(session: StoredWooSession): void {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("当前系统不支持安全存储，无法保存 Woo 登录会话。");
    }
    mkdirSync(this.storeDirectory, { recursive: true });
    const encrypted = safeStorage.encryptString(JSON.stringify(session));
    writeFileSync(this.getStorePath(), encrypted.toString("base64"), "utf8");
  }

  private clearStoredSession(): void {
    const path = this.getStorePath();
    if (existsSync(path)) unlinkSync(path);
  }

  private markSessionInvalid(): void {
    this.clearStoredSession();
    this.projectSessions.clear();
    this.projectSessionPromises.clear();
    this.state = {
      ...this.state,
      status: "anonymous",
      user: null,
      hasStoredSession: false,
      challenges: [],
      error: "Woo 登录已失效，请重新登录。",
    };
  }
}

let defaultWooAuthManager: WooAuthManager | null = null;

export function setDefaultWooAuthManager(manager: WooAuthManager | null): void {
  defaultWooAuthManager = manager;
}

export function getDefaultWooAuthManager(): WooAuthManager {
  if (!defaultWooAuthManager) {
    throw new Error("Woo 登录尚未初始化。");
  }
  return defaultWooAuthManager;
}
