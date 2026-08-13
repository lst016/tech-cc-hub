import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  buildActivityWorkspaceCreateOptions,
  buildActivityWorkspaceTabs,
  buildWorkflowAgentWorkspaceTabs,
  getActivityRailTabAfterClosingWorkflowAgent,
  getBrowserInstanceIdFromTab,
  isBrowserInstanceTab,
  getBrowserInstanceTabId,
  getWorkspacePluginIdFromTab,
  getWorkspacePluginTabId,
  getWorkflowAgentTabId,
  normalizeActivityRailTab,
  shouldBuildActivityRailModel,
  shouldShowCreateBrowserTab,
  shouldShowCreateGitTab,
  shouldShowCreateSidechatTab,
  shouldShowCreateTerminalTab,
} from "../../src/ui/utils/activity-workspace-tabs.js";

describe("activity workspace tabs", () => {
  it("keeps browser required and hides deprecated trace and optional git by default", () => {
    const visibleTabs = buildActivityWorkspaceTabs({
      activeTab: "trace",
      showBrowserTab: false,
    }).filter((tab) => tab.visible);

    assert.deepEqual(visibleTabs.map((tab) => tab.id), ["preview", "usage", "browser"]);
    assert.equal(shouldShowCreateBrowserTab(false), true);
    assert.equal(shouldShowCreateGitTab(false), true);
    assert.equal(shouldShowCreateTerminalTab(false), true);
  });

  it("keeps preview first when the legacy browser tab is visible", () => {
    const visibleTabs = buildActivityWorkspaceTabs({
      activeTab: "browser",
      showBrowserTab: true,
    }).filter((tab) => tab.visible);

    assert.deepEqual(visibleTabs.map((tab) => tab.id), ["preview", "usage", "browser"]);
    assert.equal(visibleTabs.find((tab) => tab.id === "browser")?.active, true);
    assert.equal(visibleTabs.find((tab) => tab.id === "preview")?.title, "文件预览");
    assert.equal(shouldShowCreateBrowserTab(true), true);
  });

  it("builds independently selectable browser instance tabs", () => {
    const localBrowserTab = getBrowserInstanceTabId("local-1");
    const docsBrowserTab = getBrowserInstanceTabId("docs_2");
    const visibleTabs = buildActivityWorkspaceTabs({
      activeTab: docsBrowserTab,
      showBrowserTab: true,
      browserTabs: [
        { id: localBrowserTab, label: "localhost:5173", title: "本地开发" },
        { id: docsBrowserTab, label: "文档", title: "产品文档" },
      ],
    }).filter((tab) => tab.visible);

    assert.deepEqual(visibleTabs.map((tab) => tab.id), ["preview", "usage", localBrowserTab, docsBrowserTab]);
    assert.equal(visibleTabs.find((tab) => tab.id === localBrowserTab)?.active, false);
    assert.equal(visibleTabs.find((tab) => tab.id === docsBrowserTab)?.active, true);
    assert.equal(getBrowserInstanceIdFromTab(docsBrowserTab), "docs_2");
    assert.equal(isBrowserInstanceTab(docsBrowserTab), true);
    assert.equal(getBrowserInstanceIdFromTab("browser:"), null);
    assert.equal(isBrowserInstanceTab("browser:"), false);
    assert.equal(getBrowserInstanceIdFromTab("browser:invalid/id"), null);
    assert.equal(isBrowserInstanceTab("browser:invalid/id"), false);
  });

  it("keeps the git tab optional until the user opens it", () => {
    const defaultTabs = buildActivityWorkspaceTabs({
      activeTab: "preview",
      showBrowserTab: false,
    }).filter((tab) => tab.visible);
    const visibleTabs = buildActivityWorkspaceTabs({
      activeTab: "git",
      showBrowserTab: false,
      showGitTab: true,
    }).filter((tab) => tab.visible);

    assert.deepEqual(defaultTabs.map((tab) => tab.id), ["preview", "usage", "browser"]);
    assert.deepEqual(visibleTabs.map((tab) => tab.id), ["preview", "usage", "git", "browser"]);
    assert.equal(visibleTabs.find((tab) => tab.id === "git")?.active, true);
    assert.equal(shouldShowCreateGitTab(true), false);
  });

  it("keeps the terminal tab optional until the user opens it", () => {
    const defaultTabs = buildActivityWorkspaceTabs({
      activeTab: "preview",
      showBrowserTab: false,
    }).filter((tab) => tab.visible);
    const visibleTabs = buildActivityWorkspaceTabs({
      activeTab: "terminal",
      showBrowserTab: false,
      showTerminalTab: true,
    }).filter((tab) => tab.visible);

    assert.deepEqual(defaultTabs.map((tab) => tab.id), ["preview", "usage", "browser"]);
    assert.deepEqual(visibleTabs.map((tab) => tab.id), ["preview", "usage", "terminal", "browser"]);
    assert.equal(visibleTabs.find((tab) => tab.id === "terminal")?.active, true);
    assert.equal(shouldShowCreateTerminalTab(true), false);
  });

  it("keeps side chat in the plus menu until explicitly opened", () => {
    const hiddenTabs = buildActivityWorkspaceTabs({
      activeTab: "usage",
      showBrowserTab: false,
      showSidechatTab: false,
    }).filter((tab) => tab.visible);
    const visibleTabs = buildActivityWorkspaceTabs({
      activeTab: "sidechat",
      showBrowserTab: false,
      showSidechatTab: true,
    }).filter((tab) => tab.visible);

    assert.equal(hiddenTabs.some((tab) => tab.id === "sidechat"), false);
    assert.equal(visibleTabs.find((tab) => tab.id === "sidechat")?.label, "侧聊");
    assert.equal(visibleTabs.find((tab) => tab.id === "sidechat")?.active, true);
    assert.equal(shouldShowCreateSidechatTab(false), true);
    assert.equal(shouldShowCreateSidechatTab(true), false);
  });

  it("shows the workflow agent tab only when agent transcripts exist", () => {
    const defaultTabs = buildActivityWorkspaceTabs({
      activeTab: "usage",
      showBrowserTab: false,
    }).filter((tab) => tab.visible);
    const visibleTabs = buildActivityWorkspaceTabs({
      activeTab: "workflow-agent:agent-1",
      showBrowserTab: false,
      workflowAgentTabs: [{ id: "workflow-agent:agent-1", label: "Agent one", title: "Agent one" }],
    }).filter((tab) => tab.visible);

    assert.deepEqual(defaultTabs.map((tab) => tab.id), ["preview", "usage", "browser"]);
    assert.deepEqual(visibleTabs.map((tab) => tab.id), ["preview", "usage", "workflow-agent:agent-1", "browser"]);
    assert.equal(visibleTabs.find((tab) => tab.id === "workflow-agent:agent-1")?.active, true);
  });

  it("adds installed browser-view plugins as persistent right rail tabs", () => {
    const pluginTabId = getWorkspacePluginTabId("codex-canvas");
    const visibleTabs = buildActivityWorkspaceTabs({
      activeTab: pluginTabId,
      showBrowserTab: false,
      workspacePlugins: [{
        id: "codex-canvas",
        label: "画布",
        surface: "browser-view",
        permissions: ["session.snapshot", "session.send"],
      }],
    }).filter((tab) => tab.visible);

    assert.deepEqual(visibleTabs.map((tab) => tab.id), ["preview", "usage", pluginTabId, "browser"]);
    assert.equal(visibleTabs.find((tab) => tab.id === pluginTabId)?.active, true);
    assert.equal(getWorkspacePluginIdFromTab(pluginTabId), "codex-canvas");
    assert.equal(getWorkspacePluginIdFromTab("workflow-agent:agent-1"), null);
  });

  it("builds workflow agent tabs only for explicitly opened agent transcripts", () => {
    assert.deepEqual(
      buildWorkflowAgentWorkspaceTabs({
        openAgentIds: [],
        agents: [
          { id: "agent-1", title: "Run import workflow" },
        ],
      }),
      [],
    );

    assert.deepEqual(
      buildWorkflowAgentWorkspaceTabs({
        openAgentIds: ["missing", "agent-1"],
        agents: [
          { id: "agent-1", title: "Run import workflow" },
          { id: "agent-2", title: "Run export workflow" },
        ],
      }),
      [
        {
          id: "workflow-agent:agent-1",
          label: "Run import workflow",
          title: "Run import workflow",
        },
      ],
    );
  });

  it("falls legacy workflow and trace tabs back to usage", () => {
    assert.equal(normalizeActivityRailTab("workflow"), "usage");
    assert.equal(normalizeActivityRailTab("trace"), "usage");
    assert.equal(normalizeActivityRailTab("workflow-agent:agent-1"), "workflow-agent:agent-1");
    assert.equal(normalizeActivityRailTab(undefined), "usage");
  });

  it("requires the activity model only for an unsuspended usage tab", () => {
    for (const tab of [
      "preview",
      "git",
      "terminal",
      "workflow-agent:agent-1",
      "plugin:codex-canvas",
    ] as const) {
      assert.equal(shouldBuildActivityRailModel(tab, false), false, `${tab} should stay model-free`);
      assert.equal(shouldBuildActivityRailModel(tab, true), false, `${tab} should stay model-free while suspended`);
    }
    assert.equal(shouldBuildActivityRailModel("usage", false), true);
    assert.equal(shouldBuildActivityRailModel("usage", true), false);
    assert.equal(shouldBuildActivityRailModel("usage", false, false), false);
  });

  it("gates ActivityRail model work and usage-only derived state", () => {
    const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");
    const selectedTabIndex = railSource.indexOf("const selectedTab = normalizeActivityRailTab(requestedTab);");
    const modelSessionIndex = railSource.indexOf("const modelSession = useMemo(");

    assert.ok(selectedTabIndex >= 0, "selectedTab should be declared");
    assert.ok(modelSessionIndex > selectedTabIndex, "selectedTab should be available before model memoization");
    assert.doesNotMatch(railSource, /const needsModel =/);
    assert.match(
      railSource,
      /const modelSession = useMemo\([\s\S]{0,380}!shouldBuildActivityRailModel\(selectedTab, suspended, Boolean\(session\)\)[\s\S]{0,260}limitActivityRailSessionMessages\(deferredSession\)/,
    );
    assert.match(
      railSource,
      /const model = useMemo\([\s\S]{0,180}!modelSession[\s\S]{0,180}buildActivityRailModel\(modelSession/,
    );
    assert.match(railSource, /const visibleTimeline = useMemo\([\s\S]{0,180}model\?\.timeline[\s\S]{0,120}\?\? \[\]/);
    assert.match(railSource, /const analysisCards = useMemo\(\(\) => \{\s*if \(!model\) return \[\];/);
    assert.match(railSource, /const activeAgentNodes = useMemo\(\(\) => \{\s*if \(!model/);
    assert.match(railSource, /const attachmentSummary = model\s*\? summarizeAttachments\(/);
    assert.match(railSource, /const materialStatusItems = useMemo\([\s\S]{0,180}model \? buildMaterialStatusItems\(model, livePartialPreview\) : \[\]/);
  });

  it("clears usage detail state during render and guards model-backed rendering", () => {
    const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");

    assert.doesNotMatch(
      railSource,
      /useEffect\(\(\) => \{\s*if \(!suspended && selectedTab === "usage"\) return;[\s\S]{0,180}setShowContextModal\(false\)/,
    );
    assert.match(railSource, /const detailStateResetKey = `\$\{selectedTab\}:\$\{suspended \? "suspended" : "visible"\}`;/);
    assert.match(railSource, /useState\(detailStateResetKey\)/);
    assert.match(
      railSource,
      /if \(previousDetailStateResetKey !== detailStateResetKey\) \{\s*setPreviousDetailStateResetKey\(detailStateResetKey\);\s*setSelectedTimelineId\(null\);\s*setShowContextModal\(false\);\s*\}/,
    );
    assert.match(railSource, /selectedTab === "usage" && model && showContextModal/);
    assert.match(railSource, /selectedTab === "usage" && model && selectedItem/);
    assert.match(railSource, /!session \? \([\s\S]{0,320}data-testid="usage-empty-state"/);
    assert.match(railSource, /selectedTab === "usage" \? \(\s*!session \? \(/);
    assert.match(railSource, /\) : model \? \(\s*<div className="space-y-4 px-4 pt-4">/);
  });

  it("suspends the mounted ActivityRail while the browser workspace is visible", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");
    const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");

    assert.match(appSource, /<ActivityRail[\s\S]{0,500}suspended=\{workspaceView === "browser"\}/);
    assert.match(railSource, /suspended = false,/);
    assert.match(railSource, /suspended\?: boolean;/);
    assert.match(railSource, /\[deferredSession, selectedTab, session, suspended\]/);
    assert.match(
      railSource,
      /const model = useMemo\([\s\S]{0,320}\[modelSession\]/,
    );
  });

  it("falls back to the previous workflow agent tab or usage when closing an agent transcript", () => {
    assert.equal(getWorkflowAgentTabId("agent-1"), "workflow-agent:agent-1");
    assert.equal(getActivityRailTabAfterClosingWorkflowAgent({
      activeTab: "workflow-agent:agent-2",
      closingTab: "workflow-agent:agent-2",
      openAgentIds: ["agent-1", "agent-2"],
    }), "workflow-agent:agent-1");
    assert.equal(getActivityRailTabAfterClosingWorkflowAgent({
      activeTab: "workflow-agent:agent-1",
      closingTab: "workflow-agent:agent-1",
      openAgentIds: ["agent-1"],
    }), "usage");
    assert.equal(getActivityRailTabAfterClosingWorkflowAgent({
      activeTab: "git",
      closingTab: "workflow-agent:agent-1",
      openAgentIds: ["agent-1"],
    }), "git");
  });

  it("builds a generic plus menu for hidden optional workspace tabs", () => {
    assert.deepEqual(
      buildActivityWorkspaceCreateOptions({
        canCreateBrowserTab: shouldShowCreateBrowserTab(false),
        canCreateSidechatTab: shouldShowCreateSidechatTab(false),
        canCreateGitTab: shouldShowCreateGitTab(false),
        canCreateTerminalTab: shouldShowCreateTerminalTab(false),
      }).map((option) => option.id),
      ["browser", "sidechat", "git", "terminal"],
    );
    assert.deepEqual(
      buildActivityWorkspaceCreateOptions({
        canCreateBrowserTab: shouldShowCreateBrowserTab(false),
        canCreateGitTab: shouldShowCreateGitTab(false),
        canCreateTerminalTab: shouldShowCreateTerminalTab(true),
      }).map((option) => option.id),
      ["git"],
    );
    assert.deepEqual(
      buildActivityWorkspaceCreateOptions({
        canCreateBrowserTab: shouldShowCreateBrowserTab(false),
        canCreateGitTab: shouldShowCreateGitTab(true),
        canCreateTerminalTab: shouldShowCreateTerminalTab(false),
      }).map((option) => option.id),
      ["terminal"],
    );
  });

  it("keeps workspace plugins out of the main tabs until explicitly opened", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");

    assert.match(
      appSource,
      /openWorkspacePluginIdsBySessionId\[activeSessionId\] \?\? EMPTY_WORKSPACE_PLUGIN_IDS/,
    );
    assert.match(
      appSource,
      /workspacePlugins\.filter\(\(plugin\) => openWorkspacePluginIds\.includes\(plugin\.id\)\)/,
    );
    assert.match(
      appSource,
      /setOpenWorkspacePluginIdsBySessionId\([\s\S]{0,260}\[\.\.\.open, pluginId\]/,
    );
    assert.match(
      appSource,
      /setOpenWorkspacePluginIdsBySessionId\([\s\S]{0,260}open\.filter\(\(id\) => id !== pluginId\)/,
    );
  });

  it("returns a closed workspace plugin to the plus menu", () => {
    assert.deepEqual(
      buildActivityWorkspaceCreateOptions({
        canCreateBrowserTab: false,
        canCreateGitTab: false,
        canCreateTerminalTab: false,
        workspacePlugins: [{
          id: "codex-canvas",
          label: "画布",
          surface: "browser-view",
          permissions: ["session.snapshot", "session.send", "session.images.receive"],
        }],
      }),
      [{
        id: "plugin:codex-canvas",
        label: "画布",
        title: "打开画布",
      }],
    );
  });

  it("defaults the activity rail to usage in app state", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");
    const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");
    const tabsSource = readFileSync("src/ui/utils/activity-workspace-tabs.ts", "utf8");

    assert.match(tabsSource, /DEFAULT_ACTIVITY_RAIL_TAB: ActivityRailTab = "usage"/);
    assert.match(appSource, /activityRailTabBySessionId\[activeSessionId\] \?\? DEFAULT_ACTIVITY_RAIL_TAB/);
    assert.match(railSource, /useState<ActivityRailTab>\(DEFAULT_ACTIVITY_RAIL_TAB\)/);
  });

  it("keeps startup on the lightweight preview shell until preview is explicitly opened", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");
    const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");

    assert.match(appSource, /Object\.prototype\.hasOwnProperty\.call\(activityRailTabBySessionId, activeSessionId\)/);
    assert.match(appSource, /deferPreviewMount=\{!activityRailTabExplicitlySet && !pendingPreviewOpenRequest\}/);
    assert.match(railSource, /const shouldMountPreviewPane = selectedTab === "preview" && \(!deferPreviewMount \|\| Boolean\(pendingPreviewOpenRequest\)\);/);
    assert.match(railSource, /shouldMountPreviewPane \? \(/);
    assert.match(railSource, /预览已就绪/);
  });

  it("preserves preview and browser runtime state while switching workspace tabs", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");

    assert.doesNotMatch(appSource, /showActivityRail && workspaceView !== "browser" && \(\s*<ActivityRail/);
    assert.match(appSource, /className=\{workspaceView === "browser" \? "hidden" : "contents"\}/);
    assert.doesNotMatch(appSource, /workspaceView[\s\S]{0,180}closeBrowserWorkbench/);
  });

  it("renders one shared workspace tab bar above both rail and browser content", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");
    const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");
    const browserSource = readFileSync("src/ui/components/BrowserWorkbenchPage.tsx", "utf8");

    assert.equal((appSource.match(/<ActivityWorkspaceTabs/g) ?? []).length, 1);
    assert.match(appSource, /activeTab=\{workspaceView === "browser" \? "browser" : activityRailTab\}/);
    assert.match(appSource, /showSidechatTab=\{activeHasSidechatTab\}/);
    assert.match(appSource, /onCreateSidechatTab=\{openSidechatWorkspace\}/);
    assert.doesNotMatch(railSource, /ActivityWorkspaceTabs/);
    assert.doesNotMatch(browserSource, /ActivityWorkspaceTabs/);
    assert.doesNotMatch(browserSource, /onOpenUsage|onOpenPreview|onOpenGit|onOpenTerminal/);
  });

  it("keeps the default browser instance on the chat session scope", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");
    const browserSource = readFileSync("src/ui/components/BrowserWorkbenchPage.tsx", "utf8");

    assert.match(browserSource, /browserInstanceId !== DEFAULT_BROWSER_WORKBENCH_INSTANCE_ID/);
    assert.match(browserSource, /:\s*sessionId;/);
    assert.match(appSource, /instanceId === DEFAULT_BROWSER_WORKBENCH_INSTANCE_ID[\s\S]{0,120}\? activeSessionId/);
  });

  it("switches to the browser workspace when an agent opens a BrowserView page", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");
    const managerSource = readFileSync("src/electron/browser-manager.ts", "utf8");
    const typesSource = readFileSync("types.d.ts", "utf8");

    assert.match(managerSource, /type: "browser\.open-requested"/);
    assert.match(managerSource, /payload: \{ url: targetUrl \}/);
    assert.match(typesSource, /type: "browser\.open-requested"; payload: \{ url: string \}/);
    assert.match(appSource, /window\.electron\.onBrowserWorkbenchEvent\(\(event\) => \{/);
    assert.match(appSource, /event\.type !== "browser\.open-requested"/);
    assert.match(appSource, /setBrowserWorkbenchSessionUrl\(activeSessionId, url\)/);
    assert.match(appSource, /setActiveSessionWorkspaceView\("browser"\)/);
  });

  it("opens git and terminal through optional per-session tab state", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");
    const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");
    const tabsSource = readFileSync("src/ui/components/ActivityWorkspaceTabs.tsx", "utf8");

    assert.match(appSource, /gitTabBySessionId/);
    assert.match(appSource, /gitTabBySessionId\[activeSessionId\] === true/);
    assert.match(appSource, /setActiveSessionActivityRailTab\("git"\)/);
    assert.match(appSource, /terminalTabBySessionId/);
    assert.match(appSource, /terminalTabBySessionId\[activeSessionId\] === true/);
    assert.match(appSource, /setActiveSessionActivityRailTab\("terminal"\)/);
    assert.match(appSource, /showGitTab=\{activeHasGitTab\}/);
    assert.match(appSource, /showTerminalTab=\{activeHasTerminalTab\}/);
    assert.match(railSource, /selectedTab === "terminal"/);
    assert.match(tabsSource, /buildActivityWorkspaceCreateOptions/);
  });

  it("keeps the terminal inside the normal right rail instead of expanding fullscreen", () => {
    const appSource = readFileSync("src/ui/App.tsx", "utf8");

    assert.match(appSource, /const expandedActivityWorkspaceActive = gitWorkspaceActive;/);
    assert.doesNotMatch(appSource, /expandedActivityWorkspaceActive = gitWorkspaceActive \|\| terminalWorkspaceActive/);
    assert.doesNotMatch(appSource, /const terminalWorkspaceActive =/);
  });

  it("keeps the terminal workspace as a white inline PowerShell surface", () => {
    const terminalSource = readFileSync("src/ui/components/TerminalWorkspacePanel.tsx", "utf8");
    const mainSource = readFileSync("src/electron/main.ts", "utf8");

    assert.match(terminalSource, /bg-\[#fbfbfc\]/);
    assert.match(terminalSource, /return `PS \$\{path\}>`;/);
    assert.match(terminalSource, /aria-label="Terminal command"/);
    assert.doesNotMatch(terminalSource, /placeholder=/);
    assert.match(mainSource, /const shellCommand = "powershell\.exe"/);
    assert.match(mainSource, /channel === "terminal:run"[\s\S]*runTerminalCommandForRenderer\(args\[0\]\)/);
  });

  it("registers dev and watch commands as stoppable background processes", () => {
    const terminalSource = readFileSync("src/ui/components/TerminalWorkspacePanel.tsx", "utf8");
    const mainSource = readFileSync("src/electron/main.ts", "utf8");

    assert.match(terminalSource, /isLikelyLongRunningTerminalCommand/);
    assert.match(terminalSource, /"terminal:start"/);
    assert.match(terminalSource, /"terminal:list"/);
    assert.match(terminalSource, /"terminal:stop"/);
    assert.match(terminalSource, /Background processes/);
    assert.match(terminalSource, /Stop background process/);
    assert.match(mainSource, /ipcMain\.handle\("terminal:start"/);
    assert.match(mainSource, /ipcMain\.handle\("terminal:list"/);
    assert.match(mainSource, /ipcMain\.handle\("terminal:stop"/);
    assert.match(mainSource, /taskkill\.exe", \["\/PID", String\(pid\), "\/T", "\/F"\]/);
  });
});
