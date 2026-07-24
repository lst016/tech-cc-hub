// Teambition 项目 → 本地工作区映射（SQLite）。
// 支持一项目多仓库（如 Domino Cafe → 主后台 / 客服后台 / 官网）。

import { randomUUID } from "crypto";
import { basename } from "path";
import Database from "better-sqlite3";

export type ProjectWorkspaceMap = {
  id: string;
  projectId: string;
  projectName?: string;
  workspaceCwd: string;
  /** 用户备注，如「主后台」「客服后台」「官网」 */
  label?: string;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
};

export type ProjectWorkspaceMapInput = {
  projectId: string;
  projectName?: string;
  workspaceCwd: string;
  label?: string;
  /** 设为该项目的默认工作区；同项目其它条目会取消默认 */
  isDefault?: boolean;
};

export type ResolveProjectWorkspaceInput = {
  projectId?: string;
  projectName?: string;
};

let store: ProjectWorkspaceMapStore | null = null;

export function initializeProjectWorkspaceMapStore(dbPath: string): ProjectWorkspaceMapStore {
  store?.close();
  store = new ProjectWorkspaceMapStore(dbPath);
  return store;
}

export function getProjectWorkspaceMapStore(): ProjectWorkspaceMapStore {
  if (!store) {
    throw new Error("ProjectWorkspaceMapStore 未初始化");
  }
  return store;
}

export class ProjectWorkspaceMapStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    this.db = new Database(dbPath);
    this.db.pragma("journal_mode = WAL");
    this.initialize();
  }

  close(): void {
    this.db.close();
  }

  private initialize(): void {
    this.migrateFromSingleWorkspaceSchema();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS teambition_project_workspace_map (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        project_name TEXT,
        workspace_cwd TEXT NOT NULL,
        label TEXT,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(project_id, workspace_cwd)
      );

      CREATE INDEX IF NOT EXISTS idx_tb_project_map_project
        ON teambition_project_workspace_map(project_id);
      CREATE INDEX IF NOT EXISTS idx_tb_project_map_name
        ON teambition_project_workspace_map(project_name);
    `);
  }

  /** 旧表：project_id 主键、仅一路径 → 迁移为多工作区表 */
  private migrateFromSingleWorkspaceSchema(): void {
    const table = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'teambition_project_workspace_map'")
      .get() as { name?: string } | undefined;
    if (!table?.name) return;

    const columns = this.db.prepare("PRAGMA table_info(teambition_project_workspace_map)").all() as Array<{ name: string }>;
    const names = new Set(columns.map((column) => column.name));
    if (names.has("id") && names.has("is_default")) return;
    if (!names.has("project_id") || !names.has("workspace_cwd")) return;

    this.db.exec(`
      ALTER TABLE teambition_project_workspace_map RENAME TO teambition_project_workspace_map_legacy;
    `);
    this.db.exec(`
      CREATE TABLE teambition_project_workspace_map (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        project_name TEXT,
        workspace_cwd TEXT NOT NULL,
        label TEXT,
        is_default INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE(project_id, workspace_cwd)
      );
    `);

    const legacyRows = this.db
      .prepare(
        `SELECT project_id, project_name, workspace_cwd, created_at, updated_at
         FROM teambition_project_workspace_map_legacy`,
      )
      .all() as Array<{
      project_id: string;
      project_name: string | null;
      workspace_cwd: string;
      created_at: number;
      updated_at: number;
    }>;

    const insert = this.db.prepare(
      `INSERT INTO teambition_project_workspace_map
        (id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
    );
    const migrate = this.db.transaction(() => {
      for (const row of legacyRows) {
        insert.run(
          randomUUID(),
          row.project_id,
          row.project_name,
          row.workspace_cwd,
          guessLabel(row.workspace_cwd),
          row.created_at,
          row.updated_at,
        );
      }
    });
    migrate();
    this.db.exec(`DROP TABLE teambition_project_workspace_map_legacy`);
  }

  list(): ProjectWorkspaceMap[] {
    const rows = this.db
      .prepare(
        `SELECT id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at
         FROM teambition_project_workspace_map
         ORDER BY COALESCE(project_name, project_id) COLLATE NOCASE ASC,
                  is_default DESC,
                  COALESCE(label, workspace_cwd) COLLATE NOCASE ASC`,
      )
      .all() as DbRow[];
    return rows.map(mapRow);
  }

  listByProject(projectId: string): ProjectWorkspaceMap[] {
    const id = projectId.trim();
    if (!id) return [];
    const rows = this.db
      .prepare(
        `SELECT id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at
         FROM teambition_project_workspace_map
         WHERE project_id = ?
         ORDER BY is_default DESC, COALESCE(label, workspace_cwd) COLLATE NOCASE ASC`,
      )
      .all(id) as DbRow[];
    return rows.map(mapRow);
  }

  upsert(input: ProjectWorkspaceMapInput): ProjectWorkspaceMap {
    const projectId = input.projectId.trim();
    const workspaceCwd = input.workspaceCwd.trim();
    if (!projectId) throw new Error("projectId 不能为空");
    if (!workspaceCwd) throw new Error("workspaceCwd 不能为空");

    const projectName = input.projectName?.trim() || null;
    const label = input.label?.trim() || guessLabel(workspaceCwd);
    const now = Date.now();
    const existing = this.db
      .prepare(
        `SELECT id, created_at, is_default FROM teambition_project_workspace_map
         WHERE project_id = ? AND workspace_cwd = ?`,
      )
      .get(projectId, workspaceCwd) as { id: string; created_at: number; is_default: number } | undefined;

    const siblings = this.listByProject(projectId).filter((item) => item.workspaceCwd !== workspaceCwd);
    let shouldDefault: boolean;
    if (input.isDefault === true) shouldDefault = true;
    else if (input.isDefault === false) shouldDefault = false;
    else if (!existing && siblings.length === 0) shouldDefault = true;
    else if (existing) shouldDefault = existing.is_default === 1;
    else shouldDefault = false;

    const id = existing?.id ?? randomUUID();
    const createdAt = existing?.created_at ?? now;

    const write = this.db.transaction(() => {
      if (shouldDefault) {
        this.db
          .prepare(`UPDATE teambition_project_workspace_map SET is_default = 0 WHERE project_id = ?`)
          .run(projectId);
      }
      this.db
        .prepare(
          `INSERT INTO teambition_project_workspace_map
            (id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(project_id, workspace_cwd) DO UPDATE SET
             project_name = COALESCE(excluded.project_name, teambition_project_workspace_map.project_name),
             label = COALESCE(excluded.label, teambition_project_workspace_map.label),
             is_default = excluded.is_default,
             updated_at = excluded.updated_at`,
        )
        .run(
          id,
          projectId,
          projectName,
          workspaceCwd,
          label,
          shouldDefault ? 1 : 0,
          createdAt,
          now,
        );
    });
    write();

    const row = this.db
      .prepare(
        `SELECT id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at
         FROM teambition_project_workspace_map WHERE id = ?`,
      )
      .get(id) as DbRow;
    return mapRow(row);
  }

  setDefault(mapId: string): ProjectWorkspaceMap | null {
    const id = mapId.trim();
    if (!id) return null;
    const current = this.db
      .prepare(
        `SELECT id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at
         FROM teambition_project_workspace_map WHERE id = ?`,
      )
      .get(id) as DbRow | undefined;
    if (!current) return null;

    const now = Date.now();
    const write = this.db.transaction(() => {
      this.db
        .prepare(`UPDATE teambition_project_workspace_map SET is_default = 0, updated_at = ? WHERE project_id = ?`)
        .run(now, current.project_id);
      this.db
        .prepare(`UPDATE teambition_project_workspace_map SET is_default = 1, updated_at = ? WHERE id = ?`)
        .run(now, id);
    });
    write();
    return this.getById(id);
  }

  remove(mapId: string): boolean {
    const id = mapId.trim();
    if (!id) return false;
    const current = this.getById(id);
    if (!current) return false;

    const result = this.db.prepare(`DELETE FROM teambition_project_workspace_map WHERE id = ?`).run(id);
    if (result.changes <= 0) return false;

    if (current.isDefault) {
      const next = this.listByProject(current.projectId)[0];
      if (next) this.setDefault(next.id);
    }
    return true;
  }

  /** 解析默认工作区：projectId → 默认条；否则 projectName → 该名下默认条 */
  resolve(input: ResolveProjectWorkspaceInput): ProjectWorkspaceMap | null {
    const projectId = input.projectId?.trim();
    if (projectId) {
      const byProject = this.listByProject(projectId);
      if (byProject.length > 0) {
        return byProject.find((item) => item.isDefault) ?? byProject[0] ?? null;
      }
    }

    const projectName = input.projectName?.trim();
    if (projectName) {
      const rows = this.db
        .prepare(
          `SELECT id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at
           FROM teambition_project_workspace_map
           WHERE project_name IS NOT NULL AND lower(project_name) = lower(?)
           ORDER BY is_default DESC, updated_at DESC`,
        )
        .all(projectName) as DbRow[];
      if (rows.length > 0) return mapRow(rows[0]);
    }

    return null;
  }

  private getById(id: string): ProjectWorkspaceMap | null {
    const row = this.db
      .prepare(
        `SELECT id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at
         FROM teambition_project_workspace_map WHERE id = ?`,
      )
      .get(id) as DbRow | undefined;
    return row ? mapRow(row) : null;
  }
}

type DbRow = {
  id: string;
  project_id: string;
  project_name: string | null;
  workspace_cwd: string;
  label: string | null;
  is_default: number;
  created_at: number;
  updated_at: number;
};

function mapRow(row: DbRow): ProjectWorkspaceMap {
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name ?? undefined,
    workspaceCwd: row.workspace_cwd,
    label: row.label ?? undefined,
    isDefault: row.is_default === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function guessLabel(cwd: string): string {
  const name = basename(cwd.replace(/[\\/]+$/, ""));
  return name || cwd;
}
