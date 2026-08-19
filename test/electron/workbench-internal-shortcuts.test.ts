import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("workbench exposes the three internal systems as independent browser shortcuts", () => {
  const homeSource = readFileSync("src/ui/components/WorkbenchHome.tsx", "utf8");
  const railSource = readFileSync("src/ui/components/ActivityRail.tsx", "utf8");

  assert.match(homeSource, /https:\/\/ai\.pocketcity\.com\/skillhub\//);
  assert.match(homeSource, /https:\/\/dream\.pocketcity\.com\//);
  assert.match(homeSource, /https:\/\/ai\.pocketcity\.com\/models/);
  assert.match(homeSource, /AI 中台/);
  assert.match(homeSource, /onOpenInternalSystem\(url\)/);
  assert.match(homeSource, /aria-label=\{`打开\$\{label\}`\}/);
  assert.match(railSource, /onOpenInternalSystem=\{\(url\) => onOpenBrowser\?\.\(url\)\}/);
});
