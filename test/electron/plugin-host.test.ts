import assert from "node:assert/strict";
import test from "node:test";

import { PluginHost } from "../../src/electron/libs/plugin-platform/plugin-host.js";
import { PluginRuntimeState } from "../../src/electron/libs/plugin-platform/plugin-runtime-state.js";

test("PluginHost blocks disabled plugins before invoking the runtime", async () => {
  let invoked = false;
  const host = new PluginHost({
    manager: {
      snapshot: () => [],
      invoke: async () => {
        invoked = true;
        return { ok: true, value: "unexpected" };
      },
      reload: async () => {},
    } as never,
    isPluginEnabled: () => false,
  });

  assert.deepEqual(await host.invoke("plugin-a", "channel", {}), {
    ok: false,
    error: { code: "PLUGIN_DISABLED", message: "Plugin plugin-a is disabled." },
  });
  assert.equal(invoked, false);
});

test("PluginRuntimeState routes a registered channel and clears it on deactivate", async () => {
  const runtime = new PluginRuntimeState({
    pluginId: "plugin-a",
    userDataPath: "C:/tmp/plugin-a",
    invokeHost: async <T = unknown>() => ({ ok: true as const, value: null as T }),
    logger: { info: () => {}, warn: () => {}, error: () => {} },
  });
  runtime.shell.registerChannel("echo", async (payload) => payload);
  runtime.markLoaded();

  assert.deepEqual(await runtime.invoke("echo", { value: 1 }), { ok: true, value: { value: 1 } });
  await runtime.deactivate();
  assert.deepEqual(await runtime.invoke("echo", {}), {
    ok: false,
    error: { code: "PLUGIN_NOT_LOADED", message: "Plugin plugin-a is not loaded." },
  });
});
