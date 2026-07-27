// src/electron/libs/teambtion-task/ipc-handlers.ts
// -----------------------------------------------------------------------------
// teambtion-task 面板的 IPC 接线。面板渲染进程通过 window.electron.invoke 调用
// "teambtion-task:summary"，主进程聚合 _authed 工具查询后返回结构化任务汇总。
// token 由 tb-mcp-client 通过 woo-auth-accessor 注入 SSE header，不进渲染进程。
// -----------------------------------------------------------------------------

import { ipcMainHandle } from "../../util.js";
import { fetchTbTaskSummary, resetTbMcpClient, TbAuthError, type TbTaskSummary } from "./tb-mcp-client.js";
import { onWooAuthCredentialsChanged } from "../woo/woo-auth-accessor.js";
import {
  getProjectWorkspaceMapStore,
  type ProjectWorkspaceMap,
  type ProjectWorkspaceMapInput,
  type ResolveProjectWorkspaceInput,
} from "./project-workspace-map-store.js";

export type TbTaskSummaryPayload = {
  authed: boolean;
  success: boolean;
  message?: string;
  executing: TbTaskSummary["executing"];
  today: TbTaskSummary["today"];
  overdue: TbTaskSummary["overdue"];
  pending: TbTaskSummary["pending"];
};

export function registerTeambtionTaskIpcHandlers(): void {
  ipcMainHandle("teambtion-task:summary", async (): Promise<TbTaskSummaryPayload> => {
    try {
      return await fetchTbTaskSummary();
    } catch (error) {
      if (error instanceof TbAuthError) {
        return {
          authed: false,
          success: false,
          message: error.message,
          executing: [],
          today: [],
          overdue: [],
          pending: [],
        };
      }
      // 非 authed 类错误（网络、SSE 连接失败等），仍标记需要登录态但带原始 message。
      const message = error instanceof Error ? error.message : String(error);
      return {
        authed: false,
        success: false,
        message,
        executing: [],
        today: [],
        overdue: [],
        pending: [],
      };
    }
  });

  ipcMainHandle("teambtion-task:project-map:list", (): ProjectWorkspaceMap[] => {
    return getProjectWorkspaceMapStore().list();
  });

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

  // WOO 凭据变化时清掉缓存的 SSE 客户端，下次查询用最新 header 重连。
  onWooAuthCredentialsChanged(() => {
    resetTbMcpClient();
  });
}
