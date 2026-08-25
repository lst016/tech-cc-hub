/*
 * Adapted from Cherry Studio TopicBranchPanel.
 * Upstream commit: a934bb0efe040488dc24d77bce664feca1355ab9
 * Adaptation: the data source is the currently opened tech-cc-hub task's messages.
 * License: GNU AGPL-3.0-or-later.
 */
import { useMemo } from "react";
import type { SessionView } from "../../../store/useAppStore";
import { buildConversationMessageFlowLayout } from "../layout";
import { buildConversationMessageNodes } from "../message-flow";
import { ConversationMessageFlowCanvas } from "./ConversationMessageFlowCanvas";
import "../styles.css";

export function ConversationMessageFlowPanel({
  session,
  partialMessage,
  onSelectMessage,
}: {
  session: SessionView;
  partialMessage: string;
  onSelectMessage: (originalIndex: number) => void;
}) {
  const nodes = useMemo(() => buildConversationMessageNodes({
    sessionId: session.id,
    messages: session.messages,
    sessionModel: session.model,
    running: session.status === "running",
    error: session.error,
    awaitingInput: session.permissionRequests.length > 0,
    partialMessage,
  }), [partialMessage, session.error, session.id, session.messages, session.model, session.permissionRequests.length, session.status]);
  const layout = useMemo(() => buildConversationMessageFlowLayout(nodes), [nodes]);

  return (
    <section className="conversation-message-flow-panel" data-testid="conversation-message-flow-panel">
      <header className="conversation-message-flow-panel__header">
        <h2>分支管理</h2>
      </header>
      <div className="conversation-message-flow-panel__summary">
        <span title={session.title}>{session.title || "当前任务"}</span>
        <i>·</i>
        <span>{layout.branchCount} 分支</span>
        <i>·</i>
        <span>{layout.nodes.length} 节点</span>
      </div>
      <div className="conversation-message-flow-panel__body">
        {nodes.length > 0 ? (
          <ConversationMessageFlowCanvas
            layout={layout}
            focusKey={session.id}
            onSelectMessage={onSelectMessage}
          />
        ) : (
          <div className="conversation-message-flow-panel__empty">
            当前任务还没有可显示的用户或助手消息
          </div>
        )}
      </div>
    </section>
  );
}
