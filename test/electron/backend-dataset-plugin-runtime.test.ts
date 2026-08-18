import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { PluginHost } from "../../src/electron/libs/plugin-platform/plugin-host.js";
import { PluginRuntimeManager } from "../../src/electron/libs/plugin-platform/plugin-runtime-manager.js";

test("backend dataset package activates through PluginHost and forwards only its declared channel", async () => {
  const userDataPath = await mkdtemp(join(tmpdir(), "tech-cc-hub-backend-dataset-plugin-"));
  const manager = new PluginRuntimeManager({
    pluginsRoot: resolve("plugins"),
    userDataPath,
    disabledPluginIds: () => [],
    invokeHost: async (pluginId, channel, payload) => ({ pluginId, channel, payload }),
    logger: () => {},
  });
  const host = new PluginHost({ manager, isPluginEnabled: () => true });

  try {
    await manager.start((manifest) => manifest.id === "techcc-backend-dataset");
    assert.deepEqual(host.snapshot(), [{ pluginId: "techcc-backend-dataset", status: "loaded" }]);
    const workflow = await host.invoke("techcc-backend-dataset", "command:backend-dataset.configure", undefined);
    assert.equal(workflow.ok, true);
    if (workflow.ok) {
      const launch = (workflow.value as { launch?: Record<string, unknown> }).launch;
      assert.equal(launch?.ui, "techcc-dataset-config");
      assert.match(String(launch?.requestId), /^[0-9a-f-]{36}$/);
    }
    assert.deepEqual(await host.invoke("techcc-backend-dataset", "backend-dataset:list-entities", {
      projectId: "project-1",
      folderId: "folder-1",
    }), {
      ok: true,
      value: {
        pluginId: "techcc-backend-dataset",
        channel: "backend-dataset:list-entities",
        payload: { projectId: "project-1", folderId: "folder-1" },
      },
    });
    assert.deepEqual(await host.invoke("techcc-backend-dataset", "unknown", {}), {
      ok: false,
      error: {
        code: "PLUGIN_CHANNEL_NOT_FOUND",
        message: "Plugin channel is not registered: unknown",
      },
    });
  } finally {
    await manager.stop();
    await rm(userDataPath, { recursive: true, force: true });
  }
});
