import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { loadPluginPackage } from "../../src/electron/libs/plugin-platform/plugin-package-loader.js";
import { getWooMcpServer, type WooMetadataClientPort } from "../../src/electron/libs/mcp-tools/woo/index.js";
import { resolveRunnerBuiltinMcpServerNames } from "../../src/electron/libs/runner/runner-mcp-runtime.js";
import {
  BACKEND_DATASET_UI_KIND,
  extractBackendDatasetPrompt,
  resolveBackendDatasetProjectId,
} from "../../src/shared/backend-config.js";
import { filterBackendEntities } from "../../plugins/backend-dataset/src/renderer/backend-entity-search.js";
import type { WooMetadataEntity } from "../../src/electron/libs/mcp-tools/woo/client.js";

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

test("entity search matches Chinese labels and technical table names", () => {
  const entities: WooMetadataEntity[] = [
    { id: "entity-1", entityName: "act_box_info", entityType: 1, entityKind: "table", displayComment: "用户绑定主播日志" },
    { id: "entity-2", entityName: "user_sms_task", entityType: 1, entityKind: "table", displayComment: "用户短信任务信息表" },
  ];

  assert.deepEqual(filterBackendEntities(entities, "短信任务").map((entity) => entity.id), ["entity-2"]);
  assert.deepEqual(filterBackendEntities(entities, "ACT_BOX").map((entity) => entity.id), ["entity-1"]);
  assert.deepEqual(filterBackendEntities(entities, "  user_sms  ").map((entity) => entity.id), ["entity-2"]);
});

test("Woo Agent tool launches the inline chat dataset configurator", async () => {
  const toolSource = await readFile("src/electron/libs/mcp-tools/woo/index.ts", "utf8");
  const eventCardSource = await readFile("src/ui/components/EventCard.tsx", "utf8");
  const datasetCardSource = await readFile("plugins/backend-dataset/src/renderer/BackendDatasetConfigCard.tsx", "utf8");
  const pluginRuntimeSource = await readFile("plugins/backend-dataset/src/main.ts", "utf8");
  const pluginWorkflowSource = await readFile("plugins/backend-dataset/src/workflow.ts", "utf8");

  assert.match(toolSource, /woo_configure_dataset/);
  assert.match(toolSource, /BACKEND_DATASET_UI_KIND/);
  assert.match(eventCardSource, /PluginInlineInteraction/);
  assert.doesNotMatch(eventCardSource, /BackendDatasetConfigCard|woo_configure_dataset|techcc_backend_demo_agent_prompt/);
  assert.match(pluginRuntimeSource, /workflow:start/);
  assert.match(pluginRuntimeSource, /workflow:confirm/);
  assert.match(pluginRuntimeSource, /backend-demo-project:list/);
  assert.match(pluginRuntimeSource, /backend-demo-agent-prompt:resolve/);
  assert.match(pluginWorkflowSource, /techcc_backend_demo_agent_prompt/);
  assert.match(pluginWorkflowSource, /createBackendPageSpecDatasetSnapshot/);
  assert.match(pluginWorkflowSource, /techcc_page_spec_dataset/);
  assert.match(pluginWorkflowSource, /techcc_page_spec_template/);
  assert.match(pluginRuntimeSource, /dataset: input\.dataset/);
  assert.match(pluginWorkflowSource, /techcc_page_spec/);
  assert.match(pluginWorkflowSource, /<techcc_page_spec request_id="\$\{input\.requestId\}">/);
  assert.match(pluginWorkflowSource, /backend-demo-control:open/);
  assert.match(pluginWorkflowSource, /browser_open_page/);
  assert.match(pluginWorkflowSource, /禁止手写独立 HTML/);
  assert.match(pluginWorkflowSource, /禁止启动替代性预览端口/);
  assert.match(pluginWorkflowSource, /右侧 BrowserView/);
  assert.match(datasetCardSource, /data-techcc-dataset-config/);
  assert.match(datasetCardSource, /workflow:confirm/);
  assert.match(datasetCardSource, /window\.requestAnimationFrame\(submit\)/);
  assert.match(datasetCardSource, /下一步：选择页面类型/);
  assert.match(datasetCardSource, /标准 CRUD 表格/);
  assert.match(datasetCardSource, /自定义页面/);
  assert.match(datasetCardSource, /focus-visible:ring-2 focus-visible:ring-accent\/15/);
  assert.match(datasetCardSource, /aria-pressed=\{page\.type === type\}/);
  assert.doesNotMatch(datasetCardSource, /page\.type === type[^\n]+bg-black|page\.type === type[^\n]+border-black/);
  assert.match(datasetCardSource, /确认页面配置并交给 Agent/);
  assert.match(datasetCardSource, /page,\s*\n\s*}\);/);
  assert.match(datasetCardSource, /数据集只保存结构，不保存接口地址/);
  assert.match(datasetCardSource, /添加表/);
  assert.match(datasetCardSource, /表关联（可选）/);
  assert.match(datasetCardSource, /不添加关联时，各表作为独立数据源交给 Agent/);
  assert.match(datasetCardSource, /role="combobox"/);
  assert.match(datasetCardSource, /搜索中文名或表名/);
  assert.match(datasetCardSource, /invokeBackendDatasetPlugin/);
  assert.match(datasetCardSource, /window\.electron\.pluginHost\.invoke\("techcc-backend-dataset", channel, payload\)/);
  assert.doesNotMatch(datasetCardSource, /window\.electron\.invoke<[^>]+>\("backend-dataset:/);
  assert.doesNotMatch(datasetCardSource, /<select disabled=\{!activeSource\.folderId \|\| busy === "entities"\}/);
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

test("confirmed dataset prompts hide the raw payload behind structured metadata", () => {
  const dataset = {
    schemaVersion: 2 as const,
    id: "dataset-1",
    name: "orders",
    projectId: "project-1",
    projectName: "Demo",
    primarySourceId: "source-1",
    sources: [{
      id: "source-1",
      alias: "orders",
      repositoryId: "repository-1",
      repositoryKey: "demo",
      folderId: "folder-1",
      folderKey: "demo",
      entityId: "entity-1",
      entityName: "orders",
      entityKind: "table" as const,
      fields: [{
        key: "id",
        label: "ID",
        dataType: "integer",
        visible: true,
        filterable: true,
        sortable: true,
        required: true,
      }],
    }],
    relations: [],
    updatedAt: "2026-08-11T10:00:00.000Z",
  };
  const prompt = [
    "Dataset confirmed:",
    '<techcc_dataset request_id="request-1">',
    JSON.stringify(dataset, null, 2),
    "</techcc_dataset>",
    "Continue the current task.",
  ].join("\n");

  const result = extractBackendDatasetPrompt(prompt);

  assert.equal(result.visiblePrompt, "Dataset confirmed:\n\nContinue the current task.");
  assert.equal(result.datasets.length, 1);
  assert.equal(result.datasets[0]?.requestId, "request-1");
  assert.equal(result.datasets[0]?.dataset.name, "orders");
  assert.equal(result.datasets[0]?.dataset.page, undefined);
  assert.doesNotMatch(result.visiblePrompt, /techcc_dataset|schemaVersion|repositoryId/);
});

test("malformed dataset prompts remain visible instead of being silently discarded", () => {
  const prompt = '<techcc_dataset request_id="request-1">{"schemaVersion":2}</techcc_dataset>';

  const result = extractBackendDatasetPrompt(prompt);

  assert.equal(result.visiblePrompt, prompt);
  assert.deepEqual(result.datasets, []);
});

test("composer plus menu starts the backend workflow in the current chat", async () => {
  const appSource = await readFile("src/ui/App.tsx", "utf8");
  const promptInputSource = await readFile("src/ui/components/prompt-input/PromptInput.tsx", "utf8");
  const pluginMenuSource = await readFile("src/ui/components/prompt-input/ImageGenerationPluginControls.tsx", "utf8");
  const pluginRuntimeSource = await readFile("plugins/backend-dataset/src/main.ts", "utf8");
  const pluginWorkflowSource = await readFile("plugins/backend-dataset/src/workflow.ts", "utf8");

  assert.match(pluginMenuSource, /manifest\.contributions\.commands/);
  assert.match(pluginMenuSource, /command\.title !== "配置后台数据集"/);
  assert.match(pluginMenuSource, /onExecutePluginCommand/);
  assert.match(pluginMenuSource, /PLUGIN_ENABLEMENT_CHANGED_EVENT/);
  assert.doesNotMatch(pluginMenuSource, /techcc-backend-dataset|backendDatasetEnabled|onStartBackendDataset/);
  assert.match(promptInputSource, /pluginHost\.invoke\(\s*command\.pluginId,\s*`command:\$\{command\.commandId\}`/);
  assert.doesNotMatch(promptInputSource, /BACKEND_DATASET_AGENT_PROMPT|BACKEND_DATASET_PLUGIN_ID|woo_configure_dataset|禁止手写独立 HTML/);
  assert.match(pluginRuntimeSource, /command:backend-dataset\.configure/);
  assert.match(pluginRuntimeSource, /workflow:start/);
  assert.match(pluginWorkflowSource, /woo_configure_dataset/);
  assert.match(pluginWorkflowSource, /当前聊天/);
  assert.match(pluginWorkflowSource, /等待我确认，不要提前生成页面/);
  assert.match(pluginWorkflowSource, /Backend Demo/);
  assert.match(pluginWorkflowSource, /禁止手写独立 HTML/);
  assert.match(pluginWorkflowSource, /禁止启动替代性预览端口/);
  assert.match(pluginWorkflowSource, /browser_open_page/);
  assert.match(pluginWorkflowSource, /右侧 BrowserView/);
  assert.doesNotMatch(pluginMenuSource, /onOpenBackendDataset/);
  assert.doesNotMatch(appSource, /BACKEND_DATASET_WORKSPACE_PLUGIN_ID|onOpenBackendDataset/);
});

test("an explicit dataset workflow enables only its required MCP servers for the current turn", async () => {
  const configWithWorkflowMcpDisabled = {
    mcp: {
      builtin: {
        schemaVersion: 3,
        enabledServers: [],
      },
    },
  };
  const candidateServers = ["tech-cc-hub-woo", "tech-cc-hub-browser"] as const;

  const ordinaryTurn = resolveRunnerBuiltinMcpServerNames(candidateServers, configWithWorkflowMcpDisabled, {
    prompt: "帮我梳理后台页面需求",
  });
  const datasetConfiguratorTurn = resolveRunnerBuiltinMcpServerNames(candidateServers, configWithWorkflowMcpDisabled, {
    prompt: "请调用 woo_configure_dataset 在当前聊天中打开数据集配置器",
  });
  const confirmedDatasetTurn = resolveRunnerBuiltinMcpServerNames(candidateServers, configWithWorkflowMcpDisabled, {
    prompt: '<techcc_dataset request_id="request-1">{"schemaVersion":2}</techcc_dataset>',
  });

  assert.equal(ordinaryTurn.includes("tech-cc-hub-woo"), false);
  assert.equal(ordinaryTurn.includes("tech-cc-hub-browser"), false);
  assert.equal(datasetConfiguratorTurn.includes("tech-cc-hub-woo"), true);
  assert.equal(datasetConfiguratorTurn.includes("tech-cc-hub-browser"), false);
  assert.equal(confirmedDatasetTurn.includes("tech-cc-hub-woo"), false);
  assert.equal(confirmedDatasetTurn.includes("tech-cc-hub-browser"), true);

  const runnerSource = await readFile("src/electron/libs/runner/runner.ts", "utf8");
  assert.match(runnerSource, /resolveRunnerBuiltinMcpServerNames\([\s\S]{0,180}\{\s*prompt:\s*nextPrompt\s*\}/);
  assert.match(runnerSource, /resolveRunnerBuiltinMcpServerNames\([\s\S]{0,180}\{\s*prompt\s*\}/);
});

test("backend dataset is a bundled headless plugin with a project-copyable skill", async () => {
  const loaded = await loadPluginPackage("plugins/backend-dataset");
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  assert.equal(loaded.manifest.id, "techcc-backend-dataset");
  assert.equal(loaded.manifest.runtimeClass, "native-local");
  assert.equal(loaded.manifest.contributions.runtimeMain, "dist/main.mjs");
  assert.equal(loaded.manifest.contributions.skills, "./skills/");

  const skill = await readFile("plugins/backend-dataset/skills/techcc-backend-dataset/SKILL.md", "utf8");
  const builder = await readFile("electron-builder.json", "utf8");
  const settings = await readFile("src/ui/components/settings/PluginsSettingsPage.tsx", "utf8");
  assert.match(skill, /woo_configure_dataset/);
  assert.match(skill, /立即实现，不再追问/);
  assert.match(skill, /http:\/\/localhost:8009\/api/);
  assert.match(skill, /Backend Demo\/PageSpec 注入机制/);
  assert.match(skill, /禁止手写独立 HTML/);
  assert.match(skill, /不能自行降级为独立页面/);
  assert.match(skill, /browser_open_page/);
  assert.match(skill, /右侧 BrowserView/);
  assert.match(builder, /plugins\/backend-dataset/);
  assert.match(settings, /techcc-backend-dataset/);
  assert.match(settings, /handleTogglePlugin/);
  assert.match(settings, /plugin\.id === BACKEND_DATASET_ID/);
  assert.match(settings, /role="switch"/);
  assert.doesNotMatch(settings, /在 Agent 中使用/);
});
