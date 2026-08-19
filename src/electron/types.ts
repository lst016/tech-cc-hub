import type { SDKControlGetContextUsageResponse, SDKMessage, PermissionResult, PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";
import type { LinkedWorkspaceContext } from "../shared/linked-workspaces.js";
import type { BuiltinMcpServerName } from "../shared/builtin-mcp-registry.js";
import type { PromptLedgerMessage } from "../shared/prompt-ledger.js";
import type { SessionPlanSnapshot } from "../shared/plan-progress.js";
import type { SessionExecutionMode } from "../shared/session-semantics.js";
// Phase 5 of the Claude Code 2.1.161 compat workflow. tsc incremental does
// not pick up new files in src/shared/ unless transitively imported; this
// re-export keeps the worktree policy in the compile graph.
export type {
  AgentWorkspacePolicy,
  AgentWorkspaceLease,
  AgentWorkspaceLeaseStatus,
  ResolveWorkspacePolicyInput,
  ResolveWorkspacePolicyResult,
} from "../shared/agent-workspace-policy.js";
export {
  resolveAgentWorkspacePolicy,
  canCleanupWorktree,
  DEFAULT_WORKTREE_ROOT,
} from "../shared/agent-workspace-policy.js";
import type { SessionWorkflowState, WorkflowScope, WorkflowSpecDocument } from "../shared/workflow-markdown.js";
import type { WorkflowRunRecord } from "../shared/workflows/workflow-runs.js";
import type { Note, NoteCreateInput, NoteUpdateInput } from "./libs/note/note-types.js";

export type RuntimeReasoningMode = "disabled" | "low" | "medium" | "high" | "xhigh";
export type RuntimeWorkflowMode = "auto" | "force" | "off";
export type AgentRunSurface = "development" | "maintenance";

export type ApiModelConfig = {
  name: string;
  contextWindow?: number;
  compressionThresholdPercent?: number;
  routingWeight?: number;
  catalogStatus?: "discovered" | "managed" | "excluded";
  alias?: string;
  tags?: string[];
  notes?: string;
  ownedBy?: string;
  supportedEndpointTypes?: string[];
  createdAt?: number;
};

export type ApiProviderMode = "custom" | "boke" | "deepseek" | "codex" | "minimax";

export type ApiConfig = {
  id: string;
  name: string;
  apiKey: string;
  baseURL: string;
  model: string;
  expertModel?: string;
  smallModel?: string;
  imageModel?: string;
  imageGenerationModel?: string;
  embeddingModel?: string;
  analysisModel?: string;
  models?: ApiModelConfig[];
  enabled: boolean;
  provider?: ApiProviderMode;
  apiType?: "anthropic";
};

export type ApiConfigSettings = {
  profiles: ApiConfig[];
};

export type RuntimeOverrides = {
  model?: string;
  configProfileId?: string;
  reasoningMode?: RuntimeReasoningMode;
  workflowMode?: RuntimeWorkflowMode;
  permissionMode?: "default" | "bypassPermissions" | "plan";
  executionMode?: SessionExecutionMode;
  runSurface?: AgentRunSurface;
  agentId?: string;
  outputFormat?: "json" | "none";
  latencyTrace?: {
    traceId: string;
    submittedAt: number;
    ipcSentAt: number;
    titleMs?: number;
  };
};

export type ChannelProviderId =
  | "telegram"
  | "lark"
  | "dingtalk"
  | "wechat"
  | "wecom"
  | "slack"
  | "discord";

export type PromptAttachment = {
  id: string;
  kind: "image" | "text";
  name: string;
  mimeType: string;
  data: string;
  runtimeData?: string;
  preview?: string;
  size?: number;
  storagePath?: string;
  storageUri?: string;
  summaryText?: string;
};

export type UserPromptMessage = {
  type: "user_prompt";
  prompt: string;
  attachments?: PromptAttachment[];
  capturedAt?: number;
  historyId?: string;
};

export type ContextUsageMessage = {
  type: "context_usage";
  usage: SDKControlGetContextUsageResponse;
  capturedAt?: number;
};

export type StreamMessage = (SDKMessage | UserPromptMessage | PromptLedgerMessage | ContextUsageMessage) & {
  capturedAt?: number;
  historyId?: string;
};

export type SessionStatus = "idle" | "running" | "completed" | "error";

export type AppUpdateState =
  | "idle"
  | "disabled"
  | "checking"
  | "available"
  | "not-available"
  | "downloading"
  | "downloaded"
  | "unsupported"
  | "error";

export type AppUpdateStatus = {
  status: AppUpdateState;
  currentVersion: string;
  isPackaged: boolean;
  provider: "internal" | "github";
  channel?: string;
  version?: string;
  releaseName?: string;
  releaseDate?: string;
  releaseNotes?: string;
  releaseUrl?: string;
  checkedAt?: number;
  progress?: {
    bytesPerSecond: number;
    percent: number;
    transferred: number;
    total: number;
  };
  error?: string;
};

export type AppUpdateActionResult = {
  success: boolean;
  status: AppUpdateStatus;
  error?: string;
};

export type DesktopNotificationOpenTarget =
  | { type: "session"; sessionId: string }
  | { type: "task"; taskId: string; sessionId?: string }
  | { type: "cron"; jobId: string; sessionId?: string };

export type SessionInfo = {
  id: string;
  title: string;
  status: SessionStatus;
  model?: string;
  configProfileId?: string;
  executionMode?: SessionExecutionMode;
  reasoningMode?: RuntimeReasoningMode;
  permissionMode?: RuntimeOverrides["permissionMode"];
  claudeSessionId?: string;
  cwd?: string;
  runSurface?: AgentRunSurface;
  agentId?: string;
  slashCommands?: string[];
  workflowMarkdown?: string;
  workflowSourceLayer?: WorkflowScope;
  workflowSourcePath?: string;
  workflowState?: SessionWorkflowState;
  workflowError?: string;
  archivedAt?: number;
  createdAt: number;
  updatedAt: number;
};

export type WorkflowCatalogEntry = {
  workflowId: string;
  sourceLayer: WorkflowScope;
  sourcePath: string;
  markdown: string;
  document: WorkflowSpecDocument;
};

export type SessionWorkflowCatalog = {
  sessionId: string;
  roots: Partial<Record<Exclude<WorkflowScope, "session">, string>>;
  entries: WorkflowCatalogEntry[];
  recommendedWorkflowId?: string;
  autoSelectedWorkflowId?: string;
  issues?: string[];
};

export type SessionHistoryCursor = {
  beforeCreatedAt: number;
  beforeId: string;
  beforeSequence?: number;
};

export type McpServerInfo = {
  name: string;
  type: "builtin" | "external";
  transport?: "stdio" | "http" | "sse";
  command: string;
  args: string[];
  url?: string;
  envKeys: string[];
  enabled: boolean;
};

export type PermissionRequestMetadata = {
  requestId?: string;
  suggestions?: PermissionUpdate[];
  blockedPath?: string;
  decisionReason?: string;
  title?: string;
  displayName?: string;
  description?: string;
  matchedAskRule?: { source: string; toolName: string; ruleContent?: string };
  agentId?: string;
};

export type PermissionRequestPayload = PermissionRequestMetadata & {
  toolUseId: string;
  toolName: string;
  input: unknown;
};

// Server -> Client events
export type ServerEvent =
  | { type: "stream.message"; payload: { sessionId: string; message: StreamMessage } }
  | { type: "model.catalog.updated"; payload: { addedModels: Array<{ profileId: string; profileName: string; modelName: string; model: ApiModelConfig }>; syncedAt: number } }
  | { type: "stream.user_prompt"; payload: { sessionId: string; prompt: string; attachments?: PromptAttachment[]; capturedAt?: number; historyId?: string } }
  | { type: "session.append.result"; payload: { sessionId: string; requestId: string; success: boolean; error?: string } }
  | { type: "session.status"; payload: { sessionId: string; status: SessionStatus; title?: string; cwd?: string; model?: string; configProfileId?: string; executionMode?: SessionExecutionMode; reasoningMode?: RuntimeReasoningMode; permissionMode?: RuntimeOverrides["permissionMode"]; error?: string; slashCommands?: string[]; backgroundActive?: boolean; terminalReason?: string; activate?: boolean } }
  | { type: "btw.thread.created"; payload: { threadId: string; parentSessionId: string; title: string; status: SessionStatus; cwd?: string; model?: string; configProfileId?: string; reasoningMode?: RuntimeReasoningMode; permissionMode?: RuntimeOverrides["permissionMode"]; createdAt: number; updatedAt: number } }
  | { type: "btw.thread.status"; payload: { threadId: string; status: SessionStatus; title?: string; model?: string; configProfileId?: string; reasoningMode?: RuntimeReasoningMode; permissionMode?: RuntimeOverrides["permissionMode"]; error?: string; updatedAt: number; backgroundActive?: boolean; terminalReason?: string } }
  | { type: "btw.stream.message"; payload: { threadId: string; message: StreamMessage } }
  | { type: "btw.stream.user_prompt"; payload: { threadId: string; prompt: string; attachments?: PromptAttachment[]; capturedAt?: number } }
  | { type: "btw.permission.request"; payload: PermissionRequestPayload & { threadId: string } }
  | { type: "btw.runner.error"; payload: { threadId: string; message: string } }
  | { type: "btw.thread.closed"; payload: { threadId: string; parentSessionId: string } }
  | { type: "btw.parent.closed"; payload: { parentSessionId: string; threadIds: string[] } }
  | { type: "session.plan.updated"; payload: SessionPlanSnapshot }
  | { type: "session.workflow"; payload: { sessionId: string; markdown?: string; sourceLayer?: WorkflowScope; sourcePath?: string; state?: SessionWorkflowState; error?: string } }
  | { type: "session.workflow.catalog"; payload: SessionWorkflowCatalog }
  | { type: "workflow.runs"; payload: { sessionId: string; runs: WorkflowRunRecord[] } }
  | { type: "workflow.run.updated"; payload: WorkflowRunRecord }
  | { type: "session.list"; payload: { sessions: SessionInfo[]; archived?: boolean } }
  | { type: "session.history"; payload: { sessionId: string; status: SessionStatus; messages: StreamMessage[]; mode: "replace" | "prepend"; hasMore: boolean; nextCursor?: SessionHistoryCursor; slashCommands?: string[] } }
  | { type: "session.archived"; payload: { sessionId: string; session?: SessionInfo } }
  | { type: "session.unarchived"; payload: { sessionId: string; session?: SessionInfo } }
  | { type: "session.renamed"; payload: { sessionId: string; title: string; updatedAt: number } }
  | { type: "session.deleted"; payload: { sessionId: string } }
  | { type: "desktop.notification.opened"; payload: { target: DesktopNotificationOpenTarget } }
  | { type: "permission.request"; payload: PermissionRequestPayload & { sessionId: string } }
  | { type: "permission.resolved"; payload: { sessionId: string; toolUseId: string } }
  | { type: "runner.error"; payload: { sessionId?: string; message: string } }
  | { type: "agent.list"; payload: { agents: Array<{ id: string; name: string; description?: string; scope: string }> } }
  // MCP server events
  | { type: "mcp.list"; payload: { builtin: McpServerInfo[]; external: McpServerInfo[] } }
  // Task system events
  | { type: "task.list"; payload: { tasks: Array<Record<string, unknown>> } }
  | { type: "task.updated"; payload: { task: Record<string, unknown> } }
  | { type: "task.deleted"; payload: { taskId: string } }
  | { type: "task.execution.started"; payload: { execution: Record<string, unknown> } }
  | { type: "task.execution.completed"; payload: { execution: Record<string, unknown> } }
  | { type: "task.execution.log"; payload: { log: unknown } }
  | { type: "task.execution.bundle"; payload: Record<string, unknown> }
  | { type: "task.settings"; payload: { settings: Record<string, unknown> } }
  | { type: "task.providers"; payload: { providers: Array<Record<string, unknown>> } }
  | { type: "task.stats"; payload: { stats: Record<string, unknown> } }
  | { type: "task.sync.completed"; payload: { provider: string; count: number } }
  | { type: "task.error"; payload: { message: string } }
  | { type: "task.execution.list"; payload: { taskId: string; executions: Array<Record<string, unknown>>; logs: Array<Record<string, unknown>>; subtasks?: Array<Record<string, unknown>>; artifacts?: Array<Record<string, unknown>> } }
  // Note CRUD events
  | { type: "note.list"; payload: { notes: Note[] } }
  | { type: "note.created"; payload: { note: Note } }
  | { type: "note.updated"; payload: { note: Note } }
  | { type: "note.deleted"; payload: { noteId: string } }
  | { type: "note.error"; payload: { message: string } };

// Client -> Server events
export type ClientEvent =
  | { type: "btw.thread.create"; payload: { parentSessionId: string } }
  | { type: "btw.thread.send"; payload: { threadId: string; prompt: string; agentPrompt?: string; workspaceContext?: LinkedWorkspaceContext; attachments?: PromptAttachment[]; runtime?: RuntimeOverrides } }
  | { type: "btw.thread.stop"; payload: { threadId: string } }
  | { type: "btw.thread.permission.response"; payload: { threadId: string; toolUseId: string; result: PermissionResult } }
  | { type: "btw.thread.close"; payload: { threadId: string } }
  | { type: "btw.parent.close_all"; payload: { parentSessionId: string } }
  | { type: "session.create"; payload: { title?: string; cwd?: string; allowedTools?: string } }
  | { type: "session.start"; payload: { title: string; prompt: string; agentPrompt?: string; workspaceContext?: LinkedWorkspaceContext; cwd?: string; allowedTools?: string; attachments?: PromptAttachment[]; runtime?: RuntimeOverrides } }
  | { type: "session.fork"; payload: { sessionId: string; upToMessageId: string; title?: string } }
  | { type: "session.continue"; payload: { sessionId: string; prompt: string; agentPrompt?: string; workspaceContext?: LinkedWorkspaceContext; attachments?: PromptAttachment[]; runtime?: RuntimeOverrides; displayUserPrompt?: boolean; replaceHistoryId?: string } }
  | { type: "session.set_model"; payload: { sessionId: string; model: string; configProfileId?: string } }
  | { type: "session.append"; payload: { sessionId: string; requestId?: string; prompt: string; agentPrompt?: string; attachments?: PromptAttachment[] } }
  | { type: "channel.message.receive"; payload: { provider: ChannelProviderId; text: string; externalConversationId?: string; externalMessageId?: string; senderId?: string; senderName?: string; channelName?: string; title?: string; allowedTools?: string; attachments?: PromptAttachment[]; runtime?: RuntimeOverrides; receivedAt?: number } }
  | { type: "session.workflow.catalog.list"; payload: { sessionId: string } }
  | { type: "session.workflow.set"; payload: { sessionId: string; markdown: string; sourceLayer: WorkflowScope; sourcePath?: string } }
  | { type: "session.workflow.clear"; payload: { sessionId: string } }
  | { type: "workflow.runs.list"; payload: { sessionId: string } }
  | { type: "workflow.run.resume"; payload: { sessionId: string; workflowRunId: string } }
  | { type: "workflow.run.rerun"; payload: { sessionId: string; workflowRunId: string } }
  | { type: "workflow.run.stop"; payload: { sessionId: string; taskId: string } }
  | { type: "session.stop"; payload: { sessionId: string } }
  | { type: "session.archive"; payload: { sessionId: string } }
  | { type: "session.unarchive"; payload: { sessionId: string } }
  | { type: "session.rename"; payload: { sessionId: string; title: string } }
  | { type: "session.delete"; payload: { sessionId: string } }
  | { type: "session.list"; payload?: { archived?: boolean; limit?: number } }
  | { type: "session.history"; payload: { sessionId: string; before?: SessionHistoryCursor; limit?: number } }
  | { type: "permission.response"; payload: { sessionId: string; toolUseId: string; result: PermissionResult } }
  | { type: "agent.list"; payload: { cwd?: string } }
  // MCP client events
  | { type: "mcp.list" }
  | { type: "mcp.builtin.setEnabled"; payload: { name: BuiltinMcpServerName; enabled: boolean } }
  // Task system client events
  | { type: "task.list"; payload?: { filter?: Record<string, unknown> } }
  | { type: "task.sync"; payload: { provider: string } }
  | { type: "task.execute"; payload: { taskId: string; options?: Record<string, unknown> } }
  | { type: "task.control"; payload: { taskId: string; action: "pause" | "resume" | "cancel" | "cancel-retry" } }
  | { type: "task.delete"; payload: { taskId: string } }
  | { type: "task.markStatus"; payload: { taskId: string; status: string } }
  | { type: "task.settings.get"; payload?: Record<string, unknown> }
  | { type: "task.settings.update"; payload: { settings: Record<string, unknown> } }
  | { type: "task.providers"; payload?: Record<string, unknown> }
  | { type: "task.stats"; payload?: Record<string, unknown> }
  | { type: "task.execution.logs"; payload: { taskId: string } }
  // Note CRUD client events
  | { type: "note.list" }
  | { type: "note.create"; payload: NoteCreateInput }
  | { type: "note.get"; payload: { noteId: string } }
  | { type: "note.update"; payload: { noteId: string; input: NoteUpdateInput } }
  | { type: "note.delete"; payload: { noteId: string } };
