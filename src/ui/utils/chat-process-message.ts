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

function hasInlineInteractionMarker(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasInlineInteractionMarker);
  if (typeof value === "string") return /"ui"\s*:\s*"[a-z][a-z0-9-]*"/i.test(value);
  if (!isRecord(value)) return false;
  if (typeof value.ui === "string" && /^[a-z][a-z0-9-]*$/i.test(value.ui)) return true;
  if (value.type === "text" && typeof value.text === "string") return hasInlineInteractionMarker(value.text);
  return [value.content, value.structuredContent, value.result].some(hasInlineInteractionMarker);
}

function isInlineInteractionResult(item: Record<string, unknown>): boolean {
  return item.type === "tool_result" && hasInlineInteractionMarker(item.content);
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
    const structuredResult = (message as { tool_use_result?: unknown }).tool_use_result;
    return contentItems.every((item) => isRecord(item) && item.type === "tool_result")
      && !hasInlineInteractionMarker(structuredResult)
      && !contentItems.some((item) => isRecord(item) && isInlineInteractionResult(item));
  }

  return false;
}
