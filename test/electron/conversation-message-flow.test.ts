import assert from "node:assert/strict";
import test from "node:test";
import { buildConversationMessageFlowLayout } from "../../src/ui/features/conversation-tree/layout.js";
import { buildConversationMessageNodes } from "../../src/ui/features/conversation-tree/message-flow.js";
import type { StreamMessage } from "../../src/ui/types.js";

test("current task messages become user and assistant flow nodes without Session nodes", () => {
  const messages = [
    { type: "user_prompt", prompt: "请检查当前项目", capturedAt: 100, historyId: "user-1" },
    {
      type: "assistant",
      uuid: "assistant-1",
      capturedAt: 200,
      message: {
        role: "assistant",
        model: "claude-sonnet-4-5",
        content: [{ type: "text", text: "我已经检查完成。" }],
      },
    },
  ] as unknown as StreamMessage[];

  const nodes = buildConversationMessageNodes({
    sessionId: "session-1",
    messages,
    sessionModel: "fallback-model",
    running: false,
    awaitingInput: false,
  });

  assert.deepEqual(nodes.map((node) => ({
    id: node.id,
    parentId: node.parentId,
    role: node.role,
    originalIndex: node.originalIndex,
  })), [
    { id: "user-1", parentId: undefined, role: "user", originalIndex: 0 },
    { id: "assistant-1", parentId: "user-1", role: "assistant", originalIndex: 1 },
  ]);
  assert.equal(nodes[1]?.model, "claude-sonnet-4-5");
  assert.equal("sessionId" in nodes[0]!, false);
});

test("tool-only assistant messages are excluded from the player and service conversation", () => {
  const messages = [
    { type: "user_prompt", prompt: "帮我检查项目", historyId: "user-1" },
    {
      type: "assistant",
      uuid: "tool-only",
      message: {
        role: "assistant",
        content: [{ type: "tool_use", name: "Read", input: { path: "README.md" } }],
      },
    },
    {
      type: "assistant",
      uuid: "service-reply",
      message: {
        role: "assistant",
        content: [
          { type: "text", text: "检查完成。" },
          { type: "tool_use", name: "Read", input: { path: "package.json" } },
        ],
      },
    },
  ] as unknown as StreamMessage[];

  const nodes = buildConversationMessageNodes({
    sessionId: "session-1",
    messages,
    running: false,
    awaitingInput: false,
  });

  assert.deepEqual(nodes.map((node) => ({
    id: node.id,
    parentId: node.parentId,
    text: node.text,
    originalIndex: node.originalIndex,
  })), [
    { id: "user-1", parentId: undefined, text: "帮我检查项目", originalIndex: 0 },
    { id: "service-reply", parentId: "user-1", text: "检查完成。", originalIndex: 2 },
  ]);
});

test("message flow layout grows vertically and marks the latest message active", () => {
  const nodes = buildConversationMessageNodes({
    sessionId: "session-1",
    messages: [
      { type: "user_prompt", prompt: "第一问", historyId: "user-1" },
      {
        type: "assistant",
        uuid: "assistant-1",
        message: { role: "assistant", content: [{ type: "text", text: "第一答" }] },
      },
      { type: "user_prompt", prompt: "第二问", historyId: "user-2" },
    ] as unknown as StreamMessage[],
    running: true,
    awaitingInput: true,
  });
  const layout = buildConversationMessageFlowLayout(nodes);

  assert.equal(layout.nodes.length, 3);
  assert.equal(layout.edges.length, 2);
  assert.equal(layout.branchCount, 1);
  assert.ok(layout.nodes[1]!.y > layout.nodes[0]!.y);
  assert.equal(layout.nodes[2]!.active, true);
  assert.equal(layout.nodes[2]!.awaitingInput, true);
  assert.ok(layout.nodes.every((node) => node.onActivePath));
});

test("live assistant output is projected as a pending message node", () => {
  const nodes = buildConversationMessageNodes({
    sessionId: "session-1",
    messages: [{ type: "user_prompt", prompt: "继续", historyId: "user-1" }] as unknown as StreamMessage[],
    sessionModel: "claude-sonnet-4-5",
    running: true,
    awaitingInput: false,
    partialMessage: "正在处理当前任务",
  });

  assert.equal(nodes.length, 2);
  assert.equal(nodes[1]?.role, "assistant");
  assert.equal(nodes[1]?.status, "pending");
  assert.equal(nodes[1]?.live, true);
});
