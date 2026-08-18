import type {
  BackendRuntimeManifest,
  PreviewQueryRequest,
} from "../../../shared/backend-demo.js";

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

type FetchResponseLike = {
  status: number;
  text(): Promise<string>;
};

export type BackendDemoQueryFetchPort = {
  fetch(url: string, init?: RequestInit): Promise<FetchResponseLike>;
};

export type WooProjectAuthorizationPort = {
  getRestoredState(): Promise<{
    status: "anonymous" | "authenticated";
    user: { universalUserId: string } | null;
  }>;
  createProjectAuthorization(projectId: string): Promise<{
    ticket: string;
    universalUserId: string;
  }>;
};

type CachedBackendSession = {
  principalId: string;
  token: string;
};

export type BackendDemoBrowserAuthentication = {
  mode: "woo-sso-ticket";
  exchangePath: string;
  ticket: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function responseErrorMessage(record: Record<string, unknown>): string {
  if (typeof record.data === "string" && record.data.trim()) {
    return record.data.trim();
  }
  const detail = asRecord(record.data);
  if (typeof detail?.message === "string" && detail.message.trim()) {
    return detail.message.trim();
  }
  if (typeof record.message === "string" && record.message.trim()) {
    return record.message.trim();
  }
  return "Ligu request failed.";
}

function unwrapResponse(payload: unknown): unknown {
  const record = asRecord(payload);
  if (!record) return payload;
  if (typeof record.type === "string") {
    if (record.type !== "success") {
      throw new Error(responseErrorMessage(record));
    }
    return record.data;
  }
  if (typeof record.code === "number") {
    if (record.code !== 0) {
      throw new Error(responseErrorMessage(record));
    }
    return record.data;
  }
  return payload;
}

function exactSameOriginUrl(origin: string, path: string): string {
  const result = new URL(path, origin);
  if (result.origin !== origin || result.search || result.hash) {
    throw new Error("Backend Demo runtime path must be an exact same-origin URL.");
  }
  return result.toString();
}

function utf8JsonBody(value: unknown): Blob {
  // Electron session.fetch can apply the Windows code page to Blob strings; ASCII escapes keep wire bytes stable.
  const asciiSafeJson = JSON.stringify(value).replace(/[\u007f-\uffff]/g, (character) =>
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  return new Blob([asciiSafeJson], { type: "application/json; charset=utf-8" });
}

export class BackendDemoQueryClient {
  readonly #fetcher: BackendDemoQueryFetchPort;
  readonly #wooAuth: WooProjectAuthorizationPort;
  readonly #sessions = new Map<string, CachedBackendSession>();

  constructor(options: {
    fetcher: BackendDemoQueryFetchPort;
    wooAuth: WooProjectAuthorizationPort;
  }) {
    this.#fetcher = options.fetcher;
    this.#wooAuth = options.wooAuth;
  }

  async createBrowserAuthentication(input: {
    manifest: BackendRuntimeManifest;
    wooMetadataProjectId: string;
  }): Promise<BackendDemoBrowserAuthentication> {
    const authentication = this.#requireAuthentication(input.manifest);
    const principalId = await this.#currentPrincipalId();
    const authorization = await this.#wooAuth.createProjectAuthorization(
      input.wooMetadataProjectId,
    );
    if (authorization.universalUserId !== principalId) {
      throw new Error("Woo account changed while creating the Backend Demo browser session.");
    }
    return {
      mode: "woo-sso-ticket",
      exchangePath: authentication.exchangePath,
      ticket: authorization.ticket,
    };
  }

  async query(input: {
    manifest: BackendRuntimeManifest;
    request: PreviewQueryRequest;
  }): Promise<unknown> {
    const authentication = this.#requireAuthentication(input.manifest);
    const demoOrigin = new URL(input.manifest.demoUrl).origin;
    const exchangeUrl = exactSameOriginUrl(demoOrigin, authentication.exchangePath);
    const queryUrl = exactSameOriginUrl(demoOrigin, input.manifest.queryPreviewPath);
    const projectId = input.request.wooMetadataProjectId;
    const principalId = await this.#currentPrincipalId();
    const cacheKey = `${demoOrigin}|${projectId}`;
    let backendSession = this.#sessions.get(cacheKey);
    if (backendSession?.principalId !== principalId) {
      this.#sessions.delete(cacheKey);
      backendSession = undefined;
    }
    if (!backendSession) {
      backendSession = await this.#exchangeSession(exchangeUrl, projectId, principalId);
      this.#sessions.set(cacheKey, backendSession);
    }

    let response = await this.#postQuery(queryUrl, backendSession.token, input.request);
    if (response.status === 401) {
      this.#sessions.delete(cacheKey);
      backendSession = await this.#exchangeSession(exchangeUrl, projectId, principalId);
      this.#sessions.set(cacheKey, backendSession);
      response = await this.#postQuery(queryUrl, backendSession.token, input.request);
    }
    return await this.#readJson(response, "Ligu preview query");
  }

  clear(): void {
    this.#sessions.clear();
  }

  #requireAuthentication(manifest: BackendRuntimeManifest): {
    mode: "woo-sso-ticket";
    exchangePath: string;
  } {
    const authentication = manifest.authentication;
    if (!authentication || authentication.mode !== "woo-sso-ticket") {
      throw new Error("Backend Demo runtime does not declare Woo SSO authentication.");
    }
    return authentication;
  }

  async #currentPrincipalId(): Promise<string> {
    const state = await this.#wooAuth.getRestoredState();
    const principalId = state.user?.universalUserId?.trim() ?? "";
    if (state.status !== "authenticated" || !principalId) {
      throw new Error("Woo authentication is required before opening a Backend Demo.");
    }
    return principalId;
  }

  async #exchangeSession(
    exchangeUrl: string,
    projectId: string,
    expectedPrincipalId: string,
  ): Promise<CachedBackendSession> {
    const authorization = await this.#wooAuth.createProjectAuthorization(projectId);
    if (authorization.universalUserId !== expectedPrincipalId) {
      throw new Error("Woo account changed while creating the Backend Demo session.");
    }
    const response = await this.#fetcher.fetch(exchangeUrl, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json; charset=utf-8" },
      body: utf8JsonBody({ ticket: authorization.ticket }),
      cache: "no-store",
      credentials: "omit",
    });
    const payload = asRecord(unwrapResponse(await this.#readJson(response, "Ligu Woo SSO exchange")));
    const login = asRecord(payload?.loginBO ?? payload);
    const token = typeof login?.jwt === "string" ? login.jwt.trim() : "";
    if (!token) throw new Error("Ligu Woo SSO exchange did not return a backend session token.");
    return { principalId: expectedPrincipalId, token };
  }

  async #postQuery(
    url: string,
    token: string,
    request: PreviewQueryRequest,
  ): Promise<FetchResponseLike> {
    return await this.#fetcher.fetch(url, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json; charset=utf-8",
        token,
        gcuser: "0",
      },
      body: utf8JsonBody(request),
      cache: "no-store",
      credentials: "omit",
    });
  }

  async #readJson(response: FetchResponseLike, label: string): Promise<unknown> {
    const body = await response.text();
    if (Buffer.byteLength(body, "utf8") > MAX_RESPONSE_BYTES) {
      throw new Error(`${label} response exceeds the size limit.`);
    }
    let payload: unknown;
    try {
      payload = body ? JSON.parse(body) : null;
    } catch {
      throw new Error(`${label} returned invalid JSON (HTTP ${response.status}).`);
    }
    if (response.status < 200 || response.status >= 300) {
      const record = asRecord(payload);
      throw new Error(
        typeof record?.message === "string"
          ? record.message
          : `${label} failed (HTTP ${response.status}).`,
      );
    }
    return unwrapResponse(payload);
  }
}
