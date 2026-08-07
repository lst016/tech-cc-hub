import type { ProjectWorkspaceMap } from "../../../electron/libs/teambtion-task/project-workspace-map-store";

export type FeishuBugFixTaskInput = {
  taskId?: string;
  taskContent?: string;
  projectId?: string;
  projectName?: string;
  taskTypeName?: string;
  taskStatusName?: string;
  sprintName?: string;
  startDate?: string;
  dueDate?: string;
  viewUrl?: string;
};

/**
 * 飞书缺陷 → workflow-doc-to-code-v2 Bug 子集。
 * 强制写本地 bug-logs（有 `.tech/` 时优先 `.tech/bug-logs/`）；不回写 Teambition 库，也不强制回写飞书字段。
 */
export function buildFeishuBugFixWorkflowPrompt(input: {
  task: FeishuBugFixTaskInput;
  workspace: ProjectWorkspaceMap;
}): string {
  const { task, workspace } = input;
  const title = (task.taskContent || "").trim() || "（无标题缺陷）";
  const taskId = (task.taskId || "").trim() || "unknown-task";
  const projectKey = (task.projectId || "").trim() || "—";
  const bugLogPath = `.tech/bug-logs/${taskId}.md（无 .tech 时回退 bug-logs/${taskId}.md）`;

  return [
    "请按 skill `workflow-doc-to-code-v2`（manage-workflow-v2）的 **Bug 子集** 执行本飞书项目缺陷。",
    "",
    "mode: bug",
    "",
    "## 硬性约束",
    `- 工作区已指定：\`${workspace.workspaceCwd}\`（飞书项目空间：${workspace.projectName || projectKey}）`,
    "- `project_info.workspace_root` / `backend_root` 均基于此目录解析；不要切到其他仓库",
    "- **跳过** Phase 5–7（需求人确认、批量创建工作项、IM 汇报）",
    "- 本任务是 **Bug 修复**（`mode: bug`），不是新需求：聚焦根因定位与最小修复面",
    "- 严格遵循 skill `workflow-doc-to-code-v2` 的 **Bug 子集**：强制 Phase 8.5（读 bug-logs 复盘）与 Phase 9.5（写 bug-logs 归档）",
    "- **Phase 2 / 项目分析**：必须产出含 workspace_root / backend_root 的 `project_info` + 缺陷相关文件级影响评估",
    "- **docs/**：若 `backend_root/docs/` 已存在则复用；Bug 模式允许跳过完整 9 章生成，但不得跳过 `project_info` 与影响评估。若 docs 缺失且影响面不清，可对相关模块做定向探查，不必全量生成 9 章",
    "- **不要**调用 Teambition / teambtion-task 的 `_authed` 回写工具（无 TB 库可写）",
    "- **不要**为了「填库」去改飞书自定义字段；本地 bug-logs 即为复盘主档。若你主动用飞书 MCP 改状态/评论，须先征得我同意",
    "",
    "## Bug 日志与复盘（相对 workspace_root，强制）",
    `- 日志目录：有 \`.tech/\` 时用 \`.tech/bug-logs/\`；无 \`.tech/\` 时不要新建，回退根目录 \`bug-logs/\``,
    `- 本条日志：\`${bugLogPath}\``,
    "- **迁移**：若 `.tech/` 已存在，且根目录仍有 `bug-logs/` / `ai-change-logs/`，先移入 `.tech/`；源不存在则不要新建空目录",
    "- **Phase 8.5 修复前复盘（强制）**：",
    "  1. 按上述路径解析后阅读近期相关日志（按文件名/标题/模块关键词匹配）",
    "  2. 结合历史根因与风险，提示本次修复可能踩的坑、回归点",
    "  3. 若目录不存在或无相关日志，说明「无历史复盘可参考」后继续",
    "- **Phase 9.5 修复后归档（强制）**：创建或覆盖写入本条 bug-logs 文件",
    "- 可选 Phase 9：`ai-change-logs/` 技术变更档（有 `.tech/` 时写 `.tech/ai-change-logs/`）；**Bug 复盘主档以 bug-logs 为准**",
    "",
    "## 本轮阶段（对齐 v2 Bug 子集）",
    "1. Phase 8 项目定位：确认技术栈与 workspace_root / backend_root（检查并尽量复用 docs/）",
    "2. Phase 8.5 历史 bug-logs 复盘",
    "3. 向我确认拟修改文件与回归点后，再 Phase 11 定位并修复代码（精简）",
    "4. Phase 12 自测（两步：① `derive-ui-test-cases`；② `local-runtime-ui-test` 用 `tech-cc-hub-login` 从 Chrome 扩展拉取登录态，再用 **tech-cc-hub 内置浏览器**按用例点测；禁止启动或连接外置 Chrome / chrome-devtools，不能跑通则写明未验证点）",
    "5. Phase 9.5 写入 bug-logs 复盘主档",
    "6. 向我汇报：根因、改动、历史复盘结论、风险（无需 TB/飞书库回写）",
    "",
    "## 飞书项目缺陷",
    `- work_item_id: ${taskId}`,
    `- 标题: ${title}`,
    `- 空间 project_key: ${projectKey}`,
    `- 空间名: ${task.projectName || "—"}`,
    `- 类型: ${task.taskTypeName || "缺陷"}`,
    `- 节点: ${task.sprintName || "—"}`,
    `- 状态: ${task.taskStatusName || "—"}`,
    `- 排期: ${task.startDate || "—"} ~ ${task.dueDate || "—"}`,
    `- 链接: ${task.viewUrl || "—"}`,
    "",
    "## Bug 描述（当作需求输入）",
    title,
    "",
    "## bug-logs 模板",
    "```markdown",
    "---",
    `taskId: ${taskId}`,
    "date: YYYY-MM-DD HH:mm:ss",
    `title: ${title}`,
    "provider: feishu-project",
    `projectKey: ${projectKey}`,
    "bugReasonType: ",
    "bugSource: ",
    "status: fixed",
    "workflow: workflow-doc-to-code-v2/bug-subset",
    "---",
    "",
    "# Bug 复盘",
    "",
    "## 历史相关（来自 bug-logs/）",
    "",
    "## 根因",
    "",
    "## 修复说明",
    "",
    "## 变更文件",
    "",
    "## 风险与回归点",
    "",
    "## 后续跟进",
    "```",
  ].join("\n");
}

export function buildFeishuBugFixSessionTitleHint(task: FeishuBugFixTaskInput): string {
  const raw = (task.taskContent || "").trim() || "飞书缺陷";
  const compact = raw.replace(/\s+/g, " ");
  const titled = compact.startsWith("Bug") || compact.startsWith("缺陷") ? compact : `缺陷 ${compact}`;
  return titled.length > 36 ? `${titled.slice(0, 36)}…` : titled;
}
