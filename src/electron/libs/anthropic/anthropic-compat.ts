import {
  logToolSchemaNormalizationIssue,
  normalizeToolJsonSchema,
} from "../tool-schema-normalizer.js";

type AnthropicCompatConfig = {
  provider?: string;
  baseURL: string;
};

export function shouldUseAnthropicCompatProxy(config: AnthropicCompatConfig): boolean {
  if (config.provider === "codex") {
    return false;
  }
  try {
    return new URL(config.baseURL).hostname !== "api.anthropic.com";
  } catch {
    return true;
  }
}

export function sanitizeAnthropicMessagesPayload(payload: unknown): unknown {
  if (!isRecord(payload) || !Array.isArray(payload.messages)) {
    return payload;
  }

  const systemParts = normalizeSystemParts(payload.system);
  const messages: unknown[] = [];

  for (const message of payload.messages) {
    if (!isRecord(message)) {
      continue;
    }

    const role = stringValue(message.role);
    if (role === "system") {
      const text = normalizeContentText(message.content);
      if (text) {
        systemParts.push(text);
      }
      continue;
    }

    if (role !== "user" && role !== "assistant") {
      continue;
    }

    messages.push(message);
  }

  // Third-party Anthropic-compatible gateways generally accept ToolSearch, but
  // do not expand the Anthropic-only `tool_reference` result block into a full
  // schema. Promote only the referenced deferred tools for the next request so
  // the model can actually call the result without flattening every MCP tool.
  const toolSearchReferences = collectToolSearchReferences(messages);
  const materializedMessages = materializeToolSearchReferences(messages, toolSearchReferences.toolUseIds);

  return {
    ...payload,
    ...(systemParts.length > 0 ? { system: systemParts.join("\n\n") } : {}),
    messages: materializedMessages,
    ...(Array.isArray(payload.tools)
      ? { tools: normalizeAnthropicTools(payload.tools, toolSearchReferences.toolNames) }
      : {}),
  };
}

function normalizeAnthropicTools(tools: unknown[], materializedToolNames = new Set<string>()): unknown[] {
  return tools.map((tool, index) => {
    if (!isRecord(tool) || !("input_schema" in tool)) {
      return tool;
    }

    const toolName = stringValue(tool.name) || `<unnamed-tool-${index}>`;
    const normalizedTool = { ...tool };
    if (materializedToolNames.has(toolName)) {
      delete normalizedTool.defer_loading;
    }
    return {
      ...normalizedTool,
      input_schema: normalizeToolJsonSchema(
        tool.input_schema,
        (issue) => logToolSchemaNormalizationIssue(toolName, issue),
      ),
    };
  });
}

function collectToolSearchReferences(messages: readonly unknown[]): {
  toolNames: Set<string>;
  toolUseIds: Set<string>;
} {
  const toolUseIds = new Set<string>();
  for (const message of messages) {
    if (!isRecord(message) || stringValue(message.role) !== "assistant" || !Array.isArray(message.content)) {
      continue;
    }
    for (const block of message.content) {
      if (!isRecord(block) || stringValue(block.type) !== "tool_use" || stringValue(block.name) !== "ToolSearch") {
        continue;
      }
      const toolUseId = stringValue(block.id);
      if (toolUseId) toolUseIds.add(toolUseId);
    }
  }

  const toolNames = new Set<string>();
  for (const message of messages) {
    if (!isRecord(message)) continue;
    collectToolReferenceNames(message.content, toolNames, toolUseIds);
  }
  return { toolNames, toolUseIds };
}

function collectToolReferenceNames(
  content: unknown,
  toolNames: Set<string>,
  toolSearchUseIds: ReadonlySet<string>,
): void {
  if (Array.isArray(content)) {
    for (const item of content) {
      if (!isRecord(item)) continue;
      if (stringValue(item.type) === "tool_reference") {
        addToolReferenceName(item, toolNames);
        continue;
      }
      if (stringValue(item.type) === "tool_result" && toolSearchUseIds.has(stringValue(item.tool_use_id))) {
        collectToolReferenceNames(item.content, toolNames, toolSearchUseIds);
      }
    }
    return;
  }

  if (isRecord(content)) {
    if (stringValue(content.type) === "tool_reference") {
      addToolReferenceName(content, toolNames);
    }
    return;
  }

  if (typeof content !== "string") return;
  try {
    const parsed = JSON.parse(content) as unknown;
    if (isRecord(parsed) && stringValue(parsed.type) === "tool_reference") {
      addToolReferenceName(parsed, toolNames);
    }
  } catch {
    // Ordinary tool output is not JSON and needs no compatibility handling.
  }
}

function addToolReferenceName(reference: Record<string, unknown>, toolNames: Set<string>): void {
  const toolName = stringValue(reference.tool_name);
  if (toolName) toolNames.add(toolName);
}

function materializeToolSearchReferences(messages: readonly unknown[], toolSearchUseIds: ReadonlySet<string>): unknown[] {
  return messages.map((message) => {
    if (!isRecord(message) || !Array.isArray(message.content)) return message;
    const content = message.content.map((block) => {
      if (!isRecord(block)) return block;
      if (stringValue(block.type) === "tool_reference") {
        return toolReferenceAvailabilityText(block);
      }
      if (stringValue(block.type) !== "tool_result" || !toolSearchUseIds.has(stringValue(block.tool_use_id))) {
        return block;
      }
      return {
        ...block,
        content: materializeToolSearchResultContent(block.content),
      };
    });
    return { ...message, content };
  });
}

function materializeToolSearchResultContent(content: unknown): unknown {
  if (Array.isArray(content)) {
    return content.map((item) => (
      isRecord(item) && stringValue(item.type) === "tool_reference"
        ? toolReferenceAvailabilityText(item)
        : item
    ));
  }
  if (!isRecord(content)) {
    if (typeof content !== "string") return content;
    try {
      const parsed = JSON.parse(content) as unknown;
      if (isRecord(parsed) && stringValue(parsed.type) === "tool_reference") {
        return toolReferenceAvailabilityText(parsed).text;
      }
    } catch {
      // Preserve non-JSON ToolSearch output for compatibility.
    }
    return content;
  }
  return stringValue(content.type) === "tool_reference"
    ? toolReferenceAvailabilityText(content)
    : content;
}

function toolReferenceAvailabilityText(reference: Record<string, unknown>): { type: "text"; text: string } {
  const toolName = stringValue(reference.tool_name) || "the requested tool";
  return {
    type: "text",
    text: `ToolSearch loaded ${toolName}. Its complete input schema is available in the current tool list; call it directly now.`,
  };
}

function normalizeSystemParts(system: unknown): string[] {
  if (typeof system === "string") {
    return system.trim() ? [system.trim()] : [];
  }
  if (!Array.isArray(system)) {
    return [];
  }
  return system
    .map((item) => normalizeContentText(item))
    .filter(Boolean);
}

function normalizeContentText(content: unknown): string {
  if (typeof content === "string") {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (isRecord(item) && stringValue(item.type) === "text") return stringValue(item.text);
        return "";
      })
      .filter(Boolean)
      .join("\n");
  }
  if (isRecord(content) && stringValue(content.type) === "text") {
    return stringValue(content.text);
  }
  return "";
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
