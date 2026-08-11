import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";

import {
  remapSnapshotWorkspacePaths,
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

  const productionWorkspace = path.join(sourceDir, "channels", "lark", "oc_snapshot");
  const externalWorkspace = path.join(root, "external-workspace");
  mkdirSync(productionWorkspace, { recursive: true });
  const sessions = new Database(path.join(sourceDir, "sessions.db"));
  sessions.exec([
    "CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, cwd TEXT);",
    "CREATE TABLE project_profiles (cwd TEXT PRIMARY KEY, data TEXT);",
    "CREATE TABLE channel_workspace_routes (provider TEXT, workspace_id TEXT, workspace_root TEXT);",
    "CREATE TABLE channel_session_routes (provider TEXT, workspace_id TEXT, conversation_id TEXT, workspace_root TEXT);",
  ].join("\n"));
  sessions.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("1", "Production chat", productionWorkspace);
  sessions.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run("2", "External chat", externalWorkspace);
  sessions.prepare("INSERT INTO project_profiles VALUES (?, ?)").run(productionWorkspace, "{}");
  sessions.prepare("INSERT INTO channel_workspace_routes VALUES (?, ?, ?)").run("lark", "oc_snapshot", productionWorkspace);
  sessions.prepare("INSERT INTO channel_session_routes VALUES (?, ?, ?, ?)").run("lark", "oc_snapshot", "oc_snapshot", productionWorkspace);
  sessions.close();

  const workspaceState = new Database(path.join(sourceDir, "state", "workspace.sqlite"));
  workspaceState.exec("CREATE TABLE workspaces (name TEXT); INSERT INTO workspaces VALUES ('Production workspace');");
  workspaceState.close();

  try {
    const result = await snapshotProductionUserData({ sourceDir, destinationDir });

    assert.deepEqual(result, { sourceExists: true, databaseCount: 2 });
    assert.equal(readFileSync(path.join(destinationDir, "agent-runtime.json"), "utf8"), "{\"theme\":\"production\"}");
    assert.equal(existsSync(path.join(destinationDir, "Cache", "temporary")), false);

    const developmentWorkspace = path.join(destinationDir, "channels", "lark", "oc_snapshot");
    const copiedSessions = new Database(path.join(destinationDir, "sessions.db"), { readonly: true });
    assert.equal(copiedSessions.prepare("SELECT title FROM sessions WHERE id = '1'").get().title, "Production chat");
    assert.equal(copiedSessions.prepare("SELECT cwd FROM sessions WHERE id = '1'").get().cwd, developmentWorkspace);
    assert.equal(copiedSessions.prepare("SELECT cwd FROM sessions WHERE id = '2'").get().cwd, externalWorkspace);
    assert.equal(copiedSessions.prepare("SELECT cwd FROM project_profiles").get().cwd, developmentWorkspace);
    assert.equal(copiedSessions.prepare("SELECT workspace_root FROM channel_workspace_routes").get().workspace_root, developmentWorkspace);
    assert.equal(copiedSessions.prepare("SELECT workspace_root FROM channel_session_routes").get().workspace_root, developmentWorkspace);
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

test("reused development snapshots repair workspace paths from their source profile", () => {
  const root = mkdtempSync(path.join(tmpdir(), "tech-cc-hub-dev-snapshot-repair-"));
  const sourceDir = path.join(root, "production");
  const snapshotDir = path.join(root, "development");
  const staleWorkspace = path.join(sourceDir, "channels", "lark", "oc_stale");
  const copiedWorkspace = path.join(snapshotDir, "channels", "lark", "oc_stale");
  mkdirSync(path.dirname(copiedWorkspace), { recursive: true });
  const sessions = new Database(path.join(snapshotDir, "sessions.db"));
  sessions.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, cwd TEXT);");
  sessions.prepare("INSERT INTO sessions VALUES (?, ?)").run("1", staleWorkspace);
  sessions.close();

  try {
    remapSnapshotWorkspacePaths({ snapshotDir, sourceDir, destinationDir: snapshotDir });
    const repairedSessions = new Database(path.join(snapshotDir, "sessions.db"), { readonly: true });
    assert.equal(repairedSessions.prepare("SELECT cwd FROM sessions WHERE id = '1'").get().cwd, copiedWorkspace);
    repairedSessions.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
