// Adapted directly from Wanta's src/lib/connections-client.ts and
// electron/connections/summary.ts. The renderer never reads the session token;
// Chromium attaches the HttpOnly oomol-token cookie through credentials.

const connectorBaseUrl = "https://connector.oomol.com";
const consoleBaseUrl = "https://console.oomol.com";
const requestTimeoutMs = 20_000;

export type WantaAuthType = "oauth2" | "api_key" | "custom_credential" | "federated" | "no_auth";
export type WantaAppStatus = "active" | "reauth_required" | "error" | "disconnected";

export type WantaCredentialField = {
  key: string;
  label: string;
  description?: string;
  placeholder?: string;
  required: boolean;
  secret: boolean;
  valueType?: "number" | "string";
};

export type WantaProviderDetail = WantaProvider & {
  homepageUrl?: string;
  apiKeyConfig?: {
    label?: string;
    placeholder?: string;
    description?: string;
    extraFields: WantaCredentialField[];
  } | null;
  customCredentialConfig?: { fields: WantaCredentialField[] } | null;
  federatedCredentialConfig?: { fields: WantaCredentialField[] } | null;
};

export type WantaConnectedApp = {
  id: string;
  service: string;
  status: WantaAppStatus;
  authType: WantaAuthType | null;
  alias?: string;
  accountLabel?: string;
  displayName?: string;
  connectionName?: string;
  isDefault: boolean;
  updatedAt: number;
};

export type WantaProvider = {
  service: string;
  displayName: string;
  description?: string;
  iconUrl?: string;
  categoryLabels: string[];
  authTypes: WantaAuthType[];
  status: "available" | "connected" | "needs_attention";
  apps: WantaConnectedApp[];
};

export type WantaConnectionCatalog = {
  providers: WantaProvider[];
  apps: WantaConnectedApp[];
  appsStatus: "ready" | "forbidden" | "unavailable";
  connectedProviderCount: number;
  providerCount: number;
};

type JsonObject = Record<string, unknown>;

class ConnectorRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ConnectorRequestError";
    this.status = status;
  }
}

function isRecord(value: unknown): value is JsonObject {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function unwrap<T>(payload: unknown): { data: T; meta: unknown } {
  if (isRecord(payload) && "data" in payload) {
    if (payload.success === false) throw new Error(asString(payload.errorMessage) || asString(payload.message) || "Connector request failed");
    return { data: payload.data as T, meta: payload.meta ?? null };
  }
  return { data: payload as T, meta: null };
}

async function request<T>(
  path: string,
  options: RequestInit & { teamName?: string } = {},
): Promise<{ data: T; meta: unknown }> {
  const { teamName, headers: inputHeaders, ...init } = options;
  const headers = new Headers(inputHeaders);
  headers.set("accept", "application/json");
  if (init.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
  if (teamName) headers.set("x-oo-organization-name", teamName);
  const response = await fetch(`${connectorBaseUrl}${path}`, {
    ...init,
    credentials: "include",
    headers,
    signal: init.signal ?? AbortSignal.timeout(requestTimeoutMs),
  });
  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try { payload = JSON.parse(text); } catch { payload = text; }
  }
  if (!response.ok) {
    const message = isRecord(payload) ? asString(payload.errorMessage) || asString(payload.message) : asString(payload);
    throw new ConnectorRequestError(
      `Connector ${path} failed: HTTP ${response.status}${message ? `: ${message}` : ""}`,
      response.status,
    );
  }
  return unwrap<T>(payload);
}

function normalizeAuthType(value: unknown): WantaAuthType | null {
  return value === "oauth2" || value === "api_key" || value === "custom_credential" || value === "federated" || value === "no_auth"
    ? value
    : null;
}

function normalizeAuthTypes(value: unknown): WantaAuthType[] {
  return Array.isArray(value)
    ? value.map(normalizeAuthType).filter((item): item is WantaAuthType => item !== null)
    : [];
}

function normalizeCategories(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (typeof item === "string") return item ? [item] : [];
    if (!isRecord(item)) return [];
    const label = asString(item.displayName) || asString(item.id);
    return label ? [label] : [];
  });
}

function normalizeApp(value: unknown): WantaConnectedApp | null {
  if (!isRecord(value)) return null;
  const id = asString(value.id);
  const service = asString(value.service);
  if (!id || !service) return null;
  const rawStatus = asString(value.status);
  const status: WantaAppStatus = rawStatus === "active" || rawStatus === "reauth_required" || rawStatus === "disconnected"
    ? rawStatus
    : "error";
  return {
    id,
    service,
    status,
    authType: normalizeAuthType(value.authType),
    alias: asString(value.alias),
    accountLabel: asString(value.accountLabel),
    displayName: asString(value.displayName),
    connectionName: asString(value.connectionName),
    isDefault: value.isDefault === true,
    updatedAt: asNumber(value.updatedAt) ?? 0,
  };
}

function normalizeProvider(value: unknown, appsByService: Map<string, WantaConnectedApp[]>): WantaProvider | null {
  if (!isRecord(value)) return null;
  const service = asString(value.service);
  if (!service) return null;
  const apps = (appsByService.get(service) ?? []).filter((app) => app.status !== "disconnected");
  const authTypes = normalizeAuthTypes(value.authTypes);
  const status = apps.some((app) => app.status === "reauth_required" || app.status === "error")
    ? "needs_attention"
    : apps.some((app) => app.status === "active") || (authTypes.length === 1 && authTypes[0] === "no_auth")
      ? "connected"
      : "available";
  return {
    service,
    displayName: asString(value.displayName) || service,
    description: asString(value.description),
    iconUrl: asString(value.iconUrl) || asString(value.icon),
    categoryLabels: normalizeCategories(value.categories),
    authTypes,
    status,
    apps,
  };
}

function rawList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export async function getWantaConnectionCatalog(teamName: string): Promise<WantaConnectionCatalog> {
  // Wanta intentionally keeps the public provider directory visible when the
  // current team cannot read /v1/apps. Only a failed provider request is fatal.
  const [appsResult, providersResult] = await Promise.allSettled([
    request<unknown[]>("/v1/apps", { teamName }),
    request<unknown[]>("/v1/providers"),
  ]);
  if (providersResult.status === "rejected") throw providersResult.reason;
  if (
    appsResult.status === "rejected"
    && appsResult.reason instanceof ConnectorRequestError
    && appsResult.reason.status === 401
  ) {
    throw appsResult.reason;
  }
  const appsStatus = appsResult.status === "fulfilled"
    ? "ready"
    : appsResult.reason instanceof ConnectorRequestError && appsResult.reason.status === 403
      ? "forbidden"
      : "unavailable";
  const apps = rawList(appsResult.status === "fulfilled" ? appsResult.value.data : [])
    .map(normalizeApp)
    .filter((item): item is WantaConnectedApp => item !== null);
  const appsByService = new Map<string, WantaConnectedApp[]>();
  for (const app of apps) appsByService.set(app.service, [...(appsByService.get(app.service) ?? []), app]);
  const providers = rawList(providersResult.value.data)
    .map((provider) => normalizeProvider(provider, appsByService))
    .filter((item): item is WantaProvider => item !== null);
  const appsMeta = appsResult.status === "fulfilled" ? appsResult.value.meta : null;
  const meta = isRecord(appsMeta) && isRecord(appsMeta.summary) ? appsMeta.summary : {};
  return {
    providers,
    apps: apps.filter((app) => app.status !== "disconnected"),
    appsStatus,
    providerCount: asNumber(meta.providerCount) ?? providers.length,
    connectedProviderCount: providers.filter((provider) => provider.status !== "available" && provider.apps.length > 0).length,
  };
}

function normalizeCredentialField(value: unknown): WantaCredentialField | null {
  if (!isRecord(value)) return null;
  const key = asString(value.key);
  if (!key) return null;
  return {
    key,
    label: asString(value.label) || key,
    description: asString(value.description),
    placeholder: asString(value.placeholder),
    required: value.required === true,
    secret: value.secret === true,
    valueType: value.valueType === "number" ? "number" : "string",
  };
}

function normalizeFields(value: unknown): WantaCredentialField[] {
  return Array.isArray(value)
    ? value.map(normalizeCredentialField).filter((item): item is WantaCredentialField => item !== null)
    : [];
}

export async function getWantaProviderDetail(provider: WantaProvider): Promise<WantaProviderDetail> {
  const result = await request<JsonObject>(`/v1/providers/${encodeURIComponent(provider.service)}`);
  const raw = isRecord(result.data) ? result.data : {};
  const apiKey = isRecord(raw.apiKeyConfig) ? raw.apiKeyConfig : null;
  const custom = isRecord(raw.customCredentialConfig) ? raw.customCredentialConfig : null;
  const federated = isRecord(raw.federatedCredentialConfig) ? raw.federatedCredentialConfig : null;
  return {
    ...provider,
    description: asString(raw.description) || provider.description,
    homepageUrl: asString(raw.homepageUrl),
    apiKeyConfig: apiKey ? {
      label: asString(apiKey.label),
      placeholder: asString(apiKey.placeholder),
      description: asString(apiKey.description),
      extraFields: normalizeFields(apiKey.extraFields),
    } : null,
    customCredentialConfig: custom ? { fields: normalizeFields(custom.fields) } : null,
    federatedCredentialConfig: federated ? { fields: normalizeFields(federated.fields) } : null,
  };
}

export async function connectWantaProvider(input: {
  teamName: string;
  service: string;
  authType: WantaAuthType;
  apiKey?: string;
  values?: Record<string, string>;
}): Promise<{ authorizationUrl?: string }> {
  const service = encodeURIComponent(input.service);
  if (input.authType === "oauth2") {
    const result = await request<{ authorizationUrl?: unknown }>(`/v1/apps/${service}/connect`, {
      method: "POST",
      teamName: input.teamName,
      body: JSON.stringify({
        returnUri: `${consoleBaseUrl}/app-connections/callback?protocol=oomol`,
      }),
    });
    const authorizationUrl = asString(result.data.authorizationUrl);
    if (!authorizationUrl || new URL(authorizationUrl).protocol !== "https:") {
      throw new Error("Connector connect request did not return a valid authorization URL");
    }
    return { authorizationUrl };
  }
  if (input.authType === "api_key") {
    await request(`/v1/apps/${service}/connect/api-key`, {
      method: "POST",
      teamName: input.teamName,
      body: JSON.stringify({ apiKey: input.apiKey ?? "", extra: input.values ?? {} }),
    });
  } else if (input.authType === "custom_credential") {
    await request(`/v1/apps/${service}/connect/custom-credential`, {
      method: "POST",
      teamName: input.teamName,
      body: JSON.stringify({ values: input.values ?? {} }),
    });
  } else if (input.authType === "federated") {
    const federatedTargetByService = {
      aliyun_oss: "aliyun_oidc",
      aliyun_sts: "aliyun_oidc",
      aws_sts: "aws_oidc",
      gcloud_sts: "gcloud_oidc",
    } as const;
    const target = federatedTargetByService[input.service as keyof typeof federatedTargetByService];
    if (!target) {
      throw new Error(`Unsupported federated service: ${input.service}`);
    }
    await request(`/v1/apps/${service}/connect/federated`, {
      method: "POST",
      teamName: input.teamName,
      body: JSON.stringify({
        subjectTokenSource: "internal_oidc",
        target,
        config: input.values ?? {},
      }),
    });
  } else {
    await request(`/v1/apps/${service}/connect/no-auth`, { method: "POST", teamName: input.teamName });
  }
  return {};
}

export async function disconnectWantaApp(teamName: string, appId: string): Promise<void> {
  await request(`/v1/apps/by-id/${encodeURIComponent(appId)}`, { method: "DELETE", teamName });
}
