import test from "node:test";
import assert from "node:assert/strict";

import {
  createDedicatedCronTaskSession,
  findLatestCronForkPoint,
  type CronTaskSessionStore,
} from "../../src/electron/libs/cron/cron-task-session.js";
import type { StreamMessage } from "../../src/electron/types.js";
import type { ForkStoredSessionOptions } from "../../src/electron/libs/session-fork/index.js";

const sourceSession = {
  id: "source-session",
  title: "历史会话",
  status: "completed",
  claudeSessionId: "remote-source",
  cwd: "D:/workspace/project",
  executionMode: "foreground",
  model: "claude-sonnet",
  configProfileId: "work-profile",
  pendingPermissions: new Map(),
} as never;

function assistant(uuid: string, parentToolUseId: string | null = null): StreamMessage {
  return {
    type: "assistant",
    uuid,
    parent_tool_use_id: parentToolUseId,
    session_id: "remote-source",
    message: {},
  } as StreamMessage;
}

test("findLatestCronForkPoint ignores nested assistant messages", () => {
  assert.equal(findLatestCronForkPoint([
    assistant("first"),
    assistant("nested", "tool-call"),
    assistant("latest"),
  ]), "latest");
});

test("a reused conversation is forked once into a dedicated task session", async () => {
  const created: unknown[] = [];
  const store = {
    getSession: (id: string) => id === "source-session" ? sourceSession : undefined,
    getSessionHistory: () => ({ session: sourceSession, messages: [assistant("fork-point")] }),
    createSession: (options: unknown) => {
      created.push(options);
      return { id: "fallback", title: "fallback", pendingPermissions: new Map() } as never;
    },
    recordMessage() {},
    updateSession() {},
  } as unknown as CronTaskSessionStore;
  let forkInput: ForkStoredSessionOptions | undefined;

  const result = await createDedicatedCronTaskSession({
    store,
    sourceConversationId: "source-session",
    taskName: "数据库巡检",
    fallbackCwd: "D:/system-workspace",
    forkStoredSession: async (input) => {
      forkInput = input;
      return {
        session: { id: "task-session", title: "定时任务：数据库巡检", pendingPermissions: new Map() } as never,
        messages: [assistant("forked-point")],
      };
    },
  });

  assert.equal(result.session.id, "task-session");
  assert.equal(result.copiedContext, true);
  assert.equal(created.length, 0);
  assert.equal(forkInput?.store, store);
  assert.deepEqual({
    sourceSessionId: forkInput?.sourceSessionId,
    upToMessageId: forkInput?.upToMessageId,
    title: forkInput?.title,
  }, {
    sourceSessionId: "source-session",
    upToMessageId: "fork-point",
    title: "定时任务：数据库巡检",
  });
});

test("system and non-resumable histories receive their own empty task session", async () => {
  const created: Array<Record<string, unknown>> = [];
  const store = {
    getSession: () => undefined,
    getSessionHistory: () => null,
    createSession: (options: Record<string, unknown>) => {
      created.push(options);
      return { id: "system-task-session", title: options.title, pendingPermissions: new Map() } as never;
    },
    recordMessage() {},
    updateSession() {},
  } as unknown as CronTaskSessionStore;

  const result = await createDedicatedCronTaskSession({
    store,
    sourceConversationId: "__system__",
    taskName: "每日巡检",
    fallbackCwd: "D:/system-workspace",
  });

  assert.equal(result.session.id, "system-task-session");
  assert.equal(result.copiedContext, false);
  assert.deepEqual(created, [{
    title: "定时任务：每日巡检",
    cwd: "D:/system-workspace",
    executionMode: undefined,
    reasoningMode: undefined,
    permissionMode: undefined,
    runSurface: undefined,
    agentId: undefined,
    model: undefined,
    configProfileId: undefined,
    allowedTools: undefined,
  }]);
});
