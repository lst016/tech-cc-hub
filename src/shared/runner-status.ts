export const RUNNER_NON_FAILURE_TERMINAL_REASONS = new Set([
  "completed",
  "background_requested",
  "tool_deferred",
]);

export function getRunnerTerminalReason(
  message: { terminal_reason?: unknown },
): string | undefined {
  return typeof message.terminal_reason === "string" && message.terminal_reason.trim()
    ? message.terminal_reason.trim()
    : undefined;
}

export function isSuccessfulRunnerResult(
  message: { type?: unknown; subtype?: unknown; terminal_reason?: unknown },
): boolean {
  if (message.type !== "result" || message.subtype !== "success") return false;
  const terminalReason = getRunnerTerminalReason(message);
  return terminalReason === undefined || RUNNER_NON_FAILURE_TERMINAL_REASONS.has(terminalReason);
}

type RunnerMessageOriginLike = {
  kind?: unknown;
  server?: unknown;
  from?: unknown;
  senderTaskId?: unknown;
  subkind?: unknown;
};

function readRunnerMessageOrigin(value: unknown): RunnerMessageOriginLike | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as RunnerMessageOriginLike
    : undefined;
}

export function isRunnerResultForPromptOrigin(
  message: { origin?: unknown },
  promptOrigin: RunnerMessageOriginLike,
): boolean {
  const resultOrigin = readRunnerMessageOrigin(message.origin);
  const resultKind = typeof resultOrigin?.kind === "string" ? resultOrigin.kind : undefined;
  const promptKind = typeof promptOrigin.kind === "string" ? promptOrigin.kind : undefined;
  if (!resultKind || !promptKind) return true;
  if (resultKind !== promptKind) return false;

  if (promptKind === "channel" && typeof promptOrigin.server === "string") {
    return resultOrigin?.server === promptOrigin.server;
  }
  if (promptKind === "peer" && typeof promptOrigin.from === "string") {
    return resultOrigin?.from === promptOrigin.from;
  }
  if (promptKind === "observer") {
    return resultOrigin?.from === promptOrigin.from
      && resultOrigin?.senderTaskId === promptOrigin.senderTaskId;
  }

  // task-notification subkind is intentionally not compared. SDK background
  // completions may omit it even when the scheduled prompt included it.
  return true;
}

export function getRunnerTerminalReasonLabel(reason: string | undefined): string | undefined {
  if (!reason || reason === "completed") return undefined;
  const labels: Record<string, string> = {
    background_requested: "已转入后台",
    tool_deferred: "工具已延后",
    blocking_limit: "触发阻断限制",
    rapid_refill_breaker: "触发速率保护",
    prompt_too_long: "提示词过长",
    image_error: "图像处理失败",
    model_error: "模型调用失败",
    api_error: "API 调用失败",
    malformed_tool_use_exhausted: "工具参数重试耗尽",
    aborted_streaming: "流式响应已中断",
    aborted_tools: "工具执行已中断",
    stop_hook_prevented: "停止钩子阻止完成",
    hook_stopped: "钩子终止了执行",
    max_turns: "达到最大轮次",
    budget_exhausted: "预算已用尽",
    structured_output_retry_exhausted: "结构化输出重试耗尽",
    tool_deferred_unavailable: "延后工具不可用",
    turn_setup_failed: "执行轮次初始化失败",
  };
  return labels[reason] ?? reason;
}

export function isEmptySuccessfulRunnerResult(
  message: { type?: unknown; subtype?: unknown; result?: unknown; terminal_reason?: unknown },
  hasAssistantTextActivity: boolean,
): boolean {
  return isSuccessfulRunnerResult(message) &&
    !hasAssistantTextActivity &&
    typeof message.result === "string" &&
    message.result.trim().length === 0;
}

export function shouldBypassProviderResumeAfterEmptySuccess(
  messages: ReadonlyArray<{
    type?: unknown;
    subtype?: unknown;
    result?: unknown;
    is_error?: unknown;
    terminal_reason?: unknown;
  }>,
): boolean {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message?.type !== "result") continue;
    return message.is_error !== true && isEmptySuccessfulRunnerResult(message, false);
  }
  return false;
}

/**
 * 助手本轮已明确停在「等人确认/补充」时，禁止未完成 plan 自动续跑，
 * 否则会把「Continue executing…」当成用户续聊，越过 Phase 3–4 确认门。
 */
export function isAssistantAwaitingUserInput(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  const asksForChineseConfirmation = /(?:\u9700\u8981\u6211|\u662f\u5426\u9700\u8981\u6211|\u8981\u4e0d\u8981\u6211).{0,80}(?:\u5417|\u4e48|\?|\uff1f)|(?:\u7b49\u5f85|\u7b49\u4f60|\u7b49\u60a8|\u4ecd\u5728\u7b49\u5f85).{0,80}(?:\u786e\u8ba4|\u56de\u590d|\u9009\u62e9|\u51b3\u5b9a|\u6388\u6743)|(?:\u4ecd\u9700|\u8fd8\u9700|\u9700).{0,20}(?:\u660e\u786e)?(?:\u786e\u8ba4|\u540c\u610f|\u6388\u6743)|(?:\u786e\u8ba4|\u540c\u610f|\u6388\u6743).{0,20}(?:\u540e|\u4e4b\u540e|\u624d).{0,40}(?:\u6267\u884c|\u7ee7\u7eed|\u540c\u6b65|\u66f4\u65b0)/u;
  if (asksForChineseConfirmation.test(normalized)) return true;
  const asksForChineseUserAction = /(?:\u7b49\u5f85|\u7b49\u4f60|\u7b49\u60a8|\u4ecd\u5728\u7b49\u5f85|\u8bf7(?:\u4f60|\u60a8)?|\u9700\u8981(?:\u4f60|\u60a8)).{0,100}(?:\u5207\u6362|\u5207\u5230|\u6253\u5f00|\u767b\u5f55|\u5b8c\u6210|\u63d0\u4f9b|\u8f93\u5165|\u9009\u62e9|\u64cd\u4f5c|\u8df3\u8f6c|\u8bbf\u95ee|\u6388\u6743|\u56de\u590d|\u4e0a\u4f20|\u7c98\u8d34|\u70b9\u51fb|\u586b\u5199)|(?:\u5b8c\u6210|\u64cd\u4f5c|\u63d0\u4f9b|\u56de\u590d|\u8f93\u5165|\u9009\u62e9|\u767b\u5f55|\u5207\u6362|\u5207\u5230).{0,40}(?:\u540e|\u4e4b\u540e).{0,40}(?:\u518d|\u624d)?(?:\u7ee7\u7eed|\u6267\u884c)/u;
  if (asksForChineseUserAction.test(normalized)) return true;
  return /请(?:您|你)?确认|请补充|需要(?:您|你)确认|等我确认|等待确认|确认后再|停下来等|关键问题|回复后继续|确认后继续|请先确认|补充上述|补充以上|请回答|before (?:I |we )?(?:proceed|continue|modify|write|start)|please confirm|awaiting (?:your )?confirmation|waiting for (?:your )?(?:confirm(?:ation)?|input|reply|decision)|need your (?:confirmation|input|decision)|do not (?:proceed|continue|start) until|after (?:you )?confirm/i.test(normalized);
}

export function shouldAutoContinueUnfinishedPlan(
  message: { type?: unknown; subtype?: unknown; result?: unknown; terminal_reason?: unknown },
  options: {
    backgroundActive: boolean;
    hasAssistantTextActivity: boolean;
    hasUnfinishedPlan: boolean;
    retryCount: number;
    maxRetries: number;
    /** 本轮助手正文（含 result / 最近 assistant text），用于识别「等人确认」 */
    lastAssistantText?: string;
  },
): boolean {
  const awaitingText = [
    typeof message.result === "string" ? message.result : "",
    options.lastAssistantText ?? "",
  ].filter(Boolean).join("\n");

  return !options.backgroundActive
    && options.hasUnfinishedPlan
    && options.retryCount < options.maxRetries
    && isSuccessfulRunnerResult(message)
    && !isEmptySuccessfulRunnerResult(message, options.hasAssistantTextActivity)
    && !isAssistantAwaitingUserInput(awaitingText);
}

export function shouldSuppressRunnerErrorAfterSuccessfulResult(hasEmittedSuccessfulResult: boolean): boolean {
  return hasEmittedSuccessfulResult;
}
