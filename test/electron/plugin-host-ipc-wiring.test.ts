import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const mainSource = readFileSync("src/electron/main.ts", "utf8");
const preloadSource = readFileSync("src/electron/preload.cts", "utf8");
const bridgeShimSource = readFileSync("src/ui/dev-electron-shim.ts", "utf8");

test("plugin host IPC is available in Electron and the development bridge", () => {
  assert.match(mainSource, /ipcMainHandle\("plugin-host:snapshot", async \(\) => getPluginHost\(\)\.snapshot\(\)\)/);
  assert.match(mainSource, /ipcMainHandle\("plugin-host:invoke", async \(_event: IpcMainInvokeEvent, input: unknown\) =>/);
  assert.match(mainSource, /if \(channel === "plugin-host:invoke"\)/);
  assert.doesNotMatch(mainSource, /channel\.startsWith\("backend-dataset:"\)/);
  assert.match(preloadSource, /pluginHost: \{\s*snapshot: \(\) => ipcInvoke\("plugin-host:snapshot"\),\s*invoke: \(pluginId: string, channel: string, payload\?: unknown\) =>\s*ipcInvoke\("plugin-host:invoke", \{ pluginId, channel, payload \}\),\s*reload: \(\) => ipcInvoke\("plugin-host:reload"\),\s*\}/);
  assert.match(bridgeShimSource, /pluginHost: \{\s*snapshot: async \(\) => await invokeBridge\("invoke", "plugin-host:snapshot"\),/);
  assert.match(bridgeShimSource, /invokeBridge\("invoke", "plugin-host:invoke", \{ pluginId, channel, payload \}\)/);
});
