const TOOL_SEARCH_NAMES = new Set(["toolsearch", "tool_search", "tool-search"]);

export type ToolBudgetResult = {
  payload: unknown;
  applied: boolean;
  originalToolCount: number;
  retainedToolCount: number;
  maximumTools: number;
  droppedMcpServers: string[];
};

/**
 * 网关可能在模型有机会调用 Claude Code ToolSearch 之前，直接因工具数量超限
 * 拒绝请求。本函数将请求收敛到网关明确返回的上限内，并优先保留能延续当前
 * 任务的工具。
 *
 * 这只是单次请求的工具选择，不是权限控制。工具是否可以执行仍由 Runner 的
 * 原有权限策略决定。
 */
export function applyAnthropicToolBudget(payload: unknown, maximumTools: number): ToolBudgetResult {
  if (!isRecord(payload) || !Array.isArray(payload.tools)) {
    return noBudgetResult(payload, maximumTools);
  }

  const normalizedMaximum = normalizeMaximumTools(maximumTools);
  if (payload.tools.length <= normalizedMaximum) {
    return noBudgetResult(payload, normalizedMaximum, payload.tools.length);
  }

  const latestUserText = extractLatestUserText(payload.messages);
  const usedToolNames = extractUsedToolNames(payload.messages);
  const promptTerms = extractPromptTerms(latestUserText);
  const rankedTools = payload.tools
    .map((tool, index) => ({
      index,
      tool,
      score: scoreTool(tool, usedToolNames, latestUserText, promptTerms),
    }))
    .sort((left, right) => right.score - left.score || left.index - right.index);
  const retainedIndexes = new Set(rankedTools.slice(0, normalizedMaximum).map((entry) => entry.index));
  const retainedTools = payload.tools.filter((_, index) => retainedIndexes.has(index));
  const droppedMcpServers = collectDroppedMcpServers(payload.tools, retainedIndexes);

  return {
    payload: { ...payload, tools: retainedTools },
    applied: true,
    originalToolCount: payload.tools.length,
    retainedToolCount: retainedTools.length,
    maximumTools: normalizedMaximum,
    droppedMcpServers,
  };
}

export function parseGatewayToolArrayMaximum(errorPayload: unknown): number | null {
  const message = readErrorMessage(errorPayload);
  const match = /(?:maximum\s+length|max(?:imum)?\s+(?:array\s+)?length)\s+(\d+)/i.exec(message);
  if (!match) {
    return null;
  }

  const maximum = Number.parseInt(match[1] ?? "", 10);
  return Number.isSafeInteger(maximum) && maximum > 0 ? maximum : null;
}

function noBudgetResult(payload: unknown, maximumTools: number, toolCount = 0): ToolBudgetResult {
  return {
    payload,
    applied: false,
    originalToolCount: toolCount,
    retainedToolCount: toolCount,
    maximumTools: normalizeMaximumTools(maximumTools),
    droppedMcpServers: [],
  };
}

function normalizeMaximumTools(value: number): number {
  return Number.isSafeInteger(value) && value > 0 ? value : 1;
}

function scoreTool(
  tool: unknown,
  usedToolNames: ReadonlySet<string>,
  latestUserText: string,
  promptTerms: readonly string[],
): number {
  if (!isRecord(tool)) {
    // 无法识别的 Provider 内置工具不能被随意裁掉。
    return 1_000_000;
  }

  const name = stringValue(tool.name);
  if (!name) {
    return 1_000_000;
  }

  const normalizedName = name.toLowerCase();
  const mcpServer = getMcpServerName(name);
  let score = 0;

  if (usedToolNames.has(normalizedName)) {
    score += 900_000;
  }
  if (TOOL_SEARCH_NAMES.has(normalizedName)) {
    score += 850_000;
  }
  if (!mcpServer) {
    // Claude Code 内置工具是新任务的基础能力；外部 MCP 工具按相关性竞争
    // 剩余的工具预算。
    score += 800_000;
  }

  const normalizedPrompt = latestUserText.toLowerCase();
  const searchableText = [
    normalizedName,
    mcpServer?.toLowerCase() ?? "",
    stringValue(tool.description).toLowerCase(),
  ].join(" ");

  if (normalizedPrompt.includes(normalizedName)) {
    score += 700_000;
  }
  if (mcpServer && normalizedPrompt.includes(mcpServer.toLowerCase())) {
    score += 600_000;
  }

  for (const term of promptTerms) {
    if (searchableText.includes(term)) {
      score += 1_000;
    }
  }

  return score;
}

function extractLatestUserText(messages: unknown): string {
  if (!Array.isArray(messages)) {
    return "";
  }

  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (isRecord(message) && message.role === "user") {
      return readContentText(message.content);
    }
  }
  return "";
}

function extractUsedToolNames(messages: unknown): Set<string> {
  const names = new Set<string>();
  if (!Array.isArray(messages)) {
    return names;
  }

  for (const message of messages) {
    if (!isRecord(message) || message.role !== "assistant" || !Array.isArray(message.content)) {
      continue;
    }
    for (const block of message.content) {
      if (!isRecord(block) || block.type !== "tool_use") {
        continue;
      }
      const name = stringValue(block.name).toLowerCase();
      if (name) {
        names.add(name);
      }
    }
  }
  return names;
}

function extractPromptTerms(text: string): string[] {
  const normalized = text.toLowerCase();
  const terms = new Set<string>();
  for (const word of normalized.match(/[a-z0-9][a-z0-9_-]{2,}/g) ?? []) {
    terms.add(word);
  }
  for (const run of normalized.match(/[\u3400-\u9fff]{2,}/g) ?? []) {
    for (let index = 0; index < run.length - 1; index += 1) {
      terms.add(run.slice(index, index + 2));
    }
  }
  return [...terms];
}

function collectDroppedMcpServers(tools: readonly unknown[], retainedIndexes: ReadonlySet<number>): string[] {
  const droppedServers = new Set<string>();
  for (const [index, tool] of tools.entries()) {
    if (retainedIndexes.has(index) || !isRecord(tool)) {
      continue;
    }
    const serverName = getMcpServerName(stringValue(tool.name));
    if (serverName) {
      droppedServers.add(serverName);
    }
  }
  return [...droppedServers].sort();
}

function getMcpServerName(toolName: string): string | null {
  const match = /^mcp__(.+?)__/.exec(toolName);
  return match?.[1] ?? null;
}

function readErrorMessage(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (!isRecord(value)) {
    return "";
  }
  const nestedError = isRecord(value.error) ? value.error : null;
  return stringValue(nestedError?.message) || stringValue(value.message) || JSON.stringify(value);
}

function readContentText(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .filter(isRecord)
    .map((block) => stringValue(block.text))
    .filter(Boolean)
    .join("\n");
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
