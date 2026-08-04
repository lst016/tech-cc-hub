import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { EmbeddedConnectorRuntimeManager } from "../../dist-electron/electron/libs/connector-center/embedded-runtime-manager.js";

const userDataDir = await mkdtemp(join(tmpdir(), "tech-cc-hub-connector-smoke-"));
const manager = new EmbeddedConnectorRuntimeManager({
  userDataDir,
  resourcesPath: join(process.cwd(), "resources"),
  appPath: process.cwd(),
  isPackaged: false,
});
try {
  const snapshot = await manager.start();
  assert.equal(snapshot.state, "ready", snapshot.error ?? "runtime did not start");
  const response = await manager.request("/v1/providers?q=github");
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.success, true);
  assert.ok(Array.isArray(body.data));
  const detailResponse = await manager.request("/api/providers/github");
  assert.equal(detailResponse.status, 200);
  const detail = await detailResponse.json();
  assert.equal(detail.service, "github");
  const appsResponse = await manager.request("/api/connections");
  assert.equal(appsResponse.status, 200);
  assert.ok(Array.isArray(await appsResponse.json()));
  console.log(`CONNECTOR_RUNTIME_OK ${snapshot.baseUrl}`);
} finally {
  await manager.stop();
  await rm(userDataDir, { recursive: true, force: true });
}
if (process.versions.electron) process.exit(0);
