import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { useAppStore } from "../../src/ui/store/useAppStore.js";

const SESSION_ID = "browser-open-intent-session";

function resetStore(): void {
  useAppStore.setState(useAppStore.getInitialState(), true);
}

test("a non-empty browser URL intent reopens the active browser instance", (t) => {
  t.after(resetStore);
  resetStore();

  useAppStore.getState().setBrowserWorkbenchHasTab(SESSION_ID, false);
  useAppStore.getState().setBrowserWorkbenchUrl(SESSION_ID, "https://example.com/path");

  const browserState = useAppStore.getState().browserWorkbenchBySessionId[SESSION_ID];
  assert.deepEqual(browserState?.order, ["default"]);
  assert.equal(browserState?.activeInstanceId, "default");
  assert.deepEqual(browserState?.instances.default, {
    id: "default",
    url: "https://example.com/path",
    hasBrowserTab: true,
    annotations: [],
  });
  assert.equal(browserState?.url, "https://example.com/path");
});

test("an empty browser URL update preserves the active instance closed-tab state", (t) => {
  t.after(resetStore);
  resetStore();

  useAppStore.getState().setBrowserWorkbenchHasTab(SESSION_ID, false);
  useAppStore.getState().setBrowserWorkbenchUrl(SESSION_ID, "");

  const browserState = useAppStore.getState().browserWorkbenchBySessionId[SESSION_ID];
  assert.equal(browserState?.instances.default?.url, "");
  assert.equal(browserState?.instances.default?.hasBrowserTab, false);
  assert.equal(browserState?.hasBrowserTab, false);
});

test("browser instances retain independent state and update the active compatibility mirror", (t) => {
  t.after(resetStore);
  resetStore();

  useAppStore.getState().setBrowserWorkbenchUrl(SESSION_ID, "https://example.com/default");
  useAppStore.getState().createBrowserWorkbenchInstance(SESSION_ID, "docs");
  useAppStore.getState().setBrowserWorkbenchAnnotationTool(SESSION_ID, "page", "docs");
  useAppStore.getState().setBrowserWorkbenchUrl(SESSION_ID, "https://example.com/docs", "docs");
  useAppStore.getState().setBrowserWorkbenchAnnotations(SESSION_ID, [], "docs");
  useAppStore.getState().setActiveBrowserWorkbenchInstance(SESSION_ID, "default");

  const browserState = useAppStore.getState().browserWorkbenchBySessionId[SESSION_ID];
  assert.deepEqual(browserState?.order, ["default", "docs"]);
  assert.equal(browserState?.instances.default?.url, "https://example.com/default");
  assert.equal(browserState?.instances.docs?.annotationTool, "page");
  assert.equal(browserState?.url, "https://example.com/default");

  useAppStore.getState().setActiveBrowserWorkbenchInstance(SESSION_ID, "docs");
  assert.equal(useAppStore.getState().browserWorkbenchBySessionId[SESSION_ID]?.url, "https://example.com/docs");
});

test("closing the active browser instance selects its previous sibling", (t) => {
  t.after(resetStore);
  resetStore();

  useAppStore.getState().createBrowserWorkbenchInstance(SESSION_ID, "first");
  useAppStore.getState().createBrowserWorkbenchInstance(SESSION_ID, "second");
  useAppStore.getState().closeBrowserWorkbenchInstance(SESSION_ID, "second");

  const browserState = useAppStore.getState().browserWorkbenchBySessionId[SESSION_ID];
  assert.deepEqual(browserState?.order, ["default", "first"]);
  assert.equal(browserState?.activeInstanceId, "first");
});

test("browser annotation mode restores its session tool and closes a legacy enabled page mode", () => {
  const pageSource = readFileSync("src/ui/components/BrowserWorkbenchPage.tsx", "utf8");

  assert.match(pageSource, /useState<BrowserWorkbenchAnnotationTool>\(\(\) => sessionBrowserState\?\.annotationTool \?\? null\)/);
  assert.match(pageSource, /updateAnnotationTool\(sessionBrowserState\?\.annotationTool \?\? null\)/);
  assert.match(pageSource, /else if \(!annotationToolRef\.current\) \{[\s\S]*?updateAnnotationTool\("page"\);[\s\S]*?persistAnnotationTool\("page"\);/);
  assert.match(pageSource, /const pageAnnotationEnabled = state\.annotationMode && annotationTool !== "screenshot";/);
  assert.match(pageSource, /const nextEnabled = !pageAnnotationEnabled;/);
});

test("external browser intents are consumed even while the address field was editing", () => {
  const appSource = readFileSync("src/ui/App.tsx", "utf8");
  const pageSource = readFileSync("src/ui/components/BrowserWorkbenchPage.tsx", "utf8");

  assert.match(
    appSource,
    /const \[browserOpenRequestVersion, setBrowserOpenRequestVersion\] = useState\(0\);/,
  );
  assert.match(
    appSource,
    /handleOpenBrowserWorkbenchUrl[\s\S]{0,800}setBrowserOpenRequestVersion\(\(version\) => version \+ 1\);/,
  );
  assert.match(appSource, /openRequestVersion=\{browserOpenRequestVersion\}/);
  assert.match(pageSource, /openRequestVersion\?: number;/);
  const versionEffect = pageSource.match(
    /useEffect\(\(\) => \{([\s\S]{0,2400}openRequestVersion[\s\S]{0,2400})\}, \[[^\]]*openRequestVersion[^\]]*\]\);/,
  )?.[1];
  assert.ok(versionEffect, "BrowserWorkbenchPage should react to external open intents");
  assert.match(versionEffect, /openUrl\(initialUrl\)/);
  assert.ok(
    versionEffect.indexOf("openUrl(initialUrl)") < versionEffect.indexOf("isEditingUrlRef.current"),
    "the explicit open intent should be consumed before the address-edit guard",
  );
  assert.match(pageSource, /onBlur=\{\(\) => setUrlEditing\(false\)\}/);
});

test("BrowserView cleanup uses the active multi-instance session key", () => {
  const pageSource = readFileSync("src/ui/components/BrowserWorkbenchPage.tsx", "utf8");

  assert.match(pageSource, /const ownedSessionId = browserWorkbenchSessionId;/);
  assert.doesNotMatch(pageSource, /const ownedSessionId = sessionId;/);
});

test("every external intent has version semantics so the same URL can retry", () => {
  const appSource = readFileSync("src/ui/App.tsx", "utf8");
  const pageSource = readFileSync("src/ui/components/BrowserWorkbenchPage.tsx", "utf8");

  const openHandler = appSource.match(
    /const handleOpenBrowserWorkbenchUrl = \(event: Event\) => \{([\s\S]*?)\r?\n {4}\};/,
  )?.[1];
  assert.ok(openHandler, "App should define the external browser-open intent handler");
  assert.match(openHandler, /if \(!url\) return;/);
  assert.match(openHandler, /setBrowserOpenRequestVersion\(\(version\) => version \+ 1\);/);

  const versionEffect = pageSource.match(
    /useEffect\(\(\) => \{([\s\S]{0,1200}openRequestVersion[\s\S]{0,1200})\}, \[[^\]]*openRequestVersion[^\]]*\]\);/,
  )?.[1];
  assert.ok(versionEffect, "BrowserWorkbenchPage should react to every open-request version");
  assert.match(versionEffect, /openUrl\(initialUrl\)/);
});
