// 任务面板统一模型：Teambition / 飞书项目共用壳，按能力矩阵裁剪差异区块。

export type TaskBoardProvider = "tb" | "feishu-project";

export type BoardTaskItem = {
  taskId?: string;
  taskContent?: string;
  isDone?: boolean;
  executorName?: string;
  projectId?: string;
  projectName?: string;
  taskTypeName?: string;
  taskStatusName?: string;
  dueDate?: string;
  startDate?: string;
  sprintId?: string;
  sprintName?: string;
  priority?: number | string;
  viewUrl?: string;
  /** 飞书原始工作项类型 key，如 story / issue */
  sourceTypeKey?: string;
};

export type BoardPendingKind =
  | "bug-remarks"
  | "task-types"
  | "deadline-reasons"
  | "web-page-types";

export type BoardPendingGroup = {
  kind: BoardPendingKind;
  label: string;
  count: number;
  items: BoardTaskItem[];
  message?: string;
};

export type BoardCapabilities = {
  executing: boolean;
  today: boolean;
  overdue: boolean;
  pending: boolean;
  bugWriteback: boolean;
  /** 飞书缺陷分区（可勾选执行，走 Bug 子集但不回写库） */
  defects: boolean;
};

export const TB_BOARD_CAPABILITIES: BoardCapabilities = {
  executing: true,
  today: true,
  overdue: true,
  pending: true,
  bugWriteback: true,
  defects: false,
};

export const FEISHU_PROJECT_BOARD_CAPABILITIES: BoardCapabilities = {
  executing: true,
  today: true,
  overdue: true,
  pending: false,
  bugWriteback: false,
  defects: true,
};

export type BoardTaskSummary = {
  provider: TaskBoardProvider;
  capabilities: BoardCapabilities;
  /** 数据源侧是否已具备可用凭据（TB=WOO；飞书=MCP 已配置且可连） */
  authed: boolean;
  success: boolean;
  message?: string;
  /** 飞书未配置 MCP 时为 true，UI 展示引导卡 */
  needsConfigGuide?: boolean;
  configGuideUrl?: string;
  executing: BoardTaskItem[];
  today: BoardTaskItem[];
  overdue: BoardTaskItem[];
  /** 飞书缺陷；TB 恒为空 */
  defects: BoardTaskItem[];
  pending: BoardPendingGroup[];
};

export const FEISHU_PROJECT_MCP_CONFIG_URL =
  "https://project.feishu.cn/b/mcp?lang=zh-CN&open_in_browser=true";

export const FEISHU_PROJECT_MCP_ENDPOINT_DEFAULT = "https://project.feishu.cn/mcp_server/v1";
