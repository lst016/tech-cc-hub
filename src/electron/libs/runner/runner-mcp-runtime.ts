import {
  filterEnabledBuiltinMcpServerNames,
  withAlwaysEnabledBuiltinMcpServers,
  type BuiltinMcpServerName,
} from "../../../shared/builtin-mcp-registry.js";
import { getBuiltinMcpServers } from "../builtin-mcp-servers.js";
import type { FigmaRestToolMode } from "../mcp-tools/figma-rest.js";

export type RunnerBuiltinMcpServerContext = {
  sessionId: string;
  cwd?: string;
  figmaToolMode?: FigmaRestToolMode;
};

/**
 * 效率策略只负责挑选“可能需要”的工具包；这里再按用户开关过滤，
 * 同时补回必须随会话存在的基础设施 MCP（例如能力目录）。
 */
export function resolveRunnerBuiltinMcpServerNames(
  serverNames: readonly BuiltinMcpServerName[],
  config: unknown,
): BuiltinMcpServerName[] {
  return filterEnabledBuiltinMcpServerNames(
    withAlwaysEnabledBuiltinMcpServers(serverNames),
    config,
  );
}

/**
 * 每次 MCP 连接重建都生成新实例，避免把上一轮会话的连接状态带入本轮。
 */
export function buildRunnerBuiltinMcpServers(
  context: RunnerBuiltinMcpServerContext,
  enabledServerNames: readonly BuiltinMcpServerName[],
) {
  return getBuiltinMcpServers(context, enabledServerNames);
}

/**
 * 仅在工具包集合真正变化时重连 MCP，避免追加消息时产生无意义的重连。
 */
export function builtinMcpServerSetsEqual(
  left: ReadonlySet<BuiltinMcpServerName>,
  right: ReadonlySet<BuiltinMcpServerName>,
): boolean {
  if (left.size !== right.size) {
    return false;
  }

  for (const serverName of left) {
    if (!right.has(serverName)) {
      return false;
    }
  }

  return true;
}
