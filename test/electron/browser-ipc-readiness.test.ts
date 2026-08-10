import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("browser workbench IPC is registered before the renderer can restore a page", () => {
  const mainSource = readFileSync("src/electron/main.ts", "utf8");
  const browserIpcSource = readFileSync("src/electron/ipc/browser-workbench-ipc.ts", "utf8");
  const rendererLoadIndex = mainSource.indexOf("await loadRenderer(mainWindow)");
  const registrationIndex = mainSource.indexOf("registerBrowserWorkbenchIpcHandlers(ipcMainHandle");

  assert.ok(rendererLoadIndex >= 0, "expected the main renderer load");
  assert.ok(registrationIndex >= 0 && registrationIndex < rendererLoadIndex);
  assert.equal(browserIpcSource.match(/ipcMainHandle\("browser-open"/g)?.length, 1);
  assert.equal(browserIpcSource.match(/ipcMainHandle\("browser-set-bounds"/g)?.length, 1);
});
