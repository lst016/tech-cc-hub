import { apiBaseUrl, teamControlBaseUrl } from "./domain.js";
import { readOomolSessionCookie } from "./session-cookie.js";

export type WantaCloudSessionState = {
  authenticated: boolean;
  profile?: {
    id?: string;
    name?: string;
    email?: string;
    username?: string;
    avatarUrl?: string;
  };
  teams: Array<{ name: string; id?: string }>;
  error?: string;
};

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

async function fetchJson(baseUrl: string, pathname: string, token: string): Promise<unknown> {
  const response = await fetch(`${baseUrl}${pathname}`, {
    headers: {
      accept: "application/json",
      cookie: `oomol-token=${token}`,
    },
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`OpenConnector request failed: HTTP ${response.status}`);
  return await response.json();
}

export async function getWantaCloudSessionState(): Promise<WantaCloudSessionState> {
  const token = await readOomolSessionCookie();
  if (!token) {
    return { authenticated: false, teams: [] };
  }

  try {
    // Copied from Wanta's teams-client.ts: created and joined teams live on
    // org-control, not api.oomol.com.
    const [profilePayload, createdPayload, joinedPayload] = await Promise.all([
      fetchJson(apiBaseUrl, "/v1/users/profile", token),
      fetchJson(teamControlBaseUrl, "/v1/teams", token),
      fetchJson(teamControlBaseUrl, "/v1/me/teams", token),
    ]);
    const profile = profilePayload && typeof profilePayload === "object"
      ? profilePayload as Record<string, unknown>
      : {};
    const rawTeams = [createdPayload, joinedPayload].flatMap((payload) => {
      const value = payload && typeof payload === "object" ? (payload as { teams?: unknown }).teams : [];
      return Array.isArray(value) ? value : [];
    });
    const teams = Array.from(new Map(rawTeams.flatMap((item) => {
        if (!item || typeof item !== "object") return [];
        const team = item as Record<string, unknown>;
        const name = asString(team.name);
        const id = asString(team.id);
        return name ? [[id || name, { name, ...(id ? { id } : {}) }] as const] : [];
      })).values());
    return {
      authenticated: Boolean(asString(profile.uid) || asString(profile.email) || asString(profile.username)),
      profile: {
        id: asString(profile.uid),
        name: asString(profile.nickname) ?? asString(profile.displayname) ?? asString(profile.username) ?? asString(profile.email),
        email: asString(profile.email),
        username: asString(profile.username),
        avatarUrl: asString(profile.avatar_url) ?? asString(profile.avatarUrl) ?? asString(profile.picture),
      },
      teams,
    };
  } catch (error) {
    return {
      authenticated: true,
      teams: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
