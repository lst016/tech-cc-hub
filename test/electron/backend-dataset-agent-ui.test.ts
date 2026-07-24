import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { loadPluginPackage } from "../../src/electron/libs/plugin-platform/plugin-package-loader.js";
import { getWooMcpServer, type WooMetadataClientPort } from "../../src/electron/libs/mcp-tools/woo/index.js";
import {
  BACKEND_DATASET_UI_KIND,
  resolveBackendDatasetProjectId,
} from "../../src/shared/backend-config.js";

test("dataset configurator uses only real Woo projects", () => {
  const projects = [{
    id: "woo-ligu-id",
    name: "Ligu",
    source: "default" as const,
  }];

  assert.equal(resolveBackendDatasetProjectId(projects, "woo-ligu-id"), "woo-ligu-id");
  assert.equal(resolveBackendDatasetProjectId(projects, "Ligu"), "woo-ligu-id");
  assert.equal(resolveBackendDatasetProjectId(projects, "ligu-manage"), "woo-ligu-id");
});

test("Woo Agent tool launches the inline chat dataset configurator", async () => {
  const toolSource = await readFile("src/electron/libs/mcp-tools/woo/index.ts", "utf8");
  const eventCardSource = await readFile("src/ui/components/EventCard.tsx", "utf8");
  const datasetCardSource = await readFile("src/ui/components/chat/BackendDatasetConfigCard.tsx", "utf8");

  assert.match(toolSource, /woo_configure_dataset/);
  assert.match(toolSource, /BACKEND_DATASET_UI_KIND/);
  assert.match(eventCardSource, /parseDatasetConfigLaunch/);
  assert.match(eventCardSource, /submitConfirmedDatasetToAgent/);
  assert.match(eventCardSource, /submitCancelledDatasetToAgent/);
  assert.match(datasetCardSource, /data-techcc-dataset-config/);
  assert.match(datasetCardSource, /onCancelled/);
  assert.match(datasetCardSource, /确认并交给 Agent/);
  assert.match(datasetCardSource, /数据集只保存结构，不保存接口地址/);
  assert.match(datasetCardSource, /添加表/);
  assert.match(datasetCardSource, /表关联（可选）/);
  assert.match(datasetCardSource, /不添加关联时，各表作为独立数据源交给 Agent/);
  assert.doesNotMatch(datasetCardSource, /testBaseUrl|测试并保存/);
  assert.doesNotMatch(datasetCardSource, /Generation Pack|generation lock|本地项目绑定/);
});

test("Woo configure tool returns a renderer-recognizable launch payload", async () => {
  const client: WooMetadataClientPort = {
    async getCurrentUser() { return { universalUserId: "user-1" }; },
    async listRepositories() { return []; },
    async listEntities() { return []; },
    async getEntityDetail() { return { id: "1", folderId: "2", entityName: "demo", entityType: 1, entityKind: "table" }; },
    async searchMetadata() { return []; },
  };
  const server = getWooMcpServer({ client });
  const instance = server.instance as unknown as {
    _registeredTools: Record<string, { handler: (input: Record<string, unknown>, extra: unknown) => Promise<{ content: Array<{ text: string }> }> }>;
  };
  const result = await instance._registeredTools.woo_configure_dataset!.handler({
    projectId: "project-1",
    title: "后台数据集",
  }, {});
  const payload = JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;
  assert.equal(payload.ui, BACKEND_DATASET_UI_KIND);
  assert.equal(payload.projectId, "project-1");
  assert.equal(payload.title, "后台数据集");
  assert.match(String(payload.requestId), /^[0-9a-f-]{36}$/);
});

test("backend dataset is a bundled headless plugin with a project-copyable skill", async () => {
  const loaded = await loadPluginPackage("plugins/backend-dataset");
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  assert.equal(loaded.manifest.id, "techcc-backend-dataset");
  assert.equal(loaded.manifest.runtimeClass, "declarative");
  assert.equal(loaded.manifest.contributions.skills, "./skills/");

  const skill = await readFile("plugins/backend-dataset/skills/techcc-backend-dataset/SKILL.md", "utf8");
  const builder = await readFile("electron-builder.json", "utf8");
  const settings = await readFile("src/ui/components/settings/PluginsSettingsPage.tsx", "utf8");
  assert.match(skill, /woo_configure_dataset/);
  assert.match(builder, /plugins\/backend-dataset/);
  assert.match(settings, /techcc-backend-dataset/);
  assert.match(settings, /在 Agent 中使用/);
});
