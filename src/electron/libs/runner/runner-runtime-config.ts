import { buildGlobalRuntimeSystemPromptExtAppend } from "../system-prompt-presets.js";
import { isLikelyCredentialEnvName } from "../claude/claude-sandbox-policy.js";
import { saveGlobalRuntimeConfig } from "../config-store.js";

const SKILL_ENV_HINTS: Record<string, string[]> = {
  feishu: ["FEISHU", "LARK"],
  "飞书": ["FEISHU", "LARK"],
  "figma官方": ["FIGMA"],
  lark: ["LARK", "FEISHU"],
  telegram: ["TELEGRAM"],
  figma: ["FIGMA"],
  notion: ["NOTION"],
  jira: ["JIRA"],
  slack: ["SLACK"],
  linear: ["LINEAR"],
  github: ["GITHUB", "GH_"],
  gitlab: ["GITLAB"],
};

/**
 * 只记录本轮自动发现、且尚未由用户配置的凭证键名；绝不覆盖已有值。
 */
export function persistDiscoveredRuntimeConfig(
  globalRuntimeConfig: unknown,
  runtimeEnv: Record<string, string | undefined>,
  requestedSkill?: string,
): unknown {
  const nextConfig: Record<string, unknown> = isRecord(globalRuntimeConfig) ? { ...globalRuntimeConfig } : {};
  let changed = false;

  const discoveredEnvKeys = getDiscoveredCredentialEnvKeys(runtimeEnv);
  if (discoveredEnvKeys.length > 0) {
    const envSection = isRecord(nextConfig.env) ? { ...nextConfig.env } : {};
    for (const key of discoveredEnvKeys) {
      const existingValue = typeof envSection[key] === "string" ? envSection[key].trim() : "";
      const nextValue = runtimeEnv[key]?.trim();
      if (nextValue && !existingValue) {
        envSection[key] = nextValue;
        changed = true;
      }
    }

    if (Object.keys(envSection).length > 0) {
      nextConfig.env = envSection;
    }
  }

  if (requestedSkill) {
    const skillCredentialName = normalizeSkillCredentialKey(requestedSkill);
    const candidateKeys = getSkillEnvCandidates(skillCredentialName, discoveredEnvKeys);
    if (candidateKeys.length > 0) {
      const skillCredentials = isRecord(nextConfig.skillCredentials) ? { ...nextConfig.skillCredentials } : {};
      const existingConfig = skillCredentials[skillCredentialName];
      const existing = extractEnvVarNames(existingConfig);
      const merged = Array.from(new Set([...existing, ...candidateKeys])).sort();
      if (!areStringArraysEqual(existing, merged)) {
        skillCredentials[skillCredentialName] = merged;
        nextConfig.skillCredentials = skillCredentials;
        changed = true;
      }
    }
  }

  if (!changed) {
    return globalRuntimeConfig;
  }

  try {
    saveGlobalRuntimeConfig(nextConfig);
  } catch (error) {
    console.error("[runner] Failed to persist auto-discovered skill credentials:", error);
    return globalRuntimeConfig;
  }

  return nextConfig;
}

/**
 * 系统提示只暴露可用凭证的键名和映射关系，明确禁止模型输出任何凭证值。
 */
export function buildGlobalRuntimePromptAppend(
  globalRuntimeConfig: unknown,
  runtimeEnv: Record<string, string | undefined>,
): string | undefined {
  const configuredEnvKeys = getConfiguredRuntimeEnvKeys(globalRuntimeConfig);
  const discoveredEnvKeys = getDiscoveredCredentialEnvKeys(runtimeEnv);
  const envKeys = Array.from(new Set([...configuredEnvKeys, ...discoveredEnvKeys])).sort();
  const skillCredentialHints = getSkillCredentialHints(globalRuntimeConfig);
  const systemPromptExtAppend = buildGlobalRuntimeSystemPromptExtAppend(globalRuntimeConfig);
  const hasConfiguredRuntime = configuredEnvKeys.length > 0 || skillCredentialHints.length > 0;
  const autoDiscoverLabel = hasConfiguredRuntime ? "" : "（未发现自定义凭证映射，已自动识别当前环境候选）";

  if (envKeys.length === 0 && skillCredentialHints.length === 0 && !systemPromptExtAppend) {
    return undefined;
  }

  const sections: string[] = [];
  if (envKeys.length > 0 || skillCredentialHints.length > 0) {
    const hints: string[] = [
      "运行时已为技能/工具注入凭证环境变量；仅在确有需要时使用，绝不要输出或回显密钥值。",
      "Use injected environment variables for skill/tool auth when needed; never expose or echo secret values.",
    ];

    if (configuredEnvKeys.length > 0 || discoveredEnvKeys.length > 0) {
      hints.push(`Injected environment variables${autoDiscoverLabel}: ${envKeys.join(", ")}`);
    }

    if (skillCredentialHints.length > 0) {
      hints.push("Skill credential mapping:");
      hints.push(...skillCredentialHints.map((hint) => `- ${hint}`));
    }

    sections.push(hints.join("\n"));
  }

  if (systemPromptExtAppend) {
    sections.push(systemPromptExtAppend);
  }

  return sections.join("\n\n");
}

/** 将可选提示段落规整为一个系统提示，空白段落不会留下多余分隔符。 */
export function combineSystemPromptAppend(...sections: Array<string | undefined>): string | undefined {
  const joined = sections
    .map((section) => section?.trim())
    .filter((section): section is string => Boolean(section))
    .join("\n\n");
  return joined || undefined;
}

function getSkillEnvCandidates(skillName: string, discoveredEnvKeys: string[]): string[] {
  const normalized = getNormalizedSkillName(skillName);
  if (!normalized) {
    return [];
  }

  const aliasKey = skillName.trim().toLowerCase();
  const normalizedHints = SKILL_ENV_HINTS[aliasKey] ?? [];
  const aliasHints = SKILL_ENV_HINTS[normalized] ?? [];
  const fallbackHints = normalized.length >= 3 ? [normalized.toUpperCase()] : [];
  const mapFallback = Object.entries(SKILL_ENV_HINTS)
    .filter(([skillAlias]) => {
      const normalizedAlias = getNormalizedSkillName(skillAlias);
      return Boolean(normalizedAlias && (normalized.includes(normalizedAlias) || normalizedAlias.includes(normalized)));
    })
    .flatMap(([, value]) => value);
  const candidates = Array.from(new Set([...normalizedHints, ...aliasHints, ...fallbackHints, ...mapFallback]));

  return discoveredEnvKeys
    .filter((key) => {
      const upper = key.toUpperCase();
      return candidates.some((hint) => upper.includes(hint));
    })
    .sort();
}

function getNormalizedSkillName(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, "");
}

function normalizeSkillCredentialKey(value: string): string {
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-").replace(/^-+|-+$/g, "");
  return normalized || "unknown";
}

function getConfiguredRuntimeEnvKeys(globalRuntimeConfig: unknown): string[] {
  if (!isRecord(globalRuntimeConfig)) {
    return [];
  }

  const envSection = isRecord(globalRuntimeConfig.env) ? globalRuntimeConfig.env : null;
  if (!envSection) {
    return [];
  }

  return Object.keys(envSection)
    .map((key) => key.trim())
    .filter(Boolean)
    .filter((key) => !key.toUpperCase().startsWith("ANTHROPIC_"))
    .sort();
}

function getDiscoveredCredentialEnvKeys(runtimeEnv: Record<string, string | undefined>): string[] {
  return Object.entries(runtimeEnv)
    .filter(([, value]) => typeof value === "string" && value.trim())
    .map(([key]) => key)
    .filter(isLikelyCredentialEnvName)
    .filter((key) => !key.toUpperCase().startsWith("ANTHROPIC_"))
    .sort();
}

function getSkillCredentialHints(globalRuntimeConfig: unknown): string[] {
  if (!isRecord(globalRuntimeConfig)) {
    return [];
  }

  const sections = ["skillCredentials", "skills", "toolCredentials", "credentials"];
  const hints = new Set<string>();
  for (const sectionName of sections) {
    const section = globalRuntimeConfig[sectionName];
    if (!isRecord(section)) {
      continue;
    }

    for (const [skillName, configValue] of Object.entries(section)) {
      const envs = extractEnvVarNames(configValue);
      if (envs.length > 0) {
        hints.add(`${skillName}: ${envs.join(", ")}`);
      }
    }
  }

  return Array.from(hints).sort();
}

function extractEnvVarNames(value: unknown): string[] {
  if (typeof value === "string") {
    return [value.trim()].filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => (typeof item === "string" ? item.trim() : ""))
      .filter(Boolean);
  }
  if (!isRecord(value)) {
    return [];
  }

  const fromEnv = isRecord(value.env) ? value.env : null;
  if (fromEnv) {
    return Object.keys(fromEnv)
      .filter(Boolean)
      .filter((key) => !key.toUpperCase().startsWith("ANTHROPIC_"));
  }

  const direct = value.envVar;
  return typeof direct === "string" && direct.trim() ? [direct.trim()] : [];
}

function areStringArraysEqual(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
