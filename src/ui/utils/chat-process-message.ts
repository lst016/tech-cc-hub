import { parseDatasetConfigLaunch } from "../../shared/backend-config.js";
import type { StreamMessage } from "../types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getMessageContentItems(message: StreamMessage): unknown[] {
  const envelope = message as { message?: unknown };
  if (!isRecord(envelope.message)) return [];
  const content = envelope.message.content;
  return Array.isArray(content) ? content : content ? [content] : [];
}

function isInlineInteractionResult(item: Record<string, unknown>): boolean {
  return item.type === "tool_result" && parseDatasetConfigLaunch(item.content) !== null;
}

export function isProcessMessage(message: StreamMessage): boolean {
  if (!isRecord(message)) return false;
  const contentItems = getMessageContentItems(message);
  if (contentItems.length === 0) return false;

  if (message.type === "assistant") {
    return contentItems.every((item) => (
      isRecord(item)
      && item.type === "tool_use"
      && item.name !== "AskUserQuestion"
    ));
  }

  if (message.type === "user") {
    return contentItems.every((item) => isRecord(item) && item.type === "tool_result")
      && !contentItems.some((item) => isRecord(item) && isInlineInteractionResult(item));
  }

  return false;
}
