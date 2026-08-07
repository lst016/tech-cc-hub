import {
  fetchBokeEnableGroups,
  type ModelDeploymentKind,
} from "../../../shared/models/model-deployment-kind.js";

type EnableGroupsMap = Record<string, string[]>;

type EnableGroupsIpcResult = {
  success?: boolean;
  groups?: EnableGroupsMap;
  error?: string;
};

let cachedGroups: EnableGroupsMap | null = null;
let inflight: Promise<EnableGroupsMap> | null = null;

/**
 * 门户 /newapi/api/pricing 没有返回 CORS 头，渲染进程 fetch 会被浏览器拦截，
 * 所以优先走主进程 IPC；只有在没有 Electron 桥（纯浏览器调试）时才退回直连。
 */
export async function loadBokeEnableGroups(): Promise<EnableGroupsMap> {
  if (cachedGroups) return cachedGroups;
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const groups = await requestEnableGroups();
      cachedGroups = groups;
      return groups;
    } catch (error) {
      console.warn("[model-deployment] failed to load Boke enable_groups:", error);
      return cachedGroups ?? {};
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

export function clearBokeEnableGroupsCache(): void {
  cachedGroups = null;
}

export type { ModelDeploymentKind };

async function requestEnableGroups(): Promise<EnableGroupsMap> {
  const bridge = (window as typeof window & {
    electron?: { invoke?: (channel: string, ...args: unknown[]) => Promise<unknown> };
  }).electron;

  if (typeof bridge?.invoke === "function") {
    const result = await bridge.invoke("boke:fetch-enable-groups") as EnableGroupsIpcResult | undefined;
    if (result?.success && result.groups) return result.groups;
    if (result?.error) throw new Error(result.error);
    return {};
  }

  return await fetchBokeEnableGroups();
}
