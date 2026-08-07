import { BOKE_GATEWAY_HOSTNAME } from "./model-provider-routing.js";

export type ModelDeploymentKind = "enterprise" | "external";

/** 门户 usable_group.local / outer 对应的筛选文案 */
export const MODEL_DEPLOYMENT_KIND_FILTER_LABELS: Record<ModelDeploymentKind, string> = {
  enterprise: "企业自建模型",
  external: "外部通用模型",
};

/** 选择器行内标签：企业自建 → 数据安全，外部通用 → 外部 */
export const MODEL_DEPLOYMENT_KIND_TAG_LABELS: Record<ModelDeploymentKind, string> = {
  enterprise: "数据安全",
  external: "外部",
};

export const MODEL_DEPLOYMENT_KIND_OPTIONS: ModelDeploymentKind[] = ["enterprise", "external"];

export const BOKE_PRICING_URL = `https://${BOKE_GATEWAY_HOSTNAME}/newapi/api/pricing`;

/**
 * 波克模型广场用 enable_groups 区分部署方式：
 * - local → 企业自建模型
 * - outer → 外部通用模型
 * 见 https://ai.pocketcity.com/models 的 usable_group 映射。
 */
export function resolveModelDeploymentKind(
  enableGroups?: readonly string[] | null,
): ModelDeploymentKind {
  const groups = (enableGroups ?? [])
    .map((group) => group.trim().toLowerCase())
    .filter(Boolean);
  if (groups.includes("local")) return "enterprise";
  return "external";
}

export function normalizeEnableGroups(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const groups = Array.from(new Set(
    value
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim())
      .filter(Boolean),
  ));
  return groups.length > 0 ? groups : undefined;
}

/**
 * 只按模型名精确匹配。
 * 网关会同时纳管仅大小写不同的部署（如 glm-5.2-fp8 与 GLM-5.2-FP8），
 * 定价目录里也只有后者是 local；小写别名会把企业标签错贴到前者上。
 */
export function lookupEnableGroups(
  modelName: string,
  groupsByModel: Map<string, string[]> | Record<string, string[]>,
): string[] | undefined {
  const name = modelName.trim();
  if (!name) return undefined;
  return groupsByModel instanceof Map ? groupsByModel.get(name) : groupsByModel[name];
}

export function parseEnableGroupsFromPricingPayload(payload: unknown): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  const data = (payload as { data?: unknown } | null | undefined)?.data;
  if (!Array.isArray(data)) return map;

  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.model_name === "string"
      ? record.model_name.trim()
      : typeof record.id === "string"
        ? record.id.trim()
        : "";
    if (!name) continue;
    const groups = normalizeEnableGroups(record.enable_groups ?? record.enableGroups);
    if (!groups) continue;
    map[name] = groups;
  }

  return map;
}

/**
 * 门户定价接口没有 CORS 头，渲染进程直接请求会被拦截，只能在主进程侧调用。
 */
export async function fetchBokeEnableGroups(
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, string[]>> {
  const response = await fetchImpl(BOKE_PRICING_URL);
  if (!response.ok) {
    throw new Error(`Boke pricing request failed: ${response.status}`);
  }
  return parseEnableGroupsFromPricingPayload(await response.json());
}

export function enrichModelsWithBokeEnableGroups<T extends { name: string; enableGroups?: string[] }>(
  models: readonly T[],
  groupsByModel: Map<string, string[]> | Record<string, string[]>,
): T[] {
  return models.map((model) => {
    if (model.enableGroups?.length) return model;
    const groups = lookupEnableGroups(model.name, groupsByModel);
    return groups ? { ...model, enableGroups: groups } : model;
  });
}
