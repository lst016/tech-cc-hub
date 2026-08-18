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

test("navigation controls target the active Demo manager instead of the dormant normal workbench", async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const calls: string[] = [];
  const normalManager = {
    reload: () => { calls.push("normal:reload"); return browserState; },
    goBack: () => { calls.push("normal:back"); return browserState; },
    goForward: () => { calls.push("normal:forward"); return browserState; },
    getState: () => { calls.push("normal:state"); return browserState; },
  };
  const demoManager = {
    reload: () => { calls.push("demo:reload"); return browserState; },
    goBack: () => { calls.push("demo:back"); return browserState; },
    goForward: () => { calls.push("demo:forward"); return browserState; },
    getState: () => { calls.push("demo:state"); return browserState; },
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

  await handlers.get("browser-reload")?.({}, "session-1");
  await handlers.get("browser-back")?.({}, "session-1");
  await handlers.get("browser-forward")?.({}, "session-1");
  await handlers.get("browser-state")?.({}, "session-1");

  assert.deepEqual(calls, ["demo:reload", "demo:back", "demo:forward", "demo:state"]);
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

test("browser bounds do not wake the hidden normal workbench while Demo owns the surface", async () => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const calls: string[] = [];
  const demoManager = {
    setBounds: () => {
      calls.push("demo-manager");
      return browserState;
    },
  };

  registerBrowserWorkbenchIpcHandlers(
    ((channel: string, handler: (...args: unknown[]) => unknown) => {
      handlers.set(channel, handler);
    }) as never,
    {
      openBrowserWorkbench: () => browserState,
      closeBrowserWorkbench: () => browserState,
      hideAllBrowserWorkbenches: () => [],
      getBrowserWorkbench: () => ({
        setBounds: () => {
          calls.push("normal-manager");
          return browserState;
        },
      }) as never,
      getInspectableBrowserWorkbench: () => demoManager as never,
      setActiveDemoBounds: () => { calls.push("demo-surface"); },
    },
  );

  await handlers.get("browser-set-bounds")?.({}, { x: 30, y: 40, width: 700, height: 400 }, "session-1");

  assert.deepEqual(calls, ["demo-manager", "demo-surface"]);
});
