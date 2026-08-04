import type {
  ConnectorCenterResponse,
  ConnectorConnectedApp,
  ConnectorProviderDetail,
  ConnectorProviderSummary,
  ConnectorRuntimeSnapshot,
} from "../../../shared/connector-center-contract.js";

export type ConnectorCenterRuntimeBridge = {
  getSnapshot(): ConnectorRuntimeSnapshot;
  request(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<Response>;
};

export type ConnectorCenterIpcHandle = <Key extends keyof EventPayloadMapping>(
  channel: Key,
  handler: (...args: never[]) => EventPayloadMapping[Key] | Promise<EventPayloadMapping[Key]>,
) => void;

type ConnectInput = {
  service?: string;
  authType?: string;
  values?: Record<string, unknown>;
  connectionName?: string;
  oauthClientConfig?: { clientId?: string; clientSecret?: string; extra?: Record<string, unknown>; secretExtra?: Record<string, unknown> };
};

type DisconnectInput = {
  service?: string;
  connectionName?: string;
};

function ok<T>(data: T, status = 200): ConnectorCenterResponse<T> {
  return { success: true, status, data };
}

function fail(error: unknown, status = 500): ConnectorCenterResponse {
  return { success: false, status, error: error instanceof Error ? error.message : String(error) };
}

async function readResponse<T>(response: Response): Promise<ConnectorCenterResponse<T>> {
  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  if (!response.ok) {
    const record = body && typeof body === "object" ? body as Record<string, unknown> : {};
    const nestedError = record.error && typeof record.error === "object"
      ? record.error as Record<string, unknown>
      : null;
    const errorMessage = typeof record.message === "string"
      ? record.message
      : typeof record.errorCode === "string"
        ? record.errorCode
        : typeof nestedError?.message === "string"
          ? nestedError.message
          : typeof nestedError?.code === "string"
            ? nestedError.code
            : typeof body === "string"
              ? body
              : response.statusText;
    return {
      success: false,
      status: response.status,
      error: errorMessage,
    };
  }
  if (body && typeof body === "object" && (body as Record<string, unknown>).success === true && "data" in (body as Record<string, unknown>)) {
    return ok((body as { data: T }).data, response.status);
  }
  return ok(body as T, response.status);
}

function asService(value: unknown): string {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_-]{0,80}$/i.test(value)) {
    throw new Error("service is required");
  }
  return value;
}

function assertPath(path: string): string {
  if (!path.startsWith("/api/") && !path.startsWith("/v1/")) {
    throw new Error("connector request path is not allowed");
  }
  return path;
}

function normalizeConnectedApp(value: unknown): ConnectorConnectedApp | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const service = typeof record.service === "string" ? record.service : "";
  if (!service) return null;
  const profile = record.profile && typeof record.profile === "object"
    ? record.profile as Record<string, unknown>
    : {};
  const connectionName = typeof record.connectionName === "string" ? record.connectionName : "default";
  const displayName = typeof profile.displayName === "string"
    ? profile.displayName
    : typeof record.displayName === "string"
      ? record.displayName
      : service;
  const accountLabel = typeof profile.accountId === "string"
    ? profile.accountId
    : displayName;
  const grantedScopes = Array.isArray(profile.grantedScopes)
    ? profile.grantedScopes.filter((scope): scope is string => typeof scope === "string")
    : [];
  return {
    id: typeof record.id === "string" ? record.id : `${service}:${connectionName}`,
    service,
    status: record.configured === false ? "disconnected" : "active",
    alias: connectionName,
    authType: typeof record.authType === "string" ? record.authType : "unknown",
    displayName,
    accountLabel,
    isDefault: record.default === true,
    scopes: grantedScopes,
  };
}

export function registerConnectorCenterIpc(
  ipcMainHandle: ConnectorCenterIpcHandle,
  runtime: ConnectorCenterRuntimeBridge,
): void {
  ipcMainHandle("connector-center:runtime", () => ok(runtime.getSnapshot()));

  ipcMainHandle("connector-center:list-providers", async () => {
    try {
      return await readResponse<ConnectorProviderSummary[]>(await runtime.request("/v1/providers"));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMainHandle("connector-center:get-provider", async (_event: unknown, service: unknown) => {
    try {
      return await readResponse<ConnectorProviderDetail>(await runtime.request(`/api/providers/${encodeURIComponent(asService(service))}`));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMainHandle("connector-center:list-apps", async () => {
    try {
      const response = await readResponse<unknown[]>(await runtime.request("/api/connections"));
      if (!response.success) return response;
      return ok((response.data ?? []).map(normalizeConnectedApp).filter((app): app is ConnectorConnectedApp => app !== null), response.status);
    } catch (error) {
      return fail(error);
    }
  });

  ipcMainHandle("connector-center:list-actions", async (_event: unknown, service: unknown) => {
    try {
      const query = service ? `?service=${encodeURIComponent(asService(service))}` : "";
      return await readResponse<unknown[]>(await runtime.request(`/v1/actions${query}`));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMainHandle("connector-center:search-actions", async (_event: unknown, input: { query?: unknown; service?: unknown }) => {
    try {
      const query = typeof input?.query === "string" ? input.query.trim() : "";
      if (!query) throw new Error("query is required");
      const service = input?.service ? `&service=${encodeURIComponent(asService(input.service))}` : "";
      return await readResponse<unknown[]>(await runtime.request(`/v1/actions/search?q=${encodeURIComponent(query)}${service}`));
    } catch (error) {
      return fail(error, 400);
    }
  });

  ipcMainHandle("connector-center:list-runs", async (_event: unknown, service: unknown) => {
    try {
      const query = service ? `?service=${encodeURIComponent(asService(service))}&limit=20` : "?limit=20";
      return await readResponse<unknown>(await runtime.request(`/api/runs${query}`));
    } catch (error) {
      return fail(error);
    }
  });

  ipcMainHandle("connector-center:connect", async (_event: unknown, input: ConnectInput) => {
    try {
      const service = asService(input?.service);
      const authType = typeof input?.authType === "string" ? input.authType : "";
      if (authType === "oauth2") {
        if (input?.oauthClientConfig) {
          const configResponse = await runtime.request(`/api/oauth/configs/${encodeURIComponent(service)}`, {
            method: "PUT",
            body: JSON.stringify(input.oauthClientConfig),
          });
          const configResult = await readResponse(configResponse);
          if (!configResult.success) return configResult;
        }
        return await readResponse<unknown>(await runtime.request("/api/oauth/authorizations", {
          method: "POST",
          body: JSON.stringify({ service, ...(input?.connectionName ? { connectionName: input.connectionName } : {}) }),
        }));
      }
      const body = JSON.stringify({
        authType,
        values: input?.values ?? {},
        ...(input?.connectionName ? { connectionName: input.connectionName } : {}),
      });
      return await readResponse<unknown>(await runtime.request(`/api/connections/${encodeURIComponent(service)}`, {
        method: "PUT",
        body,
      }));
    } catch (error) {
      return fail(error, 400);
    }
  });

  ipcMainHandle("connector-center:disconnect", async (_event: unknown, input: DisconnectInput) => {
    try {
      const service = asService(input?.service);
      return await readResponse<unknown>(await runtime.request(`/api/connections/${encodeURIComponent(service)}`, {
        method: "DELETE",
        body: JSON.stringify(input?.connectionName ? { connectionName: input.connectionName } : {}),
      }));
    } catch (error) {
      return fail(error, 400);
    }
  });

  // Generic read-only proxy used by the Agent discovery bridge. It is kept
  // separate from mutation handlers so the renderer cannot target arbitrary
  // hosts or paths.
  ipcMainHandle("connector-center:request", async (_event: unknown, input: { path?: unknown }) => {
    try {
      const path = assertPath(typeof input?.path === "string" ? input.path : "");
      return await readResponse(await runtime.request(path));
    } catch (error) {
      return fail(error, 400);
    }
  });
}
