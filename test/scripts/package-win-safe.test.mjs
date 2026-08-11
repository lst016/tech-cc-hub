import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("Windows packaging stages and validates SQLite for the bundled Electron ABI", () => {
  const source = readFileSync("scripts/package-win-safe.mjs", "utf8");

  assert.match(source, /function rebuildSqliteForPackagedElectron\(\)/);
  assert.match(source, /function canReuseExistingSqliteForPackagedElectron\(\)/);
  assert.match(source, /if \(canReuseExistingSqliteForPackagedElectron\(\)\) return;/);
  assert.match(source, /reusing existing better-sqlite3 binary that loads in the bundled Electron runtime/);
  assert.match(source, /"prebuild-install"/);
  assert.match(source, /"--runtime",\s*"electron"/);
  assert.match(source, /"--config\.npmRebuild=false"/);
  assert.match(source, /function validatePackagedSqliteNativeModule\(\)/);
  assert.match(source, /ELECTRON_RUN_AS_NODE: "1"/);
  assert.match(source, /validatePackagedSqliteNativeModule\(\);/);
});
