import {
  type EffortLevel,
  type PermissionResult,
  type ThinkingConfig,
} from "@anthropic-ai/claude-agent-sdk";
import { execFileSync } from "child_process";

import type { RuntimeOverrides } from "../../types.js";
import { getClaudeCodePath } from "../claude/claude-settings.js";
import { isExplicitDynamicWorkflowPrompt } from "../runtime-efficiency.js";

const CLAUDE_CODE_AUTO_TRUNCATE_ARGS: Record<string, string | null> = {
  "allow-auto-truncate": null,
};
let claudeCodeAutoTruncateSupport: boolean | null = null;

export type ToolPermissionPolicy = "interactive" | "unattended-auto-approve";

export type RunnerToolPermissionContext = {
  matchedAskRule?: { source: string; toolName: string; ruleContent?: string };
  blockedPath?: string;
  decisionReason?: string;
};

/**
 * 无人值守运行不能绕过需要人工确认的边界；返回 null 表示仍交给正常交互流程。
 */
export function resolveRunnerToolPermissionPolicy(
  policy: ToolPermissionPolicy,
  toolName: string,
  input: Record<string, unknown>,
  context: RunnerToolPermissionContext = {},
): PermissionResult | null {
  if (policy === "interactive") {
    return null;
  }
  if (toolName === "AskUserQuestion") {
    return { behavior: "deny", message: "Unattended scheduled tasks cannot answer interactive questions." };
  }
  if (context.matchedAskRule) {
    return { behavior: "deny", message: "A user-configured ask rule requires human approval; the unattended task was denied." };
  }
  if (context.blockedPath?.trim()) {
    return { behavior: "deny", message: "The SDK reported a blocked path that requires human approval; the unattended task was denied." };
  }
  if (/^mcp__/i.test(toolName)) {
    return { behavior: "deny", message: "Host and external MCP tools require interactive approval; the unattended task was denied." };
  }
  return { behavior: "allow", updatedInput: input };
}

/** Claude Code 是否支持自动截断只探测一次，避免每轮会话都启动一个子进程。 */
export function getClaudeCodeExtraArgs(): Record<string, string | null> | undefined {
  if (claudeCodeAutoTruncateSupport === null) {
    try {
      const claudePath = getClaudeCodePath();
      const help = claudePath
        ? execFileSync(claudePath, ["--help"], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
            timeout: 3000,
          })
        : "";
      claudeCodeAutoTruncateSupport = help.includes("--allow-auto-truncate");
    } catch {
      claudeCodeAutoTruncateSupport = false;
    }
  }

  return claudeCodeAutoTruncateSupport ? CLAUDE_CODE_AUTO_TRUNCATE_ARGS : undefined;
}

/** 将产品层的推理档位翻译为 Claude Agent SDK 的 options。 */
export function buildThinkingConfig(reasoningMode?: RuntimeOverrides["reasoningMode"]): ThinkingConfig | undefined {
  if (!reasoningMode) {
    return undefined;
  }
  return reasoningMode === "disabled" ? { type: "disabled" } : { type: "adaptive" };
}

/** Bedrock 目前不接受 xhigh，因此在该运行环境中降为 SDK 支持的 max。 */
export function buildEffortLevel(
  reasoningMode?: RuntimeOverrides["reasoningMode"],
  env?: Record<string, string | undefined>,
): EffortLevel | undefined {
  if (!reasoningMode || reasoningMode === "disabled") {
    return undefined;
  }
  return reasoningMode === "xhigh" && isBedrockRuntimeEnv(env) ? "max" : reasoningMode;
}

/** 根据用户开关和提示意图决定是否启用 Claude Code 动态工作流。 */
export function buildClaudeDynamicWorkflowSettings(
  prompt: string,
  reasoningMode?: RuntimeOverrides["reasoningMode"],
  workflowMode: RuntimeOverrides["workflowMode"] = "auto",
): { enableWorkflows?: true; disableWorkflows?: true; ultracode?: true } {
  if (workflowMode === "off") {
    return { disableWorkflows: true };
  }

  const wantsDynamicWorkflow = workflowMode === "force" || isExplicitDynamicWorkflowPrompt(prompt);
  return {
    enableWorkflows: true,
    ...(wantsDynamicWorkflow && reasoningMode === "xhigh" ? { ultracode: true } : {}),
  };
}

function isBedrockRuntimeEnv(env?: Record<string, string | undefined>): boolean {
  if (!env) {
    return false;
  }
  if (isTruthyEnvValue(env.CLAUDE_CODE_USE_BEDROCK)) {
    return true;
  }

  const model = env.ANTHROPIC_MODEL ?? env.ANTHROPIC_DEFAULT_MODEL ?? "";
  return /^(?:[a-z0-9-]+\.)?anthropic\.claude-/i.test(model);
}

function isTruthyEnvValue(value: string | undefined): boolean {
  return Boolean(value && /^(?:1|true|yes|on)$/i.test(value.trim()));
}
