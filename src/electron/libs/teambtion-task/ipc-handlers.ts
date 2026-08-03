// src/electron/libs/teambtion-task/ipc-handlers.ts
// -----------------------------------------------------------------------------
// 任务面板 IPC：Teambition + 飞书项目双数据源。
// token / MCP 连接仅在主进程；渲染进程一次 IPC 拿汇总与映射。
// -----------------------------------------------------------------------------

import { ipcMainHandle } from "../../util.js";
import { fetchTbTaskSummary, fetchTbTaskRequirementDetail, resetTbMcpClient, TbAuthError } from "./tb-mcp-client.js";
import { fetchFeishuProjectTaskSummary, fetchFeishuTaskRequirementDetail } from "./fp-mcp-client.js";
import { onWooAuthCredentialsChanged } from "../woo/woo-auth-accessor.js";
import {
  getProjectWorkspaceMapStore,
  type LinkProjectRefInput,
  type ProjectBindingView,
  type ProjectWorkspaceMap,
  type ProjectWorkspaceMapInput,
  type ResolveProjectWorkspaceInput,
} from "./project-workspace-map-store.js";
import {
  TB_BOARD_CAPABILITIES,
  type BoardTaskItem,
  type BoardTaskSummary,
  type TaskBoardProvider,
} from "./task-board-types.js";
import {
  buildRequirementDetailResult,
  type BoardTaskRequirementDetail,
} from "./task-requirement-detail.js";

/** @deprecated 兼容旧调用方；新代码用 BoardTaskSummary */
export type TbTaskSummaryPayload = Omit<BoardTaskSummary, "provider" | "capabilities" | "needsConfigGuide" | "configGuideUrl"> & {
  authed: boolean;
  success: boolean;
  message?: string;
  executing: BoardTaskSummary["executing"];
  today: BoardTaskSummary["today"];
  overdue: BoardTaskSummary["overdue"];
  defects: BoardTaskSummary["defects"];
  pending: BoardTaskSummary["pending"];
};

export type TaskBoardSummaryInput = {
  provider?: TaskBoardProvider;
};

export type TaskBoardTaskDetailInput = {
  provider?: TaskBoardProvider;
  task: BoardTaskItem;
};

export type TaskBoardMapListInput = {
  provider?: TaskBoardProvider;
};

function toTbPayload(summary: BoardTaskSummary): TbTaskSummaryPayload {
  return {
    authed: summary.authed,
    success: summary.success,
    message: summary.message,
    executing: summary.executing,
    today: summary.today,
    overdue: summary.overdue,
    defects: summary.defects ?? [],
    pending: summary.pending,
  };
}

async function fetchBoardSummary(provider: TaskBoardProvider): Promise<BoardTaskSummary> {
  if (provider === "feishu-project") {
    return await fetchFeishuProjectTaskSummary();
  }

  try {
    const summary = await fetchTbTaskSummary();
    return {
      provider: "tb",
      capabilities: TB_BOARD_CAPABILITIES,
      ...summary,
      defects: [],
    };
  } catch (error) {
    if (error instanceof TbAuthError) {
      return {
        provider: "tb",
        capabilities: TB_BOARD_CAPABILITIES,
        authed: false,
        success: false,
        message: error.message,
        executing: [],
        today: [],
        overdue: [],
        defects: [],
        pending: [],
      };
    }
    const message = error instanceof Error ? error.message : String(error);
    return {
      provider: "tb",
      capabilities: TB_BOARD_CAPABILITIES,
      authed: false,
      success: false,
      message,
      executing: [],
      today: [],
      overdue: [],
      defects: [],
      pending: [],
    };
  }
}

async function fetchBoardTaskDetail(input: TaskBoardTaskDetailInput): Promise<BoardTaskRequirementDetail> {
  const provider = input.provider === "feishu-project" ? "feishu-project" : "tb";
  const task = input.task;
  const taskId = (task.taskId || "").trim();
  const title = (task.taskContent || "").trim() || "（无标题任务）";

  if (!taskId) {
    return buildRequirementDetailResult({
      provider,
      taskId: "",
      title,
      fetched: false,
      fields: {
        viewUrl: task.viewUrl,
        rawError: "缺少 taskId，无法拉取详情",
      },
      requirementBody: title,
    });
  }

  if (provider === "feishu-project") {
    return await fetchFeishuTaskRequirementDetail({
      taskId,
      title,
      projectId: task.projectId,
      sourceTypeKey: task.sourceTypeKey,
      viewUrl: task.viewUrl,
    });
  }

  return await fetchTbTaskRequirementDetail({
    taskId,
    title,
    viewUrl: task.viewUrl,
  });
}

export function registerTeambtionTaskIpcHandlers(): void {
  // 兼容旧 API：仅 TB
  ipcMainHandle("teambtion-task:summary", async (): Promise<TbTaskSummaryPayload> => {
    return toTbPayload(await fetchBoardSummary("tb"));
  });

  ipcMainHandle(
    "task-board:summary",
    async (_event: unknown, input?: TaskBoardSummaryInput): Promise<BoardTaskSummary> => {
      const provider = input?.provider === "feishu-project" ? "feishu-project" : "tb";
      return await fetchBoardSummary(provider);
    },
  );

  ipcMainHandle(
    "task-board:task-detail",
    async (_event: unknown, input: TaskBoardTaskDetailInput): Promise<BoardTaskRequirementDetail> => {
      return await fetchBoardTaskDetail(input ?? { task: {} });
    },
  );

  ipcMainHandle(
    "teambtion-task:project-map:list",
    (_event: unknown, input?: TaskBoardMapListInput): ProjectWorkspaceMap[] => {
      return getProjectWorkspaceMapStore().list(input?.provider);
    },
  );

  ipcMainHandle(
    "task-board:project-bindings:list",
    (): ProjectBindingView[] => {
      return getProjectWorkspaceMapStore().listBindings();
    },
  );

  ipcMainHandle(
    "teambtion-task:project-map:upsert",
    (_event: unknown, input: ProjectWorkspaceMapInput): ProjectWorkspaceMap => {
      return getProjectWorkspaceMapStore().upsert(input);
    },
  );

  ipcMainHandle(
    "teambtion-task:project-map:remove",
    (_event: unknown, mapId: string): boolean => {
      return getProjectWorkspaceMapStore().remove(mapId);
    },
  );

  ipcMainHandle(
    "teambtion-task:project-map:set-default",
    (_event: unknown, mapId: string): ProjectWorkspaceMap | null => {
      return getProjectWorkspaceMapStore().setDefault(mapId);
    },
  );

  ipcMainHandle(
    "teambtion-task:project-map:resolve",
    (_event: unknown, input: ResolveProjectWorkspaceInput): ProjectWorkspaceMap | null => {
      return getProjectWorkspaceMapStore().resolve(input);
    },
  );

  ipcMainHandle(
    "task-board:project-ref:link",
    (_event: unknown, input: LinkProjectRefInput): ProjectBindingView | null => {
      return getProjectWorkspaceMapStore().linkRef(input);
    },
  );

  ipcMainHandle(
    "task-board:project-ref:unlink",
    (_event: unknown, input: { provider: TaskBoardProvider; projectId: string }): boolean => {
      return getProjectWorkspaceMapStore().removeRef(input.provider, input.projectId);
    },
  );

  onWooAuthCredentialsChanged(() => {
    resetTbMcpClient();
  });
}
