import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const ipcHandlersSource = readFileSync("src/electron/ipc-handlers.ts", "utf8");

function getContinueBranch(): string {
  return ipcHandlersSource.slice(
    ipcHandlersSource.indexOf('if (event.type === "session.continue")'),
    ipcHandlersSource.indexOf('if (event.type === "session.set_model")'),
  );
}

test("session continue resumes an existing provider session with a thin prompt", () => {
  const continueBranch = getContinueBranch();

  assert.match(continueBranch, /const supportsResume = config \? supportsRemoteSessionResume\(config\) : true;/);
  assert.match(
    continueBranch,
    /const canUseRemoteResume = Boolean\(session\.claudeSessionId\)[\s\S]*?&& \(supportsResume \|\| canUseFigmaOAuthCallbackResume\)[\s\S]*?&& !switchedModel[\s\S]*?&& !replacingHistoryId[\s\S]*?&& !providerResumeBlockedByEmptySuccess;/,
  );
  assert.match(continueBranch, /const thinResumePrompt = isFigmaOAuthCallback \? storagePrompt : agentPrompt;/);
  assert.match(
    continueBranch,
    /const prompt = canUseRemoteResume\s*\? thinResumePrompt\s*: continuationPayload\?\.prompt \?\? thinResumePrompt;/,
  );
  assert.match(
    continueBranch,
    /const resumeSessionId = canUseRemoteResume\s*\? session\.claudeSessionId\s*: undefined;/,
  );
  assert.match(
    continueBranch,
    /continuationSummary: canUseRemoteResume\s*\? session\.continuationSummary\s*:/,
  );
  assert.match(
    continueBranch,
    /continuationSummaryMessageCount: canUseRemoteResume\s*\? session\.continuationSummaryMessageCount\s*:/,
  );
});

test("session continue avoids provider resume when history or model identity changed", () => {
  const continueBranch = getContinueBranch();

  assert.match(
    continueBranch,
    /const switchedModel = Boolean\([\s\S]*?selectedModel\.trim\(\) !== previousModel\.trim\(\)[\s\S]*?\);/,
  );
  assert.match(continueBranch, /&& !switchedModel/);
  assert.match(continueBranch, /&& !replacingHistoryId/);
});

test("session continue rebuilds and automatically resumes stateless context after an empty provider result", () => {
  const continueBranch = getContinueBranch();

  assert.match(
    continueBranch,
    /const providerResumeBlockedByEmptySuccess = shouldBypassProviderResumeAfterEmptySuccess\(historyMessagesForRun\);/,
  );
  assert.match(continueBranch, /&& !providerResumeBlockedByEmptySuccess/);
  assert.match(ipcHandlersSource, /const MAX_EMPTY_SUCCESS_RECOVERY_ATTEMPTS = 1;/);
  assert.match(continueBranch, /let emptySuccessRecoveryAttempts = 0;/);
  assert.match(continueBranch, /if \(emptySuccessRecoveryAttempts >= MAX_EMPTY_SUCCESS_RECOVERY_ATTEMPTS\)/);
  assert.match(continueBranch, /emptySuccessRecoveryAttempts \+= 1;/);
  assert.match(continueBranch, /const recoverEmptySuccess = async \(\): Promise<boolean> =>/);
  assert.match(continueBranch, /forceCompression: true,/);
  assert.match(continueBranch, /claudeSessionId: undefined,/);
  assert.match(continueBranch, /promptOrigin: \{ kind: "auto-continuation" \}/);
  const recoveryRunStart = continueBranch.indexOf("const recoveryHandle = await runClaude({");
  const recoveryRunEnd = continueBranch.indexOf("rememberRunnerHandle(session.id, recoveryHandle", recoveryRunStart);
  const recoveryRun = continueBranch.slice(recoveryRunStart, recoveryRunEnd);
  assert.match(recoveryRun, /onEmptySuccess: recoverEmptySuccess,/);
  assert.match(continueBranch, /onEmptySuccess: recoverEmptySuccess,/);
});

test("session continue falls back to stateless history when no provider session exists", () => {
  const continueBranch = getContinueBranch();

  assert.ok(
    continueBranch.indexOf("const continuationPayload = buildStatelessContinuationPayload(") < continueBranch.indexOf("runClaude({"),
    "session.continue should rebuild the stateless prompt before dispatching the next run",
  );
  assert.match(
    continueBranch,
    /const continuationPayload = canUseRemoteResume\s*\? null\s*: buildStatelessContinuationPayload\(/,
  );
});
