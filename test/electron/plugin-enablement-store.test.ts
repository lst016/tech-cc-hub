import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { PluginEnablementStore } from "../../src/electron/libs/plugin-platform/plugin-enablement-store.js";

test("treats a missing enablement file as all plugins enabled", async () => {
  const root = await mkdtemp(join(tmpdir(), "tech-cc-hub-plugin-enablement-"));
  const store = new PluginEnablementStore({ filePath: join(root, "plugin-enablement.json") });

  try {
    assert.deepEqual(await store.list(), { disabledPluginIds: [], warnings: [] });
    assert.equal(await store.isEnabled("task-board"), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("persists disabled plugins and re-enables by removing them from the disable list", async () => {
  const root = await mkdtemp(join(tmpdir(), "tech-cc-hub-plugin-enablement-"));
  const filePath = join(root, "plugin-enablement.json");
  const store = new PluginEnablementStore({ filePath });

  try {
    assert.equal(await store.setEnabled("task-board", false), false);
    assert.equal(await store.isEnabled("task-board"), false);
    assert.equal(await store.isEnabled("codex-canvas"), true);
    assert.deepEqual(JSON.parse(await readFile(filePath, "utf8")), {
      schemaVersion: 1,
      disabledPluginIds: ["task-board"],
    });

    assert.equal(await store.setEnabled("task-board", true), true);
    assert.equal(await store.isEnabled("task-board"), true);
    assert.deepEqual(JSON.parse(await readFile(filePath, "utf8")), {
      schemaVersion: 1,
      disabledPluginIds: [],
    });
    assert.deepEqual((await readdir(root)).filter((name) => name.includes(".tmp-")), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("serializes concurrent enablement writes without dropping either plugin", async () => {
  const root = await mkdtemp(join(tmpdir(), "tech-cc-hub-plugin-enablement-"));
  const store = new PluginEnablementStore({ filePath: join(root, "plugin-enablement.json") });

  try {
    await Promise.all([
      store.setEnabled("task-board", false),
      store.setEnabled("codex-canvas", false),
    ]);
    assert.deepEqual(await store.list(), {
      disabledPluginIds: ["codex-canvas", "task-board"],
      warnings: [],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
