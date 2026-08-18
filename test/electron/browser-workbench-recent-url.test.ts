import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("browser workbench remembers the latest full URL for each origin", () => {
  const source = readFileSync(join(process.cwd(), "src/ui/components/BrowserWorkbenchPage.tsx"), "utf8");

  assert.match(source, /const targetUrl = url\.href/);
  assert.doesNotMatch(source, /const targetUrl = `\$\{url\.origin\}\/`/);
  assert.match(source, /function getBrowserTargetOrigin/);
  assert.match(source, /seenOrigins\.has\(origin\)/);
  assert.match(source, /getBrowserTargetOrigin\(url\) !== targetOrigin/);
  assert.match(source, /rememberLocalTarget\(event\.payload\.url\)/);
  assert.match(source, /toBrowserPageTarget\(value, \{ idPrefix: "recent", recent: true \}\)/);
  assert.doesNotMatch(source, /idPrefix: "recent", recent: true, localOnly: true/);
  assert.match(source, /<div className="mt-1 truncate text-\[17px\] text-muted">\{target\.url\}<\/div>/);
});

test("browser workbench keeps generic local ports separate from recent login destinations", () => {
  const source = readFileSync(join(process.cwd(), "src/ui/components/BrowserWorkbenchPage.tsx"), "utf8");

  const buildTargets = source.match(/function buildLocalBrowserTargets\(workspaceKey: string\): LocalBrowserTarget\[\] \{([\s\S]*?)\n\}/)?.[1];
  assert.ok(buildTargets, "expected buildLocalBrowserTargets implementation");
  assert.match(buildTargets, /readRecentLocalBrowserTargets\(workspaceKey\)/);
  assert.match(buildTargets, /idPrefix: "default", localOnly: true/);
  assert.doesNotMatch(buildTargets, /window\.location\.href/);
  assert.match(source, /isProbeableBrowserTarget/);
  assert.match(source, /isProbeableBrowserTarget\(target\.url\)\s*\?\s*"checking"\s*:\s*"unknown"/);
  assert.match(source, /if \(!isProbeableBrowserTarget\(target\.url\)\) return/);
});
