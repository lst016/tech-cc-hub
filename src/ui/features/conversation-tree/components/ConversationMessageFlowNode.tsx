/*
 * Adapted from Cherry Studio TopicMessageFlowNode.
 * Upstream commit: a934bb0efe040488dc24d77bce664feca1355ab9
 * Adaptation: renders tech-cc-hub's current Session messages without creating Sessions.
 * License: GNU AGPL-3.0-or-later.
 */
import type { PositionedConversationMessageNode } from "../types";

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const statusLabels = {
  pending: "进行中",
  success: "完成",
  error: "异常",
  paused: "已暂停",
} as const;

function shortModelName(model?: string) {
  return model?.trim().split("/").at(-1)?.split(":").at(-1) || "";
}

function formatTime(timestamp?: number) {
  return timestamp && Number.isFinite(timestamp) ? dateFormatter.format(new Date(timestamp)) : "";
}

export function ConversationMessageFlowNode({
  node,
  onSelect,
}: {
  node: PositionedConversationMessageNode;
  onSelect: (originalIndex: number) => void;
}) {
  const roleLabel = node.role === "user" ? "用户" : "助手";
  const modelLabel = shortModelName(node.model);
  const timeLabel = formatTime(node.capturedAt);

  return (
    <button
      type="button"
      className="conversation-message-flow-node"
      data-conversation-message-node="true"
      data-role={node.role}
      data-status={node.status}
      data-active={node.active ? "true" : "false"}
      data-awaiting-input={node.awaitingInput ? "true" : "false"}
      style={{ transform: `translate(${node.x}px, ${node.y}px)` }}
      onClick={() => onSelect(node.originalIndex)}
      aria-current={node.active ? "true" : undefined}
      title={node.text}
    >
      <span className="conversation-message-flow-node__header">
        <strong>{roleLabel}</strong>
        {modelLabel ? <span>{modelLabel}</span> : null}
        {node.active ? <i>当前</i> : null}
      </span>
      <span className="conversation-message-flow-node__content">{node.text}</span>
      <span className="conversation-message-flow-node__footer">
        <span className="conversation-message-flow-node__status">
          <i aria-hidden="true" />
          {node.awaitingInput ? "待输入" : statusLabels[node.status]}
        </span>
        {timeLabel ? <time dateTime={new Date(node.capturedAt!).toISOString()}>{timeLabel}</time> : null}
      </span>
    </button>
  );
}
