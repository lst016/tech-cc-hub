import assert from "node:assert/strict";
import test from "node:test";

import { registerBrowserWorkbenchIpcHandlers } from "../../src/electron/ipc/browser-workbench-ipc.js";

const browserState = {
  url: "",
  loading: false,
  canGoBack: false,
  canGoForward: false,
  annotationMode: false,
};

test("DevTools controls target the active Demo manager instead of the normal workbench", async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const calls: string[] = [];
  const normalManager = {
    openDevTools: () => { calls.push("normal:open"); return { opened: true }; },
    closeDevTools: () => { calls.push("normal:close"); return { opened: false }; },
    isDevToolsOpened: () => false,
  };
  const demoManager = {
    openDevTools: () => { calls.push("demo:open"); return { opened: true }; },
    closeDevTools: () => { calls.push("demo:close"); return { opened: false }; },
    isDevToolsOpened: () => true,
  };

  registerBrowserWorkbenchIpcHandlers(
    ((channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler);
    }) as never,
    {
      openBrowserWorkbench: () => browserState,
      closeBrowserWorkbench: () => browserState,
      hideAllBrowserWorkbenches: () => [],
      getBrowserWorkbench: () => normalManager as never,
      getInspectableBrowserWorkbench: () => demoManager as never,
    },
  );

  assert.deepEqual(await handlers.get("browser-open-devtools")?.({}, "session-1"), { opened: true });
  assert.equal(await handlers.get("browser-is-devtools-open")?.({}, "session-1"), true);
  assert.deepEqual(await handlers.get("browser-close-devtools")?.({}, "session-1"), { opened: false });
  assert.deepEqual(calls, ["demo:open", "demo:close"]);
});

test("browser bounds update both the active Demo surface and normal workbench", async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const updateOrder: string[] = [];
  const demoBounds: unknown[] = [];
  const browserBounds: unknown[] = [];

  registerBrowserWorkbenchIpcHandlers(
    ((channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler);
    }) as never,
    {
      openBrowserWorkbench: () => browserState,
      closeBrowserWorkbench: () => browserState,
      hideAllBrowserWorkbenches: () => [],
      getBrowserWorkbench: () => ({
        setBounds: (bounds: unknown) => {
          updateOrder.push("browser");
          browserBounds.push(bounds);
          return browserState;
        },
      }) as never,
      setActiveDemoBounds: (bounds) => {
        updateOrder.push("demo");
        demoBounds.push(bounds);
      },
    },
  );

  const bounds = { x: 30, y: 40, width: 700, height: 400 };
  const result = await handlers.get("browser-set-bounds")?.({}, bounds, "session-1");

  assert.deepEqual(demoBounds, [bounds]);
  assert.deepEqual(browserBounds, [bounds]);
  assert.deepEqual(updateOrder, ["browser", "demo"]);
  assert.equal(result, browserState);
});
