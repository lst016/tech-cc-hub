import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("browser start-page submit creates a new browser instance for the target URL", () => {
  const appSource = readFileSync("src/ui/App.tsx", "utf8");
  const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");

  const createBrowserWorkspace = appSource.match(
    /const createBrowserWorkspace = useCallback\(\(initialUrl\?: string\) => \{([\s\S]*?)\n\s{2}\}, \[[^\]]+\]\);/,
  )?.[1];

  assert.ok(createBrowserWorkspace, "expected a URL-aware browser workspace creator");
  assert.match(createBrowserWorkspace, /const instanceId = `browser-/);
  assert.match(createBrowserWorkspace, /createBrowserWorkbenchInstance\(activeSessionId, instanceId\)/);
  assert.match(createBrowserWorkspace, /setBrowserWorkbenchSessionUrl\(activeSessionId, initialUrl, instanceId\)/);
  assert.match(railSource, /onSubmit=\{\(url\) => onOpenBrowser\?\.\(url\)\}/);
});

test("the browser start tab stays visible after its submit activates the new page", () => {
  const appSource = readFileSync("src/ui/App.tsx", "utf8");
  const tabsSource = readFileSync("src/ui/components/ActivityWorkspaceTabs.tsx", "utf8");
  const modelSource = readFileSync("src/ui/utils/activity-workspace-tabs.ts", "utf8");

  assert.match(tabsSource, /showBrowserStartTab\?: boolean/);
  assert.match(tabsSource, /showBrowserStartTab = false/);
  assert.match(tabsSource, /showBrowserStartTab,/);
  assert.match(modelSource, /showBrowserStartTab\?: boolean/);
  assert.match(modelSource, /visible: input\.showBrowserStartTab === true/);
  assert.match(appSource, /showBrowserStartTab=\{activityRailTab === "browser-start"\}/);
});

test("closing the last browser result returns to the independent browser start page", () => {
  const appSource = readFileSync("src/ui/App.tsx", "utf8");
  const closeBrowserWorkspace = appSource.match(
    /const closeBrowserWorkspace = useCallback\(\(tab:[\s\S]*?\n\s{2}\}, \[[^\]]+\]\);/,
  )?.[0];

  assert.ok(closeBrowserWorkspace, "expected browser close handling");
  assert.match(closeBrowserWorkspace, /if \(activeBrowserTabs\.length <= 1\) \{/);
  assert.match(closeBrowserWorkspace, /setActiveSessionWorkspaceView\("chat"\)/);
  assert.doesNotMatch(closeBrowserWorkspace, /setActiveSessionActivityRailTab\(DEFAULT_ACTIVITY_RAIL_TAB\)/);
});
