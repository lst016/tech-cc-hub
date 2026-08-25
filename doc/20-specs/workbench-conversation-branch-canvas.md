---
doc_id: "SPEC-WORKBENCH-CONVERSATION-MESSAGE-FLOW"
title: "当前任务消息流右侧视图"
doc_type: "technical-spec"
layer: "L2"
status: "implemented"
version: "1.0.0"
last_updated: "2026-08-21"
---

# 当前任务消息流右侧视图

## 1. 需求定义

参考 Cherry Studio 的“分支管理”界面，在 tech-cc-hub 右侧工作区展示**当前打开任务内部的消息流**。

这里的节点是用户消息和助手消息，不是 Session：

```text
[用户消息]
    ↓
[助手消息]
    ↓
[用户消息]
    ↓
[助手消息]
```

本功能只提供当前任务的可视化和消息定位，不创建新任务、不切换到 Fork Session，也不新增 Session 谱系数据库。

## 2. 用户界面

右侧工作区固定显示“分支管理”Tab：

- 顶部展示当前任务标题、分支数量和消息节点数量；
- 用户消息使用浅绿色卡片；
- 助手消息使用浅蓝色卡片；
- 当前或等待输入节点使用琥珀色强调；
- 节点展示角色、模型、消息摘要、状态和时间；
- 画布支持缩放、平移、定位当前节点和缩略图；
- 点击节点只滚动并定位中央聊天区的原消息。

## 3. 数据来源

唯一数据源是当前 `activeSessionId` 对应的 `SessionView.messages`：

```text
useAppStore.sessions[activeSessionId].messages
  → buildConversationMessageNodes()
  → buildConversationMessageFlowLayout()
  → ConversationMessageFlowPanel
```

消息投影规则：

- `user_prompt` → 用户节点；
- 包含可见文本正文的 SDK `assistant` → 助手节点；
- 纯 Tool 调用、工具过程、Usage、Prompt Ledger 等内部事件不形成消息节点；
- 流式助手正文投影为 `pending` 节点；
- Session 错误、运行中和权限等待状态投影到最后一个节点。

## 4. 明确非目标

- 不新增 `conversation_branches` 数据表；
- 不新增 `conversation.tree.*` IPC；
- 不把消息节点映射成独立 Session；
- 不改变已有 `session.fork` 功能；
- 不从当前画布创建、删除、重命名或归档 Session；
- 不为视觉画布引入新的第三方依赖。

## 5. 代码边界

```text
src/ui/features/conversation-tree/
├─ message-flow.ts
├─ layout.ts
├─ types.ts
├─ styles.css
└─ components/
   ├─ ConversationMessageFlowPanel.tsx
   ├─ ConversationMessageFlowCanvas.tsx
   ├─ ConversationMessageFlowNode.tsx
   └─ ConversationMessageFlowToolbar.tsx
```

虽然沿用已有 `conversation-tree` feature 目录以减少无关迁移，但其数据模型已经改为 Message Flow，不再包含 `sessionId` 节点或 Session 切换逻辑。

## 6. Cherry Studio 上游参考

```text
仓库：https://github.com/CherryHQ/cherry-studio
commit：a934bb0efe040488dc24d77bce664feca1355ab9
文件：src/renderer/pages/home/components/TopicBranchPanel.tsx
文件：src/renderer/components/chat/flow/TopicMessageFlowCanvas.tsx
文件：src/renderer/components/chat/flow/TopicMessageFlowNode.tsx
文件：src/renderer/components/chat/flow/TopicMessageFlowLegend.tsx
文件：src/renderer/components/chat/flow/topicMessageFlowLayout.ts
许可证：GNU AGPL-3.0
```

Cherry Studio 的核心语义是 `topicId → message tree → messageId`。本项目对应为 `activeSessionId → messages → originalIndex`，不会替换为 `Session tree → sessionId`。

## 7. 验收标准

1. 打开任意已有消息的任务，右侧显示用户/助手节点，而不是会话节点。
2. 节点数量随当前任务消息实时变化。
3. 点击节点后中央聊天区定位到对应消息，不创建或切换 Session。
4. 切换任务后，右侧标题和消息流同步更新。
5. Electron 真窗口完成缩放、平移、定位和窄宽度检查。
6. 源码中不存在此次功能新增的 `conversation.tree.*`、`conversation_branches` 或 `recordConversationFork` 链路。
