/*
 * 聊天消息渲染约定
 * 1. App 负责会话状态、事件与导航；本组件只将已经整理好的 renderEntries 渲染为聊天内容。
 * 2. 相邻同角色消息按组渲染，过程消息、工作流 Agent 和文件变更使用独立卡片，
 *    以保持聊天正文与执行过程的视觉边界。
 * 3. 已完成轮次可收起中间过程，但始终保留用户提问和最终报告，避免丢失对话上下文。
 * 4. 流式 partial 消息独立于正式 MessageCard 呈现，并复用正式消息的 Markdown 渲染器；
 *    已闭合段落和围栏代码块会冻结为稳定 Markdown 片段，只有末尾未闭合内容继续随 SSE 更新。
 *    因此复杂代码块不会因后续文本到达反复卸载、挂载或丢失 hover 状态。
 * 5. 权限请求只在 AskUserQuestion 工具对应的正式消息卡片中显示，其他工具请求继续交由执行过程展示。
 */
import { lazy, Suspense, useMemo } from "react";
import type { PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import MDContent from "../../render/markdown";
import { ChevronDown } from "lucide-react";
import type { PermissionRequestPayload, PromptAttachment, StreamMessage } from "../../types";
import type { TurnFileChangesEntry } from "../../utils/turn-file-changes";
import { getWorkflowAgentTabId } from "../../utils/activity-workspace-tabs";
import { splitStreamingMarkdown } from "../../utils/streaming-markdown-segments";
import type { WorkflowAgentSummary } from "../../utils/workflow-agent-transcripts";
import {
  ProcessGroupCard,
  ProcessHistoryDisclosure,
  TurnFileChangesCard,
} from "./ProcessGroupCard";
import { WorkflowAgentCard } from "../workflow/WorkflowAgentCard";

const MessageCard = lazy(() => import("../EventCard").then((module) => ({ default: module.MessageCard })));

type IndexedStreamMessage = {
  originalIndex: number;
  message: StreamMessage;
};

export type ChatRenderEntry =
  | { type: "separator"; key: string; originalIndex: number; roundNumber: number }
  | { type: "message_group"; key: string; originalIndex: number; messages: IndexedStreamMessage[] }
  | { type: "workflow_agent_card"; key: string; originalIndex: number; agentId: string }
  | { type: "process_group"; key: string; originalIndex: number; messages: IndexedStreamMessage[] }
  | TurnFileChangesEntry;

export type CollapsibleConversationTurn = {
  key: string;
  promptOriginalIndex: number;
  reportOriginalIndex: number;
  endOriginalIndex: number;
  durationMs?: number;
  messageCount: number;
  toolCount: number;
};

type ChatMessagesProps = {
  activeSessionId: string | null;
  activeSessionCwd?: string;
  activityRailTab: string;
  renderEntries: ChatRenderEntry[];
  trailingTurnFileChanges: TurnFileChangesEntry | null;
  workflowAgentsById: Map<string, WorkflowAgentSummary>;
  processHistoryExpanded: boolean;
  processHistorySummary: { firstIndex: number; groupCount: number; eventCount: number };
  expandedCompletedTurnKeys: Record<string, boolean>;
  getCollapsibleTurnForEntry: (originalIndex: number) => CollapsibleConversationTurn | undefined;
  onToggleProcessHistory: () => void;
  onToggleCompletedTurn: (key: string) => void;
  onOpenWorkflowAgentTranscript: (agentId: string) => void;
  isRunning: boolean;
  permissionRequest?: PermissionRequestPayload;
  onPermissionResult: (toolUseId: string, result: PermissionResult) => void;
  onReviseUserPrompt: (prompt: string, attachments: PromptAttachment[], historyId: string) => Promise<boolean> | boolean;
  showThinkingPlaceholder: boolean;
  partialMessage: string;
  showPartialMessage: boolean;
  markdownFallback: React.ReactNode;
  thinkingPlaceholder: React.ReactNode;
};

function formatCompletedTurnDuration(durationMs?: number): string {
  if (!durationMs || durationMs < 1_000) return "已处理";
  const totalSeconds = Math.round(durationMs / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) return `已处理 ${seconds}s`;
  return `已处理 ${minutes}m ${seconds}s`;
}

function StreamingMessage({ partialMessage, showPartialMessage }: Pick<ChatMessagesProps, "partialMessage" | "showPartialMessage">) {
  const segments = useMemo(() => splitStreamingMarkdown(partialMessage), [partialMessage]);
  if (!showPartialMessage && !partialMessage.trim()) return null;

  return (
    <div className="partial-message rounded-[14px] border border-[#dde2e8] bg-white px-4 py-3.5 shadow-[0_1px_2px_rgba(30,38,52,0.04)]">
      <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-muted">
        <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />
        <span>正在生成</span>
      </div>
      {partialMessage.trim() && (
        <div data-streaming-response className="min-w-0 break-words">
          {segments.completed.map((segment, index) => (
            <MDContent key={`stream-completed-${index}`} text={segment} larkMentionTone="chat" />
          ))}
          {segments.pending.trim() && <MDContent text={segments.pending} larkMentionTone="chat" />}
        </div>
      )}
      {showPartialMessage && (
        <div className="mt-3 flex flex-col gap-2 px-1">
          <div className="relative h-3 w-2/12 overflow-hidden rounded-full bg-ink-900/10"><div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-ink-900/30 to-transparent animate-shimmer" /></div>
          <div className="relative h-3 w-full overflow-hidden rounded-full bg-ink-900/10"><div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-ink-900/30 to-transparent animate-shimmer" /></div>
          <div className="relative h-3 w-full overflow-hidden rounded-full bg-ink-900/10"><div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-ink-900/30 to-transparent animate-shimmer" /></div>
          <div className="relative h-3 w-full overflow-hidden rounded-full bg-ink-900/10"><div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-ink-900/30 to-transparent animate-shimmer" /></div>
          <div className="relative h-3 w-4/12 overflow-hidden rounded-full bg-ink-900/10"><div className="absolute inset-0 -translate-x-full bg-gradient-to-r from-transparent via-ink-900/30 to-transparent animate-shimmer" /></div>
        </div>
      )}
    </div>
  );
}

export function ChatMessages({
  activeSessionId,
  activeSessionCwd,
  activityRailTab,
  renderEntries,
  trailingTurnFileChanges,
  workflowAgentsById,
  processHistoryExpanded,
  processHistorySummary,
  expandedCompletedTurnKeys,
  getCollapsibleTurnForEntry,
  onToggleProcessHistory,
  onToggleCompletedTurn,
  onOpenWorkflowAgentTranscript,
  isRunning,
  permissionRequest,
  onPermissionResult,
  onReviseUserPrompt,
  showThinkingPlaceholder,
  partialMessage,
  showPartialMessage,
  markdownFallback,
  thinkingPlaceholder,
}: ChatMessagesProps) {
  return (
    <>
      {renderEntries.map((entry, index) => {
        const collapsibleTurn = getCollapsibleTurnForEntry(entry.originalIndex);
        const isTurnPrompt = collapsibleTurn?.promptOriginalIndex === entry.originalIndex;
        const isTurnReport = entry.type === "message_group"
          && entry.messages.some(({ originalIndex }) => originalIndex === collapsibleTurn?.reportOriginalIndex);
        const turnExpanded = collapsibleTurn ? expandedCompletedTurnKeys[collapsibleTurn.key] === true : false;
        if (collapsibleTurn && !turnExpanded && !isTurnPrompt && !isTurnReport) return null;

        if (entry.type === "separator") {
          if (collapsibleTurn) return null;
          return <div key={entry.key} className="mb-4 mt-6 flex items-center justify-center"><div className="flex items-center gap-2 rounded-lg border border-[#e2e6eb] bg-[#f7f9fb] px-3 py-1.5 text-xs font-medium text-muted"><span className="h-1.5 w-1.5 rounded-full bg-accent" /><span>第 {entry.roundNumber} 轮执行</span></div></div>;
        }

        const isLastMessage = index === renderEntries.length - 1
          || (index === renderEntries.length - 2 && renderEntries.at(-1)?.type === "turn_file_changes");
        if (entry.type === "turn_file_changes") {
          if (index === renderEntries.length - 1) return null;
          return <div key={entry.key}><TurnFileChangesCard messages={entry.messages} workspace={activeSessionCwd} /></div>;
        }
        if (entry.type === "process_group") {
          return <div key={entry.key} id={`chat-message-${entry.originalIndex}`}>
            {index === processHistorySummary.firstIndex && <ProcessHistoryDisclosure expanded={processHistoryExpanded} groupCount={processHistorySummary.groupCount} eventCount={processHistorySummary.eventCount} onToggle={onToggleProcessHistory} />}
            <ProcessGroupCard messages={entry.messages} showProcessSummary={processHistoryExpanded || turnExpanded} />
          </div>;
        }
        if (entry.type === "workflow_agent_card") {
          const agent = workflowAgentsById.get(entry.agentId);
          return agent ? <div key={entry.key} id={`chat-message-${entry.originalIndex}`}><WorkflowAgentCard agent={agent} selected={activityRailTab === getWorkflowAgentTabId(agent.id)} onOpen={onOpenWorkflowAgentTranscript} /></div> : null;
        }

        return <div key={entry.key} id={`chat-message-${entry.originalIndex}`}>
          <div className={entry.messages.length > 1 ? "message-group mb-3 rounded-[18px] border border-black/5 bg-white/55 px-3 py-1" : undefined}>
            {entry.messages.map((groupMessage, messageIndex) => <Suspense key={`${entry.key}-${groupMessage.originalIndex}`} fallback={markdownFallback}>
              <MessageCard message={groupMessage.message} sessionId={activeSessionId ?? undefined} isLast={isLastMessage && messageIndex === entry.messages.length - 1} isRunning={isRunning} showRoleLabel permissionRequest={permissionRequest?.toolName === "AskUserQuestion" ? undefined : permissionRequest} onPermissionResult={onPermissionResult} onReviseUserPrompt={onReviseUserPrompt} />
            </Suspense>)}
          </div>
          {isTurnPrompt && collapsibleTurn && <button type="button" data-completed-turn-toggle={collapsibleTurn.key} aria-expanded={turnExpanded} className="mb-5 mt-4 flex w-full items-center gap-2 border-b border-black/8 pb-3 text-left text-[13px] text-muted transition hover:text-ink-800" onClick={() => onToggleCompletedTurn(collapsibleTurn.key)}>
            <span>{formatCompletedTurnDuration(collapsibleTurn.durationMs)}</span>
            {collapsibleTurn.toolCount > 0 && <span className="text-muted-light">· {collapsibleTurn.toolCount} 次工具</span>}
            <ChevronDown className={`h-4 w-4 transition-transform ${turnExpanded ? "rotate-180" : "-rotate-90"}`} aria-hidden="true" />
            <span className="sr-only">{turnExpanded ? "收起过程" : "展开过程"}</span>
          </button>}
        </div>;
      })}
      {showThinkingPlaceholder && thinkingPlaceholder}
      <StreamingMessage partialMessage={partialMessage} showPartialMessage={showPartialMessage} />
      {trailingTurnFileChanges && <TurnFileChangesCard messages={trailingTurnFileChanges.messages} workspace={activeSessionCwd} />}
    </>
  );
}
