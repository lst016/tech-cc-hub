/**
 * Renderer-safe contract for the embedded OpenConnector center.
 *
 * Secrets never cross this boundary. The main process owns the sidecar token
 * and proxies only the JSON response required by the center UI.
 */

export type ConnectorRuntimeState = "stopped" | "starting" | "ready" | "error";

export type ConnectorRuntimeSnapshot = {
  state: ConnectorRuntimeState;
  baseUrl: string | null;
  pid: number | null;
  startedAt: number | null;
  checkedAt: number | null;
  error: string | null;
};

export type ConnectorProviderSummary = {
  service: string;
  displayName: string;
  iconUrl: string | null;
  homepageUrl: string | null;
  categories: Array<{ id: string; displayName: string }>;
  authTypes: string[];
};

export type ConnectorCredentialField = {
  key: string;
  label: string;
  inputType: "text" | "password" | "textarea" | "json";
  required: boolean;
  secret: boolean;
  placeholder?: string;
  description?: string;
  location?: "extra" | "secretExtra";
  defaultValue?: string;
};

export type ConnectorProviderAuth = {
  type: string;
  label?: string;
  placeholder?: string;
  description?: string;
  fields?: ConnectorCredentialField[];
  extraFields?: ConnectorCredentialField[];
  clientConfigFields?: ConnectorCredentialField[];
  scopes?: string[];
};

export type ConnectorProviderDetail = ConnectorProviderSummary & {
  description?: string;
  auth: ConnectorProviderAuth[];
  actions: Array<{
    id: string;
    name: string;
    description: string;
    requiredScopes?: string[];
    inputSchema?: Record<string, unknown>;
  }>;
};

export type ConnectorConnectedApp = {
  id: string;
  service: string;
  status: "active" | "disconnected";
  alias: string;
  authType: string;
  displayName: string;
  accountLabel: string;
  isDefault: boolean;
  scopes: string[];
};

export type ConnectorCenterSnapshot = {
  runtime: ConnectorRuntimeSnapshot;
  providers: ConnectorProviderSummary[];
  apps: ConnectorConnectedApp[];
};

export type ConnectorCenterResponse<T = unknown> = {
  success: boolean;
  status: number;
  data?: T;
  error?: string;
};
