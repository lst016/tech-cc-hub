import type { SDKControlGetContextUsageResponse, SDKMessage, PermissionResult, PermissionUpdate } from "@anthropic-ai/claude-agent-sdk";
import type { SessionPlanSnapshot } from "../shared/plan-progress.js";
import type { PromptLedgerMessage } from "../shared/prompt-ledger.js";
import type { LinkedWorkspaceContext } from "../shared/linked-workspaces.js";
import type { BuiltinMcpServerName } from "../shared/builtin-mcp-registry.js";
import type { SessionExecutionMode } from "../shared/session-semantics.js";
import type { SessionWorkflowState, WorkflowScope, WorkflowSpecDocument } from "../shared/workflow-markdown.js";
import type { WorkflowRunRecord } from "../shared/workflows/workflow-runs.js";
import type {
  GitBranch,
  GitChangedFile,
  GitCommitDetail,
  GitCommitDetailRequest,
  GitCommitMessageSuggestion,
  GitCommitNode,
  GitDiffRequest,
  GitDiffResult,
  GitOperationLogEntry,
  GitRepoStatus,
  GitResult,
  GitStashEntry,
  GitWorkbenchSnapshot,
} from "../electron/libs/git/types.js";

export type ApiModelConfigProfile = {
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
  enableGroups?: string[];
  createdAt?: number;
};

export type ApiProviderMode = "custom" | "boke" | "deepseek" | "codex" | "minimax";

export type ApiConfigProfile = {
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
  models?: ApiModelConfigProfile[];
  enabled: boolean;
  provider?: ApiProviderMode;
  apiType?: "anthropic";
};

export type ApiConfigSettings = {
  profiles: ApiConfigProfile[];
};

export type RuntimeReasoningMode = "disabled" | "low" | "medium" | "high" | "xhigh";
export type RuntimeWorkflowMode = "auto" | "force" | "off";

export type RuntimePermissionMode = "default" | "bypassPermissions" | "plan";
export type AgentRunSurface = "development" | "maintenance";

// Source: skill-manager types (src/electron/libs/skill-manager/types.ts)
export type ManagedSkill = {
  id: string;
  name: string;
  description: string | null;
  source_type: string;
  source_ref: string | null;
  source_ref_resolved: string | null;
  source_subpath: string | null;
  source_branch: string | null;
  source_revision: string | null;
  remote_revision: string | null;
  central_path: string;
  content_hash: string | null;
  enabled: boolean;
  created_at: number;
  updated_at: number;
  status: string;
  update_status: string;
  last_checked_at: number | null;
  last_check_error: string | null;
  targets: SkillTarget[];
  scenario_ids: string[];
  tags: string[];
};

export type SkillTarget = {
  id: string;
  skill_id: string;
  tool: string;
  target_path: string;
  mode: string;
  status: string;
  synced_at: number | null;
};

export type SkillToolToggle = {
  tool: string;
  display_name: string;
  installed: boolean;
  globally_enabled: boolean;
  enabled: boolean;
};

export type ToolInfo = {
  key: string;
  display_name: string;
  installed: boolean;
  skills_dir: string;
  enabled: boolean;
  is_custom: boolean;
  has_path_override: boolean;
  project_relative_skills_dir: string | null;
};

export type Scenario = {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  sort_order: number;
  skill_count: number;
  created_at: number;
  updated_at: number;
};

export type DiscoveredGroup = {
  name: string;
  fingerprint: string | null;
  locations: Array<{ id: string; tool: string; found_path: string }>;
  imported: boolean;
  found_at: number;
};

export type ScanResult = {
  tools_scanned: number;
  skills_found: number;
  groups: DiscoveredGroup[];
};

export type BatchImportResult = {
  imported: number;
  skipped: number;
  errors: string[];
};

export type BatchDeleteSkillsResult = {
  deleted: number;
  failed: string[];
};

export type AgentRuleDocuments = {
  systemDefaultMarkdown: string;
  userClaudeRoot: string;
  userAgentsPath: string;
  userAgentsMarkdown: string;
};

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

export type UiGitResult<T> = GitResult<T>;
export type UiGitRepoStatus = GitRepoStatus;
export type UiGitChangedFile = GitChangedFile;
export type UiGitBranch = GitBranch;
export type UiGitStashEntry = GitStashEntry;
export type UiGitCommitNode = GitCommitNode;
export type UiGitCommitDetail = GitCommitDetail;
export type UiGitCommitDetailRequest = GitCommitDetailRequest;
export type UiGitCommitMessageSuggestion = GitCommitMessageSuggestion;
export type UiGitOperationLogEntry = GitOperationLogEntry;
export type UiGitWorkbenchSnapshot = GitWorkbenchSnapshot;
export type UiGitDiffRequest = GitDiffRequest;
export type UiGitDiffResult = GitDiffResult;

export type ChannelProviderId =
  | "telegram"
  | "lark"
  | "wechat";

export type ChannelTransportMode = "bot-api" | "lark-cli" | "weixin-native" | "weixin-openclaw";

export type ChannelConnectionConfig = {
  provider: ChannelProviderId;
  enabled: boolean;
  chatEnabled?: boolean;
  realtimeEnabled?: boolean;
  groupChatEnabled?: boolean;
  transport: ChannelTransportMode;
  displayName?: string;
  botTokenEnv?: string;
  chatIdEnv?: string;
  webhookUrlEnv?: string;
  appIdEnv?: string;
  tenantKeyEnv?: string;
  notes?: string;
};

export type ChannelRuntimeConfig = {
  version: 1;
  defaultChannel?: ChannelProviderId;
  items: Partial<Record<ChannelProviderId, ChannelConnectionConfig>>;
};

export type SettingsPageId = "profiles" | "connectors" | "channels" | "plugins" | "mcp" | "global-json" | "skills" | "agent-rules" | "system-maintenance" | "about";

export type RuntimeOverrides = {
  model?: string;
  configProfileId?: string;
  reasoningMode?: RuntimeReasoningMode;
  workflowMode?: RuntimeWorkflowMode;
  permissionMode?: RuntimePermissionMode;
  executionMode?: SessionExecutionMode;
  runSurface?: AgentRunSurface;
  agentId?: string;
  latencyTrace?: {
    traceId: string;
    submittedAt: number;
    ipcSentAt: number;
    titleMs?: number;
  };
};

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

export type SessionInfo = {
  id: string;
  title: string;
  status: SessionStatus;
  model?: string;
  configProfileId?: string;
  executionMode?: SessionExecutionMode;
  reasoningMode?: RuntimeReasoningMode;
  permissionMode?: RuntimePermissionMode;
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

export type DesktopNotificationOpenTarget =
  | { type: "session"; sessionId: string }
  | { type: "task"; taskId: string; sessionId?: string }
  | { type: "cron"; jobId: string; sessionId?: string };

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
  | { type: "model.catalog.updated"; payload: { addedModels: Array<{ profileId: string; profileName: string; modelName: string; model: ApiModelConfigProfile }>; syncedAt: number } }
  | { type: "stream.user_prompt"; payload: { sessionId: string; prompt: string; attachments?: PromptAttachment[]; capturedAt?: number; historyId?: string } }
  | { type: "session.append.result"; payload: { sessionId: string; requestId: string; success: boolean; error?: string } }
  | { type: "session.status"; payload: { sessionId: string; status: SessionStatus; title?: string; cwd?: string; model?: string; configProfileId?: string; executionMode?: SessionExecutionMode; reasoningMode?: RuntimeReasoningMode; permissionMode?: RuntimePermissionMode; error?: string; slashCommands?: string[]; backgroundActive?: boolean; terminalReason?: string; activate?: boolean } }
  | { type: "btw.thread.created"; payload: { threadId: string; parentSessionId: string; title: string; status: SessionStatus; cwd?: string; model?: string; configProfileId?: string; reasoningMode?: RuntimeReasoningMode; permissionMode?: RuntimePermissionMode; createdAt: number; updatedAt: number } }
  | { type: "btw.thread.status"; payload: { threadId: string; status: SessionStatus; title?: string; model?: string; configProfileId?: string; reasoningMode?: RuntimeReasoningMode; permissionMode?: RuntimePermissionMode; error?: string; updatedAt: number; backgroundActive?: boolean; terminalReason?: string } }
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
  // Task system events
  | { type: "task.list"; payload: { tasks: UiTask[] } }
  | { type: "task.updated"; payload: { task: UiTask } }
  | { type: "task.deleted"; payload: { taskId: string } }
  | { type: "task.execution.started"; payload: { execution: UiTaskExecution } }
  | { type: "task.execution.completed"; payload: { execution: UiTaskExecution } }
  | { type: "task.execution.log"; payload: { log: UiTaskExecutionLog } }
  | { type: "task.execution.bundle"; payload: UiTaskExecutionBundle }
  | { type: "task.settings"; payload: { settings: UiTaskWorkflowSettings } }
  | { type: "task.providers"; payload: { providers: UiTaskProviderState[] } }
  | { type: "task.stats"; payload: { stats: UiTaskStats } }
  | { type: "task.sync.completed"; payload: { provider: string; count: number } }
  | { type: "task.error"; payload: { message: string } }
  | { type: "task.execution.list"; payload: UiTaskExecutionBundle }
  // MCP events
  | { type: "mcp.list"; payload: { builtin: McpServerInfo[]; external: McpServerInfo[] } }
  // Note CRUD events
  | { type: "note.list"; payload: { notes: UiNote[] } }
  | { type: "note.created"; payload: { note: UiNote } }
  | { type: "note.updated"; payload: { note: UiNote } }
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
  // Task system client events
  | { type: "task.list"; payload?: { filter?: UiTaskFilter } }
  | { type: "task.sync"; payload: { provider: string } }
  | { type: "task.execute"; payload: { taskId: string; options?: UiTaskExecutionOptions } }
  | { type: "task.control"; payload: { taskId: string; action: "pause" | "resume" | "cancel" | "cancel-retry" } }
  | { type: "task.delete"; payload: { taskId: string } }
  | { type: "task.markStatus"; payload: { taskId: string; status: string } }
  | { type: "task.settings.get"; payload?: Record<string, never> }
  | { type: "task.settings.update"; payload: { settings: Partial<UiTaskWorkflowSettings> } }
  | { type: "task.providers"; payload?: Record<string, never> }
  | { type: "task.stats"; payload?: Record<string, never> }
  | { type: "task.execution.logs"; payload: { taskId: string } }
  // MCP client events
  | { type: "mcp.list" }
  | { type: "mcp.builtin.setEnabled"; payload: { name: BuiltinMcpServerName; enabled: boolean } }
  // Note CRUD client events
  | { type: "note.list" }
  | { type: "note.create"; payload: { title: string; content: string } }
  | { type: "note.get"; payload: { noteId: string } }
  | { type: "note.update"; payload: { noteId: string; input: { title?: string; content?: string } } }
  | { type: "note.delete"; payload: { noteId: string } };

// Task system UI types
export type UiTaskProviderId = "lark" | "tb" | "feishu-project";

export type UiTaskStatus = "pending" | "in_progress" | "done" | "cancelled" | "queued" | "executing" | "retrying" | "paused" | "completed" | "failed";

export type UiTaskClaimState = "unclaimed" | "claimed" | "queued" | "running" | "retrying" | "released";

export type UiTaskPriority = "low" | "medium" | "high" | "urgent";

export type UiTask = {
  id: string;
  externalId: string;
  provider: UiTaskProviderId;
  title: string;
  description?: string;
  status: string;
  assignee?: string;
  priority: UiTaskPriority;
  dueDate?: number;
  sourceData: Record<string, unknown>;
  localStatus: UiTaskStatus;
  claimState: UiTaskClaimState;
  retryAttempt: number;
  retryDueAt?: number;
  lastError?: string;
  workspacePath?: string;
  driverId?: "claude" | "codex-app-server";
  model?: string;
  reasoningMode?: "disabled" | "low" | "medium" | "high" | "xhigh";
  maxCostUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  cancelRequestedAt?: number;
  pausedAt?: number;
  lastSyncedAt: number;
  lastExecutedAt?: number;
  executionSessionId?: string;
  createdAt: number;
  updatedAt: number;
};

export type UiTaskExecution = {
  id: string;
  taskId: string;
  sessionId: string;
  status: "running" | "completed" | "failed" | "cancelled";
  attempt?: number;
  driverId?: "claude" | "codex-app-server";
  model?: string;
  reasoningMode?: "disabled" | "low" | "medium" | "high" | "xhigh";
  maxCostUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
  estimatedCostUsd?: number;
  startedAt: number;
  completedAt?: number;
  lastEventAt?: number;
  terminalReason?: string;
  result?: string;
  error?: string;
};

export type UiTaskExecutionLog = {
  id: string;
  executionId: string;
  taskId: string;
  level: "info" | "warn" | "error";
  message: string;
  timestamp: number;
};

export type UiTaskFilter = {
  provider?: string;
  status?: string;
  priority?: string;
  query?: string;
};

export type UiTaskStats = {
  total: number;
  pending: number;
  queued: number;
  executing: number;
  retrying: number;
  paused: number;
  completed: number;
  failed: number;
  cancelled: number;
  estimatedCostUsd: number;
  byProvider: Record<string, number>;
};

export type UiTaskExecutionOptions = {
  model?: string;
  reasoningMode?: "disabled" | "low" | "medium" | "high" | "xhigh";
  workspacePath?: string;
  driverId?: "claude" | "codex-app-server";
  maxCostUsd?: number;
  promptTemplate?: string;
};

export type UiTaskSubtask = {
  id: string;
  taskId: string;
  executionId?: string;
  title: string;
  detail?: string;
  status: "pending" | "in_progress" | "done" | "blocked";
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
};

export type UiTaskArtifact = {
  id: string;
  taskId: string;
  executionId?: string;
  path: string;
  kind: "file" | "directory" | "summary";
  summary?: string;
  createdAt: number;
  updatedAt: number;
};

export type UiTaskExecutionBundle = {
  taskId: string;
  executions: UiTaskExecution[];
  logs: UiTaskExecutionLog[];
  subtasks: UiTaskSubtask[];
  artifacts: UiTaskArtifact[];
};

export type UiTaskProviderState = {
  id: UiTaskProviderId;
  name: string;
  enabled: boolean;
  valid: boolean;
  error?: string;
  capabilities: string[];
};

export type UiTaskWorkflowSettings = {
  pollingIntervalMs: number;
  maxConcurrentAgents: number;
  maxAutoRetries: number;
  maxRetryBackoffMs: number;
  stallTimeoutMs: number;
  defaultDriverId: "claude" | "codex-app-server";
  defaultReasoningMode: "disabled" | "low" | "medium" | "high" | "xhigh";
  maxCostUsd?: number;
  writeBackEnabled: boolean;
  promptTemplate?: string;
  tbCliCommand?: string;
  tbFetchArgsTemplate?: string;
  tbUpdateArgsTemplate?: string;
  tbCommentArgsTemplate?: string;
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

// Note CRUD UI types
export type UiNote = {
  id: string;
  title: string;
  content: string;
  createdAt: number;
  updatedAt: number;
};
