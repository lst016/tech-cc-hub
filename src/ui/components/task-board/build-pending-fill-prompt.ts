import type { BoardPendingKind, BoardTaskItem } from "../../../electron/libs/teambtion-task/task-board-types";

/**
 * 待填字段枚举来源：teambtion-task/ddl（及服务端 TaskTypeEnum 校验口径）。
 * 系统会话只允许从下列枚举中选择，再调对应 `_authed` MCP 回写。
 * 支持批量：同一套枚举一次写入多个 taskId。
 */

export const BUG_REASON_TYPE_OPTIONS = [
  "后台任务",
  "网页任务",
  "接口任务",
  "需求梳理",
  "其他",
] as const;

export const BUG_SOURCE_OPTIONS = [
  "开发环境",
  "测试环境",
  "定向环境",
  "正式环境",
] as const;

export const BUG_DESC_OPTIONS = [
  "设备适配",
  "样式错乱",
  "翻译问题",
  "需求遗漏",
  "逻辑不全",
  "逻辑错误",
  "场景遗漏",
  "脏数据",
  "缺少配置",
  "技能生疏",
  "粗心大意",
  "环境同步",
  "需求变更",
  "配置错误",
  "Bug转需求",
] as const;

export const DEADLINE_REASON_OPTIONS = [
  "前端资源不全",
  "服务端资源不全",
  "优先级调整",
  "人力不足",
  "需求调整",
  "需求评估不足",
  "能力不足",
  "个人突发事件",
  "未及时更新状态",
] as const;

/** 与 TaskTypeEnum.getDesc 一致；不含 ddl 注释里的「其他」（服务端会拒） */
export const TASK_TYPE_OPTIONS = [
  "后台任务",
  "网页任务",
  "接口任务",
  "需求梳理",
] as const;

export const WEB_PAGE_TYPE_OPTIONS = [
  "落地页",
  "官网",
  "内嵌页",
  "非网页",
  "活动页",
  "其他",
] as const;

const FILLABLE_KINDS = new Set<BoardPendingKind>([
  "bug-remarks",
  "task-types",
  "deadline-reasons",
  "web-page-types",
]);

export function isPendingFillKind(kind: BoardPendingKind): boolean {
  return FILLABLE_KINDS.has(kind);
}

function formatOptionList(options: readonly string[]): string {
  return options.map((item, index) => `${index + 1}. ${item}`).join("\n");
}

function taskIdsCsv(tasks: BoardTaskItem[]): string {
  return tasks
    .map((task) => (task.taskId || "").trim())
    .filter(Boolean)
    .join(",");
}

function tasksBlock(tasks: BoardTaskItem[]): string {
  const lines = [
    `## 待填任务（共 ${tasks.length} 条）`,
    "默认对下列**全部**任务写入同一套枚举；若某条需要不同值，先向我说明要拆分的 taskId。",
    "",
  ];
  tasks.forEach((task, index) => {
    const taskId = (task.taskId || "").trim() || "—";
    const title = (task.taskContent || "").trim() || "（无标题）";
    lines.push(
      `${index + 1}. taskId=\`${taskId}\` · ${title}`,
      `   项目: ${task.projectName || "—"} · 截止: ${task.dueDate || "—"} · ${task.viewUrl || ""}`,
    );
  });
  return lines.join("\n");
}

function commonRules(batch: boolean): string[] {
  return [
    "## 硬性约束",
    "- 本会话只做 Teambition 备注字段填写，不要改代码、不要跑 workflow-doc-to-code",
    "- 必须使用 teambtion-task 的登录态 `_authed` MCP 工具回写；不要用姓名版工具",
    "- 枚举值必须与下列列表**完全一致**（逐字复制），禁止自造同义说法",
    "- 先向我展示选项并请我确认；确认后再调用 MCP；调用失败则原样汇报错误",
    batch
      ? "- **批量模式**：默认一次确认、一次 `batch_update_*` 写入全部 taskIds；不要拆成多次会话"
      : "- 回写成功后简要确认已写入的字段值即可结束",
    "- 回写成功后简要确认已写入的字段与条数即可结束",
  ];
}

export function buildPendingFillPrompt(input: {
  kind: BoardPendingKind;
  tasks: BoardTaskItem[];
}): string {
  const { kind, tasks } = input;
  const batch = tasks.length > 1;
  const ids = taskIdsCsv(tasks) || "（缺 taskId，先向我确认）";
  const scopeLabel = batch ? `这 ${tasks.length} 条任务` : "本任务";

  if (kind === "bug-remarks") {
    return [
      `请协助填写${scopeLabel}的 **Bug 备注三字段**（Teambition / teambtion-task）。`,
      "",
      ...commonRules(batch),
      "",
      tasksBlock(tasks),
      "",
      "## 可选枚举",
      "",
      "### bugReasonType（bug 原因分类）",
      formatOptionList(BUG_REASON_TYPE_OPTIONS),
      "",
      "### bugSource（bug 来源）",
      formatOptionList(BUG_SOURCE_OPTIONS),
      "",
      "### bugDesc（bug 原因描述）",
      formatOptionList(BUG_DESC_OPTIONS),
      "",
      "## 回写",
      "确认三项后调用：`batch_update_bug_remarks_authed`",
      `- taskIds=\`${ids}\`（逗号分隔，勿漏）`,
      "- 传入已确认的 bugReasonType / bugSource / bugDesc",
      "",
      "## 期望你的第一步",
      batch
        ? `列出三组枚举，确认将把同一套值写入全部 ${tasks.length} 条；未确认前不要调用 MCP。`
        : "列出三组枚举，请我逐项或一次选定；未确认前不要调用 MCP。",
    ].join("\n");
  }

  if (kind === "deadline-reasons") {
    return [
      `请协助填写${scopeLabel}的 **延期原因**（Teambition / teambtion-task）。`,
      "",
      ...commonRules(batch),
      "",
      tasksBlock(tasks),
      "",
      "## 可选枚举 · deadlineReason",
      formatOptionList(DEADLINE_REASON_OPTIONS),
      "",
      "## 回写",
      "确认后调用：`batch_update_deadline_reasons_authed`",
      `- taskIds=\`${ids}\``,
      "- 传入已确认的 deadlineReason",
      "",
      "## 期望你的第一步",
      batch
        ? `列出延期原因枚举，确认同一值写入全部 ${tasks.length} 条；未确认前不要调用 MCP。`
        : "列出延期原因枚举，请我选定；未确认前不要调用 MCP。",
    ].join("\n");
  }

  if (kind === "task-types") {
    return [
      `请协助填写${scopeLabel}的 **任务类型**（Teambition / teambtion-task）。`,
      "",
      ...commonRules(batch),
      "- 服务端会根据任务类型自动推导分工 divisionWork，无需我手填分工",
      "- 若选定「网页任务」，回写成功后提示：可能还需补「网页类型」（可再开填写会话）",
      "",
      tasksBlock(tasks),
      "",
      "## 可选枚举 · taskType",
      formatOptionList(TASK_TYPE_OPTIONS),
      "",
      "## 回写",
      "确认后调用：`batch_update_task_types_authed`",
      `- taskIds=\`${ids}\``,
      "- 传入已确认的 taskType（必须是上表之一）",
      "",
      "## 期望你的第一步",
      batch
        ? `列出任务类型枚举，确认同一值写入全部 ${tasks.length} 条；未确认前不要调用 MCP。`
        : "列出任务类型枚举，请我选定；未确认前不要调用 MCP。",
    ].join("\n");
  }

  return [
    `请协助填写${scopeLabel}的 **网页类型**（Teambition / teambtion-task）。`,
    "",
    ...commonRules(batch),
    "",
    tasksBlock(tasks),
    "",
    "## 可选枚举 · webPageType",
    formatOptionList(WEB_PAGE_TYPE_OPTIONS),
    "",
    "## 回写",
    "确认后调用：`batch_update_web_page_types_authed`",
    `- taskIds=\`${ids}\``,
    "- 传入已确认的 webPageType",
    "",
    "## 期望你的第一步",
    batch
      ? `列出网页类型枚举，确认同一值写入全部 ${tasks.length} 条；未确认前不要调用 MCP。`
      : "列出网页类型枚举，请我选定；未确认前不要调用 MCP。",
  ].join("\n");
}

export function buildPendingFillSessionTitleHint(kind: BoardPendingKind, tasks: BoardTaskItem[]): string {
  const prefix =
    kind === "bug-remarks"
      ? "填Bug备注"
      : kind === "deadline-reasons"
        ? "填延期原因"
        : kind === "task-types"
          ? "填任务类型"
          : "填网页类型";
  if (tasks.length > 1) {
    return `${prefix}: 批量 ${tasks.length} 条`;
  }
  const raw = (tasks[0]?.taskContent || "").trim() || "待填任务";
  const compact = raw.replace(/\s+/g, " ");
  const body = compact.length > 28 ? `${compact.slice(0, 28)}…` : compact;
  return `${prefix}: ${body}`;
}
