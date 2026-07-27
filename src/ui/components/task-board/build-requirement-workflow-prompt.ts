import type { ProjectWorkspaceMap } from "../../../electron/libs/teambtion-task/project-workspace-map-store";

export type RequirementWorkflowTaskInput = {
  taskId?: string;
  taskContent?: string;
  projectId?: string;
  projectName?: string;
  taskTypeName?: string;
  sprintName?: string;
  dueDate?: string;
  viewUrl?: string;
};

/**
 * 构造「需求任务 → workflow-doc-to-code-v2 子集」的会话 prompt。
 * 跳过飞书项目相关阶段；工作区由本地 project 映射给定。
 */
export function buildRequirementWorkflowPrompt(input: {
  task: RequirementWorkflowTaskInput;
  workspace: ProjectWorkspaceMap;
}): string {
  const { task, workspace } = input;
  const title = (task.taskContent || "").trim() || "（无标题任务）";
  const lines = [
    "请按 skill `workflow-doc-to-code-v2`（manage-workflow-v2）的**本地子集**执行本需求任务。",
    "",
    "## 硬性约束",
    `- 工作区已指定：\`${workspace.workspaceCwd}\`（Teambition 项目：${workspace.projectName || workspace.projectId}）`,
    "- 不要切换到其他仓库目录；`project_info.workspace_root` / `backend_root` 均基于此目录解析",
    "- **跳过** Phase 5–7（需求人确认、批量创建飞书项目工作项、IM 汇报）",
    "- **跳过** Phase 13–14 中依赖飞书项目的状态回写；完成后在本会话直接汇报结果与风险",
    "- **必须执行**：需求理解 → 项目代码分析 → 功能清单（在对话中向我确认）→ Phase 8–12（项目定位、`ai-change-logs/` 归档、改代码、自测）",
    "- Phase 9 修改日志不可跳过；落在 `backend_root/ai-change-logs/`",
    "- 若本机已安装该 skill，优先读取并遵循其 SKILL.md；若未安装，按上述阶段自行落地，不要阻塞等待飞书",
    "",
    "## Teambition 任务",
    `- taskId: ${task.taskId || "—"}`,
    `- 标题/内容: ${title}`,
    `- 项目: ${task.projectName || "—"} (${task.projectId || "—"})`,
    `- 类型: ${task.taskTypeName || "—"}`,
    `- 迭代: ${task.sprintName || "—"}`,
    `- 截止: ${task.dueDate || "—"}`,
    `- 链接: ${task.viewUrl || "—"}`,
    "",
    "## 需求正文（当作 Phase 1 的 markdown_text）",
    title,
    "",
    "## 期望你的第一步",
    "1. 确认工作区与技术栈（产出精简 project_info）",
    "2. 给出功能清单 + 文件级影响评估",
    "3. 停下来等我确认后再改代码",
  ];
  return lines.join("\n");
}

export function buildRequirementSessionTitleHint(task: RequirementWorkflowTaskInput): string {
  const raw = (task.taskContent || "").trim() || "需求任务";
  const compact = raw.replace(/\s+/g, " ");
  return compact.length > 36 ? `${compact.slice(0, 36)}…` : compact;
}
