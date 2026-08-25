import type { StreamMessage } from "../../types.js";
import type { ConversationMessageNode, ConversationMessageStatus } from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function summarize(value: string, maxLength = 140): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) return "（无文本内容）";
  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength - 1).trimEnd()}…`
    : normalized;
}

function assistantPreview(message: StreamMessage): { text: string; model?: string } | null {
  if (message.type !== "assistant" || !isRecord(message.message)) return null;
  const envelope = message.message;
  if (envelope.role !== "assistant" || !Array.isArray(envelope.content)) return null;

  const text = envelope.content
    .filter(isRecord)
    .flatMap((block) => block.type === "text" && typeof block.text === "string" ? [block.text] : [])
    .join(" ");
  if (!text.trim()) return null;

  return {
    text: summarize(text),
    model: typeof envelope.model === "string" ? envelope.model : undefined,
  };
}

function messageTimestamp(message: StreamMessage): number | undefined {
  return typeof message.capturedAt === "number" ? message.capturedAt : undefined;
}

export function buildConversationMessageNodes(input: {
  sessionId: string;
  messages: readonly StreamMessage[];
  sessionModel?: string;
  running: boolean;
  error?: string;
  awaitingInput: boolean;
  partialMessage?: string;
}): ConversationMessageNode[] {
  const nodes: ConversationMessageNode[] = [];

  input.messages.forEach((message, originalIndex) => {
    if (message.type === "user_prompt" && typeof message.prompt === "string") {
      nodes.push({
        id: message.historyId?.trim() || `${input.sessionId}:user:${originalIndex}`,
        parentId: nodes.at(-1)?.id,
        role: "user",
        text: summarize(message.prompt),
        model: input.sessionModel,
        status: "success",
        capturedAt: messageTimestamp(message),
        originalIndex,
      });
      return;
    }

    const assistant = assistantPreview(message);
    if (!assistant) return;
    const uuid = "uuid" in message && typeof message.uuid === "string" ? message.uuid : "";
    nodes.push({
      id: uuid || `${input.sessionId}:assistant:${originalIndex}`,
      parentId: nodes.at(-1)?.id,
      role: "assistant",
      text: assistant.text,
      model: assistant.model || input.sessionModel,
      status: "success",
      capturedAt: messageTimestamp(message),
      originalIndex,
    });
  });

  const partial = input.partialMessage?.trim();
  if (input.running && partial) {
    nodes.push({
      id: `${input.sessionId}:assistant:live`,
      parentId: nodes.at(-1)?.id,
      role: "assistant",
      text: summarize(partial),
      model: input.sessionModel,
      status: "pending",
      capturedAt: Date.now(),
      originalIndex: Math.max(0, input.messages.length - 1),
      live: true,
    });
  } else if (nodes.length > 0) {
    const last = nodes[nodes.length - 1]!;
    let status: ConversationMessageStatus = "success";
    if (input.error) status = "error";
    else if (input.running) status = "pending";
    nodes[nodes.length - 1] = {
      ...last,
      status,
      awaitingInput: input.awaitingInput,
    };
  }

  return nodes;
}
