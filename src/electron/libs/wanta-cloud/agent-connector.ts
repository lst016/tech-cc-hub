// Ported from Wanta's Link tools in electron/agent/tool-sources.ts. Wanta's
// bundled oo CLI is a thin client for these Connector endpoints; using the
// endpoints here keeps the same account/team contract without adding a second
// binary to tech-cc-hub.
import { connectorBaseUrl, consoleBaseUrl } from "./domain.js";
import type { WantaCloudAgentContext } from "./agent-context.js";

type JsonRecord = Record<string, unknown>;
type FetchLike = typeof fetch;
type ContextResolver = () => Promise<WantaCloudAgentContext | null>;

async function defaultContextResolver(): Promise<WantaCloudAgentContext | null> {
  const { getWantaCloudAgentContext } = await import("./agent-context.js");
  return await getWantaCloudAgentContext();
}

const authBlockingErrorCodes = new Set([
  "connection_required",
  "app_not_found",
  "app_not_ready",
  "credential_expired",
  "scope_missing",
  "connection_not_found",
  "oauth_token_expired",
  "oauth_refresh_unavailable",
  "authorization_failed",
]);

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asList(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  if (!isRecord(value)) return [];
  if (Array.isArray(value.data)) return value.data;
  if (Array.isArray(value.apps)) return value.apps;
  return Array.isArray(value.items) ? value.items : [];
}

function unwrap(value: unknown): unknown {
  if (isRecord(value) && value.success === true && "data" in value) return value.data;
  return value;
}

function serviceFromApp(value: unknown): string {
  if (!isRecord(value)) return "";
  return asString(value.service) || asString(value.serviceName);
}

function connectionNameFromApp(value: unknown): string {
  if (!isRecord(value)) return "";
  return asString(value.connectionName) || asString(value.alias);
}

function isActiveApp(value: unknown): boolean {
  return !isRecord(value) || typeof value.status !== "string" || value.status === "active";
}

function isDefaultApp(value: unknown): boolean {
  return isRecord(value) && value.isDefault === true;
}

function errorCodeFromPayload(payload: unknown): string {
  if (!isRecord(payload)) return "";
  return asString(payload.errorCode) || (isRecord(payload.error) ? asString(payload.error.code) : "");
}

function messageFromPayload(payload: unknown, fallback: string): string {
  if (typeof payload === "string" && payload.trim()) return payload.trim();
  if (!isRecord(payload)) return fallback;
  return asString(payload.errorMessage)
    || asString(payload.message)
    || (isRecord(payload.error) ? asString(payload.error.message) : "")
    || fallback;
}

export class WantaCloudConnectorError extends Error {
  public readonly status: number;
  public readonly payload: unknown;

  public constructor(status: number, payload: unknown, message: string) {
    super(message);
    this.name = "WantaCloudConnectorError";
    this.status = status;
    this.payload = payload;
  }
}

export class WantaCloudAgentConnector {
  private readonly fetch: FetchLike;
  private readonly resolveContext: ContextResolver;

  public constructor(input: { fetch?: FetchLike; resolveContext?: ContextResolver } = {}) {
    this.fetch = input.fetch ?? globalThis.fetch;
    this.resolveContext = input.resolveContext ?? defaultContextResolver;
  }

  public async isAvailable(): Promise<boolean> {
    return (await this.resolveContext()) !== null;
  }

  public async listApps(service?: string): Promise<unknown[]> {
    const context = await this.requireContext();
    const apps = asList(await this.request("/v1/apps", context));
    const normalizedService = asString(service);
    return normalizedService ? apps.filter((app) => serviceFromApp(app) === normalizedService) : apps;
  }

  public async searchActions(query: string): Promise<unknown[]> {
    const context = await this.requireContext();
    const [searchResult, appsResult, providersResult] = await Promise.allSettled([
      this.request(`/v1/actions/search?q=${encodeURIComponent(query)}`, context),
      this.request("/v1/apps", context),
      this.request("/v1/providers", context),
    ]);
    if (searchResult.status === "rejected") throw searchResult.reason;

    const activeServices = appsResult.status === "fulfilled"
      ? new Set(asList(appsResult.value).filter(isActiveApp).map(serviceFromApp).filter(Boolean))
      : null;
    const authTypesByService = new Map<string, string[]>();
    if (providersResult.status === "fulfilled") {
      for (const provider of asList(providersResult.value)) {
        if (!isRecord(provider)) continue;
        const service = asString(provider.service);
        const authTypes = Array.isArray(provider.authTypes)
          ? provider.authTypes.filter((value): value is string => typeof value === "string")
          : [];
        if (service) authTypesByService.set(service, authTypes);
      }
    }

    return asList(searchResult.value).map((item) => {
      if (!isRecord(item)) return item;
      const summary = { ...item };
      delete summary.inputSchema;
      delete summary.outputSchema;
      const service = asString(item.service);
      if (!activeServices) return { ...summary, authenticatedReliable: false };
      const authTypes = authTypesByService.get(service) ?? [];
      const noAuthReady = authTypes.length === 1 && authTypes[0] === "no_auth";
      const authenticated = noAuthReady || activeServices.has(service);
      return {
        ...summary,
        authenticated,
        authenticatedReliable: true,
        noAuthReady,
        ...(!authenticated ? { authUrl: this.authorizationUrl(service) } : {}),
      };
    });
  }

  public async inspectActions(actionIds: readonly string[]): Promise<unknown> {
    const context = await this.requireContext();
    const ids = actionIds.map((id) => id.trim()).filter(Boolean);
    if (ids.length === 0) throw new Error("Provide at least one action id in the form <service>.<action>.");
    const actions = await Promise.all(ids.map(async (id) => await this.request(`/v1/actions/${encodeURIComponent(id)}`, context)));
    return actions.length === 1 ? actions[0] : actions;
  }

  public async callAction(input: {
    service: string;
    action: string;
    params?: Record<string, unknown>;
    connectionName?: string;
  }): Promise<unknown> {
    const context = await this.requireContext();
    let connectionName = asString(input.connectionName);
    if (connectionName) {
      try {
        const apps = asList(await this.request("/v1/apps", context));
        const names = new Set(apps
          .filter((app) => serviceFromApp(app) === input.service && isActiveApp(app))
          .map(connectionNameFromApp)
          .filter(Boolean));
        if (!names.has(connectionName)) {
          return {
            status: "error",
            service: input.service,
            action: input.action,
            errorCode: "invalid_connection_name",
            message: "connectionName must exactly match a value returned by list_apps for the active workspace.",
          };
        }
      } catch (error) {
        return {
          status: "error",
          service: input.service,
          action: input.action,
          errorCode: "connection_inventory_unavailable",
          message: error instanceof Error ? error.message : "Connection inventory is unavailable.",
        };
      }
    } else {
      // The Connector API otherwise chooses a connection implicitly. Prefer its
      // active default so an older reauth-required connection cannot shadow it.
      try {
        const apps = asList(await this.request("/v1/apps", context));
        const defaultApp = apps.find((app) => (
          serviceFromApp(app) === input.service
          && isActiveApp(app)
          && isDefaultApp(app)
          && Boolean(connectionNameFromApp(app))
        ));
        connectionName = defaultApp ? connectionNameFromApp(defaultApp) : "";
      } catch {
        // Preserve the previous backend-default behavior when the inventory is unavailable.
      }
    }

    const actionId = `${input.service}.${input.action}`;
    try {
      return await this.request(`/v1/actions/${encodeURIComponent(actionId)}`, context, {
        method: "POST",
        body: JSON.stringify({
          input: input.params ?? {},
          ...(connectionName ? { connectionName } : {}),
        }),
      });
    } catch (error) {
      if (!(error instanceof WantaCloudConnectorError)) throw error;
      const errorCode = errorCodeFromPayload(error.payload);
      if (authBlockingErrorCodes.has(errorCode)) {
        return {
          status: "authorization_required",
          service: input.service,
          action: input.action,
          displayName: input.service,
          authUrl: this.authorizationUrl(input.service),
          errorCode,
          message: error.message,
        };
      }
      return {
        status: "error",
        service: input.service,
        action: input.action,
        ...(errorCode ? { errorCode } : {}),
        message: error.message,
      };
    }
  }

  private async requireContext(): Promise<WantaCloudAgentContext> {
    const context = await this.resolveContext();
    if (!context) throw new Error("OpenConnector 云端尚未登录或没有可用团队。");
    return context;
  }

  private authorizationUrl(service: string): string {
    return `${consoleBaseUrl}/app-connections?provider=${encodeURIComponent(service)}`;
  }

  private async request(
    pathname: string,
    context: WantaCloudAgentContext,
    init: RequestInit = {},
  ): Promise<unknown> {
    const headers = new Headers(init.headers);
    headers.set("accept", "application/json");
    headers.set("authorization", `Bearer ${context.token}`);
    headers.set("x-oo-organization-name", context.teamName);
    if (init.body !== undefined && !headers.has("content-type")) headers.set("content-type", "application/json");
    const response = await this.fetch(`${connectorBaseUrl}${pathname}`, {
      ...init,
      headers,
      signal: init.signal ?? AbortSignal.timeout(15_000),
    });
    const text = await response.text();
    let payload: unknown = null;
    if (text) {
      try { payload = JSON.parse(text); } catch { payload = text; }
    }
    if (!response.ok || (isRecord(payload) && payload.success === false)) {
      throw new WantaCloudConnectorError(
        response.status,
        payload,
        messageFromPayload(payload, `OpenConnector request failed: HTTP ${response.status}`),
      );
    }
    return unwrap(payload);
  }
}
