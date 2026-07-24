// UI-only 内置 MCP：用于设置页开关右侧「任务」栏。
// 当前不向 Agent 暴露工具；任务数据仍由 teambtion-task 主进程客户端拉取。
import {
  createSdkMcpServer,
  type McpSdkServerConfigWithInstance,
} from "@anthropic-ai/claude-agent-sdk";

export const TASK_BOARD_TOOL_NAMES = [] as const;

const TASK_BOARD_MCP_SERVER_NAME = "tech-cc-hub-task";
const TASK_BOARD_MCP_SERVER_VERSION = "1.0.0";

let mcpServer: McpSdkServerConfigWithInstance | null = null;

export function getTaskBoardMcpServer(): McpSdkServerConfigWithInstance {
  if (mcpServer) return mcpServer;
  mcpServer = createSdkMcpServer({
    name: TASK_BOARD_MCP_SERVER_NAME,
    version: TASK_BOARD_MCP_SERVER_VERSION,
    tools: [],
  });
  return mcpServer;
}
