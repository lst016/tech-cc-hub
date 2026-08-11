import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("core renderer hydration IPC is registered before the packaged window loads", () => {
  const mainSource = readFileSync("src/electron/main.ts", "utf8");

  const handlerDefinitionIndex = mainSource.indexOf("function registerCoreRendererIpcHandlers");
  const registerIndex = mainSource.indexOf("registerCoreRendererIpcHandlers();");
  const readyIndex = mainSource.indexOf('app.on("ready"');

  assert.ok(handlerDefinitionIndex >= 0, "core renderer IPC handler definition must exist");
  assert.ok(registerIndex >= 0, "core renderer IPC registration must exist");
  assert.ok(readyIndex >= 0, "main process must have an app ready handler");
  assert.ok(registerIndex < readyIndex, "core renderer IPC must register before the window can load");
  assert.match(
    mainSource.slice(handlerDefinitionIndex, registerIndex),
    /ipcMainHandle\("get-global-config"/,
    "global settings read IPC must register before the initial renderer effect",
  );
});

test("session startup hydration does not wait for the event subscription and retries an empty first result", () => {
  const appSource = readFileSync("src/ui/App.tsx", "utf8");
  const effectStart = appSource.indexOf("const loadSessionsDirectly = (allowEmptyRetry = true)");
  const effectEnd = appSource.indexOf("  useEffect(() => {", effectStart + 1);
  const effectSource = appSource.slice(effectStart, effectEnd < 0 ? undefined : effectEnd);

  assert.doesNotMatch(effectSource, /if \(!connected\) return/);
  assert.match(effectSource, /SESSION_STARTUP_RETRY_DELAY_MS/);
  assert.match(effectSource, /loadSessionsDirectly\(false\)/);
});
