import type { ProjectWorkspaceMap } from "../../../electron/libs/teambtion-task/project-workspace-map-store";
import type { RequirementWorkflowTaskInput } from "./build-requirement-workflow-prompt";

export type BugFixTaskInput = RequirementWorkflowTaskInput;

/**
 * TB「执行选中」时是否走 Bug 子集（与飞书项目无关）。
 * 优先看 TB 任务类型名；类型不明时再看标题关键词。
 * 注意：这不是备注里的 task_type（后台任务/网页任务…），而是 TB 工作项类型名启发式。
 */
export function isBugLikeTask(task: {
  taskTypeName?: string;
  taskContent?: string;
}): boolean {
  const typeName = (task.taskTypeName || "").toLowerCase();
  if (/bug|缺陷|故障/.test(typeName)) return true;
  const title = (task.taskContent || "").toLowerCase();
  return /bug|缺陷|故障|hotfix|线上问题/.test(title);
}

/**
 * 构造 Bug → workflow-doc-to-code-v2 子集 prompt。
 * 日志优先落在 `{workspace}/.tech/bug-logs/{taskId}.md`（无 `.tech` 时回退根目录），并用历史 bug-logs 做复盘。
 */
export function buildBugFixWorkflowPrompt(input: {
  task: BugFixTaskInput;
  workspace: ProjectWorkspaceMap;
}): string {
  const { task, workspace } = input;
  const title = (task.taskContent || "").trim() || "（无标题 Bug）";
  const taskId = (task.taskId || "").trim() || "unknown-task";
  const bugLogPath = `.tech/bug-logs/${taskId}.md（无 .tech 时回退 bug-logs/${taskId}.md）`;

  return [
    "请按 skill `workflow-doc-to-code-v2`（manage-workflow-v2）的 **Bug 子集** 执行本任务。",
    "",
    "mode: bug",
    "",
    "## 硬性约束",
    `- 工作区已指定：\`${workspace.workspaceCwd}\`（Teambition 项目：${workspace.projectName || workspace.projectId}）`,
    "- `project_info.workspace_root` / `backend_root` 均基于此目录解析；不要切到其他仓库",
    "- **跳过** Phase 5–7（需求人确认、批量创建飞书工作项、IM 汇报）",
    "- **跳过** Phase 13–14 中依赖飞书项目的状态回写；完成后在本会话汇报即可",
    "- 本任务是 **Bug 修复**（`mode: bug`），不是新需求：聚焦根因定位与最小修复面",
    "- 严格遵循 skill `workflow-doc-to-code-v2` 的 **Bug 子集**：强制 Phase 8.5（读 bug-logs 复盘）与 Phase 9.5（写 bug-logs 归档）",
    "- **Phase 2 / 项目分析**：必须产出含 workspace_root / backend_root 的 `project_info` + 缺陷相关文件级影响评估",
    "- **docs/**：若 `backend_root/docs/` 已存在则复用；Bug 模式允许跳过完整 9 章生成，但不得跳过 `project_info` 与影响评估。若 docs 缺失且影响面不清，可对相关模块做定向探查，不必全量生成 9 章",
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
    "## 本轮阶段（对齐 v2 Bug 子集，裁剪飞书）",
    "1. Phase 8 项目定位：确认技术栈与 workspace_root / backend_root（检查并尽量复用 docs/）",
    "2. Phase 8.5 历史 bug-logs 复盘",
    "3. 向我确认拟修改文件与回归点后，再 Phase 11 定位并修复代码（精简）",
    "4. Phase 12 自测（两步：① `derive-ui-test-cases`；② `local-runtime-ui-test` 用 `tech-cc-hub-login` 从 Chrome 扩展拉取登录态，再用 **tech-cc-hub 内置浏览器**按用例点测；禁止启动或连接外置 Chrome / chrome-devtools，不能跑通则写明未验证点）",
    "5. Phase 9.5 写入 bug-logs 复盘主档",
    "6. 回写 Teambition bug 备注（若可用 teambtion-task `_authed` MCP）：",
    "   - `batch_update_bug_remarks_authed`",
    `   - taskIds=\`${taskId}\``,
    "   - bugReasonType / bugSource / bugDesc 与日志一致",
    "   - MCP 不可用时：给出三字段草稿并说明未回写",
    "7. 向我汇报：根因、改动、历史复盘结论、风险、是否已回写（跳过飞书 Phase 5–7 / 14）",
    "",
    "## Teambition 任务",
    `- taskId: ${taskId}`,
    `- 标题: ${title}`,
    `- 项目: ${task.projectName || "—"} (${task.projectId || "—"})`,
    `- 类型: ${task.taskTypeName || "—"}`,
    `- 迭代: ${task.sprintName || "—"}`,
    `- 截止: ${task.dueDate || "—"}`,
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

export function buildBugFixSessionTitleHint(task: BugFixTaskInput): string {
  const raw = (task.taskContent || "").trim() || "Bug 修复";
  const compact = raw.replace(/\s+/g, " ");
  const body = compact.length > 30 ? `${compact.slice(0, 30)}…` : compact;
  return `fix: ${body}`;
}
