import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  BROWSER_WORKBENCH_PARTITION,
  BrowserWorkbenchViewHost,
  buildBrowserWorkbenchWebPreferences,
} from "../../src/electron/libs/browser-workbench/browser-workbench-session.js";

describe("browser workbench session", () => {
  it("uses a persistent partition for login state", () => {
    assert.equal(BROWSER_WORKBENCH_PARTITION.startsWith("persist:"), true);
  });

  it("builds BrowserView webPreferences with the persistent partition", () => {
    assert.deepEqual(buildBrowserWorkbenchWebPreferences(), {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: BROWSER_WORKBENCH_PARTITION,
    });
  });

  it("adds the BrowserWorkbench preload only when provided", () => {
    assert.deepEqual(buildBrowserWorkbenchWebPreferences("browser-workbench-preload.cjs"), {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition: BROWSER_WORKBENCH_PARTITION,
      preload: "browser-workbench-preload.cjs",
    });
  });

  it("does not reattach the active WebContentsView during repeated bounds sync", () => {
    const added: object[] = [];
    const removed: object[] = [];
    const view = {};
    const host = new BrowserWorkbenchViewHost(() => ({
      addChildView: (child) => { added.push(child); },
      removeChildView: (child) => { removed.push(child); },
    }));

    host.attach(view as never);
    host.attach(view as never);

    assert.deepEqual(added, [view]);
    assert.deepEqual(removed, []);
    assert.equal(host.getActiveView(), view);
  });

  it("detaches the previous WebContentsView exactly once when switching surfaces", () => {
    const added: object[] = [];
    const removed: object[] = [];
    const firstView = {};
    const secondView = {};
    const host = new BrowserWorkbenchViewHost(() => ({
      addChildView: (child) => { added.push(child); },
      removeChildView: (child) => { removed.push(child); },
    }));

    host.attach(firstView as never);
    host.attach(secondView as never);

    assert.deepEqual(added, [firstView, secondView]);
    assert.deepEqual(removed, [firstView]);
    assert.equal(host.getActiveView(), secondView);
  });
});
