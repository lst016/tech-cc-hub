import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildActivityWorkspaceTabs } from "../../src/ui/utils/activity-workspace-tabs.js";

test("right rail exposes a fixed current-task message-flow tab", () => {
  const tabs = buildActivityWorkspaceTabs({
    activeTab: "conversation-tree",
    showBrowserTab: false,
  });
  const flowTab = tabs.find((tab) => tab.id === "conversation-tree");

  assert.equal(flowTab?.label, "分支管理");
  assert.equal(flowTab?.title, "当前任务消息流");
  assert.equal(flowTab?.visible, true);
});

test("right panel consumes active Session messages and does not request a Session tree", () => {
  const appSource = readFileSync("src/ui/App.tsx", "utf8");
  const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");
  const panelSource = readFileSync(
    "src/ui/features/conversation-tree/components/ConversationMessageFlowPanel.tsx",
    "utf8",
  );

  assert.match(railSource, /<ConversationMessageFlowPanel/);
  assert.match(panelSource, /messages: session\.messages/);
  assert.match(appSource, /onSelectConversationMessage=\{scrollToMessageIndex\}/);
  assert.doesNotMatch(appSource, /conversation\.tree\.get/);
  assert.doesNotMatch(panelSource, /onSelectSession|sessionId: node/);
});
