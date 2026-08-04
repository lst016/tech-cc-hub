// Adapted from Wanta's team scope + Link runtime identity handling. The
// renderer owns the visible team selector; Agent tools read the same team
// from this process-local context and use the HttpOnly session token directly.
import { getWantaCloudSessionState } from "./wanta-session.js";
import { readOomolSessionCookie } from "./session-cookie.js";

export type WantaCloudAgentContext = {
  teamName: string;
  token: string;
};

let activeTeamName = "";

export function setWantaCloudActiveTeam(teamName: unknown): string {
  activeTeamName = typeof teamName === "string" ? teamName.trim() : "";
  return activeTeamName;
}

export function clearWantaCloudActiveTeam(): void {
  activeTeamName = "";
}

export async function getWantaCloudAgentContext(): Promise<WantaCloudAgentContext | null> {
  const token = await readOomolSessionCookie();
  if (!token) return null;

  if (!activeTeamName) {
    const session = await getWantaCloudSessionState();
    activeTeamName = session.teams[0]?.name ?? "";
  }
  return activeTeamName ? { teamName: activeTeamName, token } : null;
}
