function cleanText(value) {
  if (typeof value !== "string") return "";
  return value.replace(/\r\n/g, "\n").trim();
}

function internalBrowserRules() {
  return [
        "- **Phase 12 工作流测试必须使用 tech-cc-hub 内置浏览器**：优先调用 `mcp__tech-cc-hub-browser__browser_open_page`、`browser_snapshot_interactive`、`browser_click_element`、`browser_fill_element`、`browser_fetch_logs` 等内置浏览器工具",
    "- 用户 Chrome / `login-state-assistant` 只允许作为登录态来源；页面打开、菜单进入、点击、填写、断言、网络检查全部在 tech-cc-hub 内置 BrowserView 完成",
    "- **禁止**为本流程启动或连接外部 Chrome、Chrome DevTools、Playwright 外部浏览器或其他外置浏览器 MCP；如果内置浏览器或登录态不可用，明确报告 blocked，不要切换外部浏览器兜底",
  ];
}

export function injectRequirementBody(prompt, requirementBody) {
  const body = cleanText(requirementBody);
  if (!body) return prompt;
  return String(prompt || "").replace(
    /## 需求正文（当作 Phase 1 的 markdown_text）\n[\s\S]*?(?=\n## 期望你的第一步)/,
    `## 需求正文（当作 Phase 1 的 markdown_text）\n${body}\n\n`,
  );
}

export function buildFeishuProjectWorkflowPrompt({ task, workspace }) {
  const title = cleanText(task.taskContent) || "（无标题任务）";
  const taskId = cleanText(task.taskId) || "—";
  const projectKey = cleanText(task.projectId) || "—";
  const nodeName = cleanText(task.sprintName);
  return [
    "请按 skill `workflow-doc-to-code-v2`（manage-workflow-v2）的**本地子集**执行本飞书项目任务。",
    "",
    "## 硬性约束",
    `- 工作区已指定：\`${workspace.workspaceCwd}\`（飞书项目空间：${workspace.projectName || projectKey}）`,
    "- 不要切换到其他仓库目录；`project_info.workspace_root` / `backend_root` 均基于此目录解析",
    "- **跳过** Phase 5–7 中批量新建工作项、IM 汇报等与本任务无关的步骤",
    "- 状态/字段回写优先使用已配置的**飞书项目官方 MCP**（`FeishuProjectMcp` / `update_field`、`add_comment`、`transition_state`、`transition_node`）；不可用时给出草稿并说明未回写",
    "- **不要**调用 Teambition / teambtion-task 的 `_authed` 回写工具",
    "- **必须执行**：Phase 1 需求理解 → **Phase 2 项目代码分析（含 docs/）** → Phase 3–4 功能清单（对话确认）→ Phase 8–12（项目定位、修改日志归档、改代码、自测）",
    "- 若本机已安装 `workflow-doc-to-code-v2`，优先读取并遵循其 SKILL.md",
    ...internalBrowserRules(),
    "",
    "## 飞书项目工作项",
    `- work_item_id: ${taskId}`,
    `- 标题: ${title}`,
    `- 空间 project_key: ${projectKey}`,
    `- 空间名: ${task.projectName || "—"}`,
    `- 类型: ${task.taskTypeName || "—"}`,
    `- 节点: ${nodeName || "—"}`,
    `- 状态: ${task.taskStatusName || "—"}`,
    `- 排期: ${task.startDate || "—"} ~ ${task.dueDate || "—"}`,
    `- 链接: ${task.viewUrl || "—"}`,
    "",
    "## 需求正文（当作 Phase 1 的 markdown_text）",
    nodeName ? `${title}（当前节点：${nodeName}）` : title,
    "",
    "## 期望你的第一步",
    "1. 确认工作区与技术栈",
    "2. 检查 `backend_root/docs/`",
    "3. 给出功能清单与文件级影响评估",
    "4. 停下来等我确认后再改代码",
  ].join("\n");
}

export function buildRequirementWorkflowPrompt({ task, workspace }) {
  const title = cleanText(task.taskContent) || "（无标题任务）";
  const taskId = cleanText(task.taskId) || "—";
  return [
    "请按 skill `workflow-doc-to-code-v2`（manage-workflow-v2）的 **v2 local subset** 执行本 Teambition 任务。",
    "",
    "## 硬性约束",
    `- 工作区已指定：\`${workspace.workspaceCwd}\`（Teambition 项目：${workspace.projectName || workspace.projectId}）`,
    "- 不要切换到其他仓库目录",
    "- **跳过** Phase 5–7（需求人确认、批量创建飞书项目工作项、IM 汇报）",
    "- **跳过** Phase 13–14 中依赖飞书项目的状态回写；完成后在本会话直接汇报结果与风险",
    ...internalBrowserRules(),
    "",
    "## Teambition 任务",
    `- taskId: ${taskId}`,
    `- 标题: ${title}`,
    `- 项目: ${task.projectName || task.projectId || "—"}`,
    `- 类型: ${task.taskTypeName || "—"}`,
    `- 状态: ${task.taskStatusName || "—"}`,
    `- 截止: ${task.dueDate || "—"}`,
    `- 链接: ${task.viewUrl || "—"}`,
    "",
    "## 需求正文（当作 Phase 1 的 markdown_text）",
    title,
    "",
    "## 期望你的第一步",
    "1. 确认工作区与技术栈",
    "2. 给出功能清单与影响评估",
    "3. 停下来等我确认后再改代码",
  ].join("\n");
}

export function buildBugFixWorkflowPrompt({ task, workspace }) {
  const title = cleanText(task.taskContent) || "（无标题缺陷）";
  const taskId = cleanText(task.taskId) || "unknown";
  const bugLogPath = `.tech/bug-logs/${taskId}.md（无 .tech 时回退 bug-logs/${taskId}.md）`;
  return [
    "请按 skill `workflow-doc-to-code-v2`（manage-workflow-v2）的 **Bug 子集** 执行本 Teambition 缺陷。",
    "",
    "## 硬性约束",
    `- 工作区已指定：\`${workspace.workspaceCwd}\`（Teambition 项目：${workspace.projectName || workspace.projectId}）`,
    "- 严格遵循 **Bug 子集**：强制 Phase 8.5（读 bug-logs 复盘）与 Phase 9.5（写 bug-logs 归档）",
    `- 日志目录：有 \`.tech/\` 时用 \`.tech/bug-logs/\`；否则回退根目录 \`bug-logs/\``,
    `- 本条归档路径：\`${bugLogPath}\``,
    ...internalBrowserRules(),
    "",
    "## Teambition 任务",
    `- taskId: ${taskId}`,
    `- 标题: ${title}`,
    `- 链接: ${task.viewUrl || "—"}`,
    "",
    "## 需求正文（当作 Phase 1 的 markdown_text）",
    title,
    "",
    "## 期望你的第一步",
    "1. Phase 8.5 历史 bug-logs 复盘",
    "2. 定位根因并修复",
    "3. Phase 9.5 写入 bug-logs 复盘主档",
  ].join("\n");
}

export function buildFeishuBugFixWorkflowPrompt({ task, workspace }) {
  const title = cleanText(task.taskContent) || "（无标题缺陷）";
  const taskId = cleanText(task.taskId) || "unknown";
  const projectKey = cleanText(task.projectId) || "—";
  const bugLogPath = `.tech/bug-logs/${taskId}.md（无 .tech 时回退 bug-logs/${taskId}.md）`;
  return [
    "请按 skill `workflow-doc-to-code-v2`（manage-workflow-v2）的 **Bug 子集** 执行本飞书项目缺陷。",
    "",
    "## 硬性约束",
    `- 工作区已指定：\`${workspace.workspaceCwd}\`（飞书项目空间：${workspace.projectName || projectKey}）`,
    "- 严格遵循 **Bug 子集**：强制 Phase 8.5 / 9.5",
    "- **不要**调用 Teambition / teambtion-task 的 `_authed` 回写工具",
    "- **不要**为了「填库」去改飞书自定义字段；本地 bug-logs 即为复盘主档",
    `- 本条归档路径：\`${bugLogPath}\``,
    ...internalBrowserRules(),
    "",
    "## 飞书项目缺陷",
    `- work_item_id: ${taskId}`,
    `- 标题: ${title}`,
    `- 空间: ${task.projectName || projectKey}`,
    `- 链接: ${task.viewUrl || "—"}`,
    "",
    "## 需求正文（当作 Phase 1 的 markdown_text）",
    title,
    "",
    "## 期望你的第一步",
    "1. Phase 8.5 历史 bug-logs 复盘",
    "2. 定位根因并修复",
    "3. Phase 9.5 写入 bug-logs 复盘主档",
  ].join("\n");
}

export function buildPendingFillPrompt({ kind, tasks }) {
  const labels = {
    "bug-remarks": "Bug 备注三字段",
    "task-types": "任务类型",
    "deadline-reasons": "延期原因",
    "web-page-types": "网页类型",
  };
  const scopeLabel = tasks.length > 1 ? `${tasks.length} 条任务` : "该任务";
  const lines = tasks.map((task, index) => (
    `${index + 1}. ${cleanText(task.taskContent) || "（无标题）"} (${cleanText(task.taskId) || "—"})`
  ));
  return [
    `请协助填写${scopeLabel}的 **${labels[kind] || kind}**（Teambition / teambtion-task）。`,
    "",
    "- 本会话只做 Teambition 备注字段填写，不要改代码、不要跑 workflow-doc-to-code",
    "- 先列出可选枚举并与我确认，再调用 `_authed` 回写工具",
    "",
    "## 任务列表",
    ...lines,
  ].join("\n");
}

export function sessionTitleHint(task, prefix = "") {
  const raw = cleanText(task?.taskContent) || `${prefix || "任务"}`;
  const compact = raw.replace(/\s+/g, " ");
  return compact.length > 36 ? `${compact.slice(0, 36)}…` : compact;
}

export function isBugLikeTask(task) {
  const typeName = cleanText(task?.taskTypeName).toLowerCase();
  const content = cleanText(task?.taskContent).toLowerCase();
  return /bug|缺陷|issue/.test(typeName) || /【?bug】?|缺陷/.test(content);
}
