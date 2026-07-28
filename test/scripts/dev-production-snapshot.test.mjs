import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";

import {
  resolveProductionUserDataDir,
  snapshotProductionUserData,
} from "../../scripts/dev-production-snapshot.mjs";

test("development snapshots preserve profile files and SQLite data without cache files", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "tech-cc-hub-dev-snapshot-"));
  const sourceDir = path.join(root, "production");
  const destinationDir = path.join(root, "development");
  mkdirSync(path.join(sourceDir, "Cache"), { recursive: true });
  mkdirSync(path.join(sourceDir, "state"), { recursive: true });
  writeFileSync(path.join(sourceDir, "agent-runtime.json"), "{\"theme\":\"production\"}");
  writeFileSync(path.join(sourceDir, "Cache", "temporary"), "discard me");

  const sessions = new Database(path.join(sourceDir, "sessions.db"));
  sessions.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT); INSERT INTO sessions VALUES ('1', 'Production chat');");
  sessions.close();

  const workspaceState = new Database(path.join(sourceDir, "state", "workspace.sqlite"));
  workspaceState.exec("CREATE TABLE workspaces (name TEXT); INSERT INTO workspaces VALUES ('Production workspace');");
  workspaceState.close();

  try {
    const result = await snapshotProductionUserData({ sourceDir, destinationDir });

    assert.deepEqual(result, { sourceExists: true, databaseCount: 2 });
    assert.equal(readFileSync(path.join(destinationDir, "agent-runtime.json"), "utf8"), "{\"theme\":\"production\"}");
    assert.equal(existsSync(path.join(destinationDir, "Cache", "temporary")), false);

    const copiedSessions = new Database(path.join(destinationDir, "sessions.db"), { readonly: true });
    assert.equal(copiedSessions.prepare("SELECT title FROM sessions WHERE id = '1'").get().title, "Production chat");
    copiedSessions.close();

    const copiedWorkspaceState = new Database(path.join(destinationDir, "state", "workspace.sqlite"), { readonly: true });
    assert.equal(copiedWorkspaceState.prepare("SELECT name FROM workspaces").get().name, "Production workspace");
    copiedWorkspaceState.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("production data path defaults to the Tech CC Hub roaming profile", () => {
  assert.equal(
    resolveProductionUserDataDir({ appDataDir: "C:/Users/example/AppData/Roaming" }),
    path.resolve("C:/Users/example/AppData/Roaming/tech-cc-hub"),
  );
});
