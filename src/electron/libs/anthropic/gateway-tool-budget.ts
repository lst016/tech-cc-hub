const TOOL_SEARCH_NAMES = new Set(["toolsearch", "tool_search", "tool-search"]);
const BROWSER_TOOL_PREFIX = "mcp__tech-cc-hub-browser__";
const BROWSER_WORKING_SET_SCORE = 840_000;

/**
 * Once a turn has started using BrowserView, these are the tools needed to
 * complete a normal inspect -> interact -> verify loop without repeatedly
 * falling back to ToolSearch. The visual evidence trio deliberately lives in
 * the same working set: DOM/text alone cannot prove a rendered state.
 */
export const BROWSER_WORKING_SET_TOOL_NAMES = [
  "mcp__tech-cc-hub-browser__browser_open_page",
  "mcp__tech-cc-hub-browser__browser_get_state",
  "mcp__tech-cc-hub-browser__browser_navigate",
  "mcp__tech-cc-hub-browser__browser_snapshot_interactive",
  "mcp__tech-cc-hub-browser__browser_extract_page",
  "mcp__tech-cc-hub-browser__browser_query_nodes",
  "mcp__tech-cc-hub-browser__browser_get_element",
  "mcp__tech-cc-hub-browser__browser_get_dom_stats",
  "mcp__tech-cc-hub-browser__browser_click_element",
  "mcp__tech-cc-hub-browser__browser_dblclick_element",
  "mcp__tech-cc-hub-browser__browser_fill_element",
  "mcp__tech-cc-hub-browser__browser_select_element",
  "mcp__tech-cc-hub-browser__browser_check_element",
  "mcp__tech-cc-hub-browser__browser_uncheck_element",
  "mcp__tech-cc-hub-browser__browser_press_key",
  "mcp__tech-cc-hub-browser__browser_scroll_into_view",
  "mcp__tech-cc-hub-browser__browser_scroll_page",
  "mcp__tech-cc-hub-browser__browser_wait_for",
  "mcp__tech-cc-hub-browser__browser_fetch_logs",
  "mcp__tech-cc-hub-browser__browser_console_logs",
  "mcp__tech-cc-hub-browser__browser_http_request",
  "mcp__tech-cc-hub-browser__browser_capture_visible",
  "mcp__tech-cc-hub-design__design_capture_current_view",
  "mcp__tech-cc-hub-design__design_inspect_image",
  "mcp__tech-cc-hub-design__design_compare_current_view",
] as const;

const BROWSER_WORKING_SET_TOOL_NAME_SET = new Set<string>(BROWSER_WORKING_SET_TOOL_NAMES);

export type ToolBudgetResult = {
  payload: unknown;
  applied: boolean;
  originalToolCount: number;
  retainedToolCount: number;
  maximumTools: number;
  droppedMcpServers: string[];
  browserWorkingSetActive: boolean;
  materializedToolNames: string[];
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
  const latestUserText = extractLatestUserText(payload.messages);
  const usedToolNames = extractUsedToolNames(payload.messages);
  const browserWorkingSetActive = hasBrowserWorkingSetActivity(usedToolNames);
  const { tools: materializedTools, materializedToolNames } = browserWorkingSetActive
    ? materializeWorkingSetTools(payload.tools)
    : { tools: payload.tools, materializedToolNames: [] };
  const payloadWithWorkingSet = materializedTools === payload.tools
    ? payload
    : { ...payload, tools: materializedTools };

  if (materializedTools.length <= normalizedMaximum) {
    return noBudgetResult(
      payloadWithWorkingSet,
      normalizedMaximum,
      materializedTools.length,
      browserWorkingSetActive,
      materializedToolNames,
    );
  }

  const promptTerms = extractPromptTerms(latestUserText);
  const rankedTools = materializedTools
    .map((tool, index) => ({
      index,
      tool,
      score: scoreTool(tool, usedToolNames, latestUserText, promptTerms, browserWorkingSetActive),
    }))
    .sort((left, right) => right.score - left.score || left.index - right.index);
  const retainedIndexes = new Set(rankedTools.slice(0, normalizedMaximum).map((entry) => entry.index));
  const retainedTools = materializedTools.filter((_, index) => retainedIndexes.has(index));
  const droppedMcpServers = collectDroppedMcpServers(materializedTools, retainedIndexes);

  return {
    payload: { ...payload, tools: retainedTools },
    applied: true,
    originalToolCount: materializedTools.length,
    retainedToolCount: retainedTools.length,
    maximumTools: normalizedMaximum,
    droppedMcpServers,
    browserWorkingSetActive,
    materializedToolNames,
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

function noBudgetResult(
  payload: unknown,
  maximumTools: number,
  toolCount = 0,
  browserWorkingSetActive = false,
  materializedToolNames: string[] = [],
): ToolBudgetResult {
  return {
    payload,
    applied: materializedToolNames.length > 0,
    originalToolCount: toolCount,
    retainedToolCount: toolCount,
    maximumTools: normalizeMaximumTools(maximumTools),
    droppedMcpServers: [],
    browserWorkingSetActive,
    materializedToolNames,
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
  browserWorkingSetActive: boolean,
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
  if (browserWorkingSetActive && BROWSER_WORKING_SET_TOOL_NAME_SET.has(normalizedName)) {
    score += BROWSER_WORKING_SET_SCORE;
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

function hasBrowserWorkingSetActivity(usedToolNames: ReadonlySet<string>): boolean {
  for (const toolName of usedToolNames) {
    if (toolName.startsWith(BROWSER_TOOL_PREFIX)) {
      return true;
    }
  }
  return false;
}

function materializeWorkingSetTools(tools: readonly unknown[]): {
  tools: readonly unknown[];
  materializedToolNames: string[];
} {
  const materializedToolNames: string[] = [];
  let changed = false;
  const nextTools = tools.map((tool) => {
    if (!isRecord(tool)) {
      return tool;
    }

    const toolName = stringValue(tool.name).toLowerCase();
    if (!BROWSER_WORKING_SET_TOOL_NAME_SET.has(toolName) || !("defer_loading" in tool)) {
      return tool;
    }

    const nextTool = { ...tool };
    delete nextTool.defer_loading;
    materializedToolNames.push(toolName);
    changed = true;
    return nextTool;
  });

  return { tools: changed ? nextTools : tools, materializedToolNames };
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
