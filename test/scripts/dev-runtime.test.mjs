import assert from "node:assert/strict";
import test from "node:test";

import {
  createDevChildEnvironment,
  resolveHostNodeExecutable,
  shouldRefreshProductionSnapshot,
  shouldRemapSnapshotWorkspacePaths,
} from "../../scripts/dev-runtime.mjs";

test("development child processes leave Electron's Node compatibility mode", () => {
  const environment = createDevChildEnvironment({
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "test",
    Tech_CC_Hub_Test_Value: "preserved",
  });

  assert.equal(environment.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(environment.NODE_ENV, "test");
  assert.equal(environment.Tech_CC_Hub_Test_Value, "preserved");
});

test("development child processes reuse the Node executable selected by npm", () => {
  assert.equal(
    resolveHostNodeExecutable({ npm_node_execpath: "C:/runtime/node.exe" }),
    "C:/runtime/node.exe",
  );
  assert.equal(resolveHostNodeExecutable({}), "node");
});

test("production data snapshots are opt-in for development startup", () => {
  assert.equal(shouldRefreshProductionSnapshot({}), false);
  assert.equal(shouldRefreshProductionSnapshot({ TECH_CC_HUB_DEV_SNAPSHOT_PRODUCTION_DATA: "0" }), false);
  assert.equal(shouldRefreshProductionSnapshot({ TECH_CC_HUB_DEV_SNAPSHOT_PRODUCTION_DATA: "1" }), true);
  assert.equal(shouldRemapSnapshotWorkspacePaths(false, {}), false);
  assert.equal(shouldRemapSnapshotWorkspacePaths(true, {}), true);
  assert.equal(
    shouldRemapSnapshotWorkspacePaths(true, { TECH_CC_HUB_DEV_REMAP_SNAPSHOT_WORKSPACE_PATHS: "0" }),
    true,
  );
  assert.equal(
    shouldRemapSnapshotWorkspacePaths(false, { TECH_CC_HUB_DEV_REMAP_SNAPSHOT_WORKSPACE_PATHS: "1" }),
    true,
  );
});
