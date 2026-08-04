import type { StreamMessage } from "../../types.js";
import { forkStoredSession, type ForkStoredSessionOptions, type ForkStoredSessionResult } from "../session-fork/index.js";
import type { Session, SessionStore } from "../session-store.js";

export type CronTaskSessionStore = Pick<
  SessionStore,
  "createSession" | "getSession" | "getSessionHistory" | "recordMessage" | "updateSession"
>;

export type DedicatedCronTaskSession = {
  session: Session;
  messages: StreamMessage[];
  copiedContext: boolean;
};

type ForkStoredSession = (options: ForkStoredSessionOptions) => Promise<ForkStoredSessionResult>;

type CreateDedicatedCronTaskSessionOptions = {
  store: CronTaskSessionStore;
  sourceConversationId?: string;
  taskName: string;
  fallbackCwd: string;
  forkStoredSession?: ForkStoredSession;
};

function buildTaskSessionTitle(taskName: string): string {
  return `定时任务：${taskName.trim() || "未命名任务"}`;
}

function isForkPoint(message: StreamMessage): message is StreamMessage & {
  type: "assistant";
  uuid: string;
  parent_tool_use_id: null;
} {
  return message.type === "assistant"
    && "uuid" in message
    && typeof message.uuid === "string"
    && "parent_tool_use_id" in message
    && message.parent_tool_use_id === null;
}

export function findLatestCronForkPoint(messages: StreamMessage[]): string | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message && isForkPoint(message)) return message.uuid;
  }
  return undefined;
}

/**
 * Allocates one durable session for a scheduled task. The selected conversation
 * is used only as a source of context; the task never writes back into it.
 */
export async function createDedicatedCronTaskSession({
  store,
  sourceConversationId,
  taskName,
  fallbackCwd,
  forkStoredSession: fork = forkStoredSession,
}: CreateDedicatedCronTaskSessionOptions): Promise<DedicatedCronTaskSession> {
  const source = sourceConversationId && sourceConversationId !== "__system__"
    ? store.getSession(sourceConversationId)
    : undefined;
  const history = source?.claudeSessionId ? store.getSessionHistory(source.id) : null;
  const upToMessageId = history ? findLatestCronForkPoint(history.messages) : undefined;
  const title = buildTaskSessionTitle(taskName);

  if (source && upToMessageId) {
    try {
      const result = await fork({
        store,
        sourceSessionId: source.id,
        upToMessageId,
        title,
      });
      return { session: result.session, messages: result.messages, copiedContext: true };
    } catch (error) {
      console.warn("[Cron] 无法复制历史会话，已改为创建独立任务会话:", error);
    }
  }

  const session = store.createSession({
    title,
    cwd: source?.cwd ?? fallbackCwd,
    executionMode: source?.executionMode,
    reasoningMode: source?.reasoningMode,
    permissionMode: source?.permissionMode,
    runSurface: source?.runSurface,
    agentId: source?.agentId,
    model: source?.model,
    configProfileId: source?.configProfileId,
    allowedTools: source?.allowedTools,
  });
  return { session, messages: [], copiedContext: false };
}
