import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { BackendDemoSkillInstaller } from "../../src/electron/libs/backend-demo/backend-demo-skill-installer.js";

test("Backend Demo uses an isolated view in the Browser Workbench area instead of an inline preview surface", async () => {
  const [mainSource, cardSource, eventCardSource] = await Promise.all([
    readFile("src/electron/main.ts", "utf8"),
    readFile("src/ui/components/chat/BackendDemoCard.tsx", "utf8"),
    readFile("src/ui/components/EventCard.tsx", "utf8"),
  ]);

  assert.match(mainSource, /const backendDemoManagers = new WeakMap<object, BrowserWorkbenchManager>\(\)/);
  assert.match(mainSource, /backendDemoManagers\.set\(view, manager\)/);
  assert.match(mainSource, /getBackendDemoPreloadPath\(\)/);
  assert.match(mainSource, /new WebContentsView\(\{ webPreferences: preferences \}\)/);
  assert.match(mainSource, /prepareManagedView/);
  assert.match(mainSource, /getBackendDemoManager\(view\)\.openManagedUrl\(url\)/);
  assert.match(
    mainSource,
    /attachView:\s*\(view\)[\s\S]{0,160}getBackendDemoManager\(view\)\.setBounds\([\s\S]{0,80}getBounds\(\)/,
  );
  assert.match(mainSource, /destroyView:\s*\(view\)[\s\S]{0,180}backendDemoManagers\.delete\(view\)/);
  assert.doesNotMatch(
    mainSource,
    /createView:[\s\S]{0,240}getBrowserWorkbench\(context\.techCcSessionId\)/,
  );
  assert.doesNotMatch(cardSource, /data-techcc-backend-demo-preview/);
  assert.match(mainSource, /setActiveDemoBounds:\s*\(bounds\)[\s\S]{0,120}backendDemoRuntime\?\.setActiveBounds\(bounds\)/);
  assert.match(cardSource, /右侧浏览器/);
  assert.match(cardSource, /buildBackendDemoRequirementsDocumentPrompt/);
  assert.match(cardSource, /techcc_rendered_page_spec/);
  assert.match(cardSource, /真实生产功能的需求文档/);
  assert.match(cardSource, /只用于保护当前预览沙箱/);
  assert.match(cardSource, /不要把 PageSpec 的技术元数据或预览运行参数写入需求文档/);
  assert.match(cardSource, /safety\.maxRowsPerQuery/);
  assert.match(cardSource, /valueMappingEnabled=true/);
  assert.match(cardSource, /下拉框展示名称、精确匹配/);
  assert.match(cardSource, /持久化/);
  assert.match(
    await readFile("plugins/backend-dataset/src/renderer/BackendDatasetConfigCard.tsx", "utf8"),
    /解析映射（列表显示 Value；搜索下拉展示 Value、提交 Key）/,
  );
  assert.doesNotMatch(cardSource, /backend-dataset:create-requirements-document/);
  assert.match(eventCardSource, /onGenerateRequirementsDocument=\{submitPromptToAgent\}/);
});

test("Browser Workbench and Backend Demo expose separate preload capabilities", async () => {
  const [browserSource, demoSource] = await Promise.all([
    readFile("src/electron/browser-workbench-preload.cts", "utf8"),
    readFile("src/electron/backend-demo-preload.cts", "utf8"),
  ]);

  assert.match(browserSource, /__techCcHubAnnotation/);
  assert.doesNotMatch(browserSource, /techCcBackendDemo|backend-demo:bootstrap/);
  assert.match(demoSource, /techCcBackendDemo/);
  assert.match(demoSource, /backend-demo:bootstrap/);
  assert.match(demoSource, /backend-demo:report-event/);
  assert.doesNotMatch(demoSource, /__techCcHubAnnotation/);
  assert.doesNotMatch(demoSource, /exposeInMainWorld\([^,]+,\s*ipcRenderer/);
});

test("owned Demo URL reuses only the isolated managed view while other navigation closes Preview", async () => {
  const source = await readFile("src/electron/main.ts", "utf8");

  assert.match(source, /ownsBrowserNavigation\(resolvedSessionId,\s*url\)/);
  assert.match(source, /ownsBrowserNavigation[\s\S]{0,240}backendDemoBrowserWorkbench\?\.showManagedView\(\)/);
  assert.match(source, /return backendDemoBrowserWorkbench\?\.getState\(\) \?\? browserWorkbench\.getState\(\)/);
  assert.doesNotMatch(
    source,
    /ownsBrowserNavigation\(resolvedSessionId, url\)[\s\S]{0,180}browserWorkbench\.showManagedView\(\)/,
  );
  assert.match(source, /closeForWindowLifecycle\(\)/);
});

test("candidate project Skill is installed through Skill Manager and revalidated before use", async () => {
  const installs: unknown[] = [];
  let refreshCount = 0;
  const installer = new BackendDemoSkillInstaller(
    {
      getProject: async () => ({
        backendProjectId: "ligu-manage",
        wooMetadataProjectId: "woo-ligu",
        testEndpoint: "https://test.example.com/api",
      }),
      getSkillCandidate: async () => ({
        backendProjectId: "ligu-manage",
        testEndpoint: "https://test.example.com/api",
        sha256: "a".repeat(64),
        sourceUrl: "https://test.example.com/api/techcc/backend-demo/skill",
        status: "candidate" as const,
        content: "# Ligu preview skill",
        fetchedAt: "2026-07-26T00:00:00.000Z",
      }),
    } as never,
    {
      refreshRuntime: async () => ({
        source: "remote" as const,
        manifest: {} as never,
        skill: refreshCount++ === 0
          ? { status: "candidate" as const, sha256: "a".repeat(64) }
          : { status: "trusted" as const, sha256: "a".repeat(64), content: "# Ligu preview skill" },
      }),
    } as never,
    { install: async (input) => { installs.push(input); } },
  );

  const result = await installer.installCandidate("ligu-manage");
  assert.equal(result.status, "trusted");
  assert.match(result.agentPrompt, /<techcc_project_skill>/);
  assert.match(result.agentPrompt, /# Ligu preview skill/);
  assert.match(result.agentPrompt, /revision 精确加 1/);
  assert.equal(refreshCount, 2);
  assert.deepEqual(installs, [{
    backendProjectId: "ligu-manage",
    sha256: "a".repeat(64),
    sourceUrl: "https://test.example.com/api/techcc/backend-demo/skill",
    content: "# Ligu preview skill",
  }]);
});
