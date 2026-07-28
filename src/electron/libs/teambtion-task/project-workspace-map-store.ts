// 项目 → 本地工作区映射（SQLite）。
// Teambition projectId 与飞书 projectKey 不是同一套 ID：用 binding（canonical）聚合，
// 两侧各挂一条 external ref，共享同一组本地仓库。

import { randomUUID } from "crypto";
import { basename } from "path";
import Database from "better-sqlite3";

import type { TaskBoardProvider } from "./task-board-types.js";

export type ProjectExternalRef = {
  provider: TaskBoardProvider;
  projectId: string;
  projectName?: string;
};

export type ProjectWorkspaceMap = {
  id: string;
  /** 跨数据源共享的绑定组 ID */
  bindingId: string;
  /** 兼容旧调用方：等于当前视角下的 external projectId；无视角时等于 bindingId */
  projectId: string;
  projectName?: string;
  workspaceCwd: string;
  /** 用户备注，如「主后台」「客服后台」「官网」 */
  label?: string;
  isDefault: boolean;
  createdAt: number;
  updatedAt: number;
};

export type ProjectBindingView = {
  bindingId: string;
  displayName?: string;
  refs: ProjectExternalRef[];
  workspaces: ProjectWorkspaceMap[];
};

export type ProjectWorkspaceMapInput = {
  projectId: string;
  projectName?: string;
  workspaceCwd: string;
  label?: string;
  /** 设为该绑定的默认工作区；同绑定其它条目会取消默认 */
  isDefault?: boolean;
  /** 默认 tb，保持旧调用兼容 */
  provider?: TaskBoardProvider;
  /** 指定挂到已有绑定（用于「关联到已有映射」） */
  bindingId?: string;
};

export type LinkProjectRefInput = {
  bindingId: string;
  provider: TaskBoardProvider;
  projectId: string;
  projectName?: string;
};

export type ResolveProjectWorkspaceInput = {
  projectId?: string;
  projectName?: string;
  provider?: TaskBoardProvider;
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

      CREATE TABLE IF NOT EXISTS project_id_alias (
        provider TEXT NOT NULL,
        project_id TEXT NOT NULL,
        binding_id TEXT NOT NULL,
        project_name TEXT,
        PRIMARY KEY (provider, project_id)
      );

      CREATE INDEX IF NOT EXISTS idx_project_id_alias_binding
        ON project_id_alias(binding_id);
    `);
    this.migrateAliasesFromLegacyMaps();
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

  /** 把历史 TB project_id 行登记为 alias(tb, project_id → binding=project_id) */
  private migrateAliasesFromLegacyMaps(): void {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT project_id, project_name
         FROM teambition_project_workspace_map`,
      )
      .all() as Array<{ project_id: string; project_name: string | null }>;

    const insert = this.db.prepare(
      `INSERT OR IGNORE INTO project_id_alias (provider, project_id, binding_id, project_name)
       VALUES ('tb', ?, ?, ?)`,
    );
    const write = this.db.transaction(() => {
      for (const row of rows) {
        insert.run(row.project_id, row.project_id, row.project_name);
      }
    });
    write();
  }

  listBindings(): ProjectBindingView[] {
    const aliasRows = this.db
      .prepare(
        `SELECT provider, project_id, binding_id, project_name
         FROM project_id_alias
         ORDER BY binding_id, provider, project_id`,
      )
      .all() as AliasRow[];

    const byBinding = new Map<string, ProjectExternalRef[]>();
    for (const row of aliasRows) {
      const list = byBinding.get(row.binding_id) ?? [];
      list.push({
        provider: row.provider as TaskBoardProvider,
        projectId: row.project_id,
        projectName: row.project_name ?? undefined,
      });
      byBinding.set(row.binding_id, list);
    }

    // 兼容：有 workspace 但还没 alias 的旧数据（迁移后不应出现）
    const workspaceBindingIds = this.db
      .prepare(`SELECT DISTINCT project_id FROM teambition_project_workspace_map`)
      .all() as Array<{ project_id: string }>;
    for (const row of workspaceBindingIds) {
      if (!byBinding.has(row.project_id)) {
        byBinding.set(row.project_id, [{ provider: "tb", projectId: row.project_id }]);
      }
    }

    const views: ProjectBindingView[] = [];
    for (const [bindingId, refs] of byBinding) {
      const workspaces = this.listWorkspacesByBinding(bindingId);
      const displayName =
        refs.find((ref) => ref.projectName)?.projectName
        || workspaces.find((item) => item.projectName)?.projectName
        || undefined;
      views.push({
        bindingId,
        displayName,
        refs,
        workspaces: workspaces.map((item) => ({
          ...item,
          bindingId,
          projectId: refs[0]?.projectId ?? bindingId,
          projectName: displayName ?? item.projectName,
        })),
      });
    }

    return views.sort((a, b) => {
      const an = (a.displayName || a.refs[0]?.projectId || a.bindingId).toLowerCase();
      const bn = (b.displayName || b.refs[0]?.projectId || b.bindingId).toLowerCase();
      return an.localeCompare(bn, "zh-CN");
    });
  }

  /** 兼容旧 IPC：展开为 workspace 行；可按 provider 过滤视角 */
  list(provider?: TaskBoardProvider): ProjectWorkspaceMap[] {
    const bindings = this.listBindings();
    const rows: ProjectWorkspaceMap[] = [];
    for (const binding of bindings) {
      const refs = provider
        ? binding.refs.filter((ref) => ref.provider === provider)
        : binding.refs;
      if (refs.length === 0) continue;
      for (const ref of refs) {
        for (const workspace of binding.workspaces) {
          rows.push({
            ...workspace,
            bindingId: binding.bindingId,
            projectId: ref.projectId,
            projectName: ref.projectName || binding.displayName || workspace.projectName,
          });
        }
      }
    }
    return rows.sort((a, b) => {
      const projectCmp = (a.projectName || a.projectId).localeCompare(b.projectName || b.projectId, "zh-CN");
      if (projectCmp !== 0) return projectCmp;
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return (a.label || a.workspaceCwd).localeCompare(b.label || b.workspaceCwd, "zh-CN");
    });
  }

  listByProject(projectId: string, provider: TaskBoardProvider = "tb"): ProjectWorkspaceMap[] {
    const bindingId = this.resolveBindingId(provider, projectId);
    if (!bindingId) return [];
    const workspaces = this.listWorkspacesByBinding(bindingId);
    const alias = this.getAlias(provider, projectId);
    return workspaces.map((item) => ({
      ...item,
      bindingId,
      projectId,
      projectName: alias?.project_name ?? item.projectName,
    }));
  }

  upsert(input: ProjectWorkspaceMapInput): ProjectWorkspaceMap {
    const provider: TaskBoardProvider = input.provider ?? "tb";
    const externalProjectId = input.projectId.trim();
    const workspaceCwd = input.workspaceCwd.trim();
    if (!externalProjectId) throw new Error("projectId 不能为空");
    if (!workspaceCwd) throw new Error("workspaceCwd 不能为空");

    const projectName = input.projectName?.trim() || null;
    const label = input.label?.trim() || guessLabel(workspaceCwd);
    const now = Date.now();

    let bindingId = input.bindingId?.trim() || this.resolveBindingId(provider, externalProjectId);
    if (!bindingId) {
      bindingId = randomUUID();
    }

    const existing = this.db
      .prepare(
        `SELECT id, created_at, is_default FROM teambition_project_workspace_map
         WHERE project_id = ? AND workspace_cwd = ?`,
      )
      .get(bindingId, workspaceCwd) as { id: string; created_at: number; is_default: number } | undefined;

    const siblings = this.listWorkspacesByBinding(bindingId).filter((item) => item.workspaceCwd !== workspaceCwd);
    let shouldDefault: boolean;
    if (input.isDefault === true) shouldDefault = true;
    else if (input.isDefault === false) shouldDefault = false;
    else if (!existing && siblings.length === 0) shouldDefault = true;
    else if (existing) shouldDefault = existing.is_default === 1;
    else shouldDefault = false;

    const id = existing?.id ?? randomUUID();
    const createdAt = existing?.created_at ?? now;

    const write = this.db.transaction(() => {
      this.upsertAlias({
        provider,
        projectId: externalProjectId,
        bindingId,
        projectName,
      });

      if (shouldDefault) {
        this.db
          .prepare(`UPDATE teambition_project_workspace_map SET is_default = 0 WHERE project_id = ?`)
          .run(bindingId);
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
          bindingId,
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
    return {
      ...mapRow(row),
      bindingId,
      projectId: externalProjectId,
      projectName: projectName ?? undefined,
    };
  }

  linkRef(input: LinkProjectRefInput): ProjectBindingView | null {
    const bindingId = input.bindingId.trim();
    const projectId = input.projectId.trim();
    if (!bindingId || !projectId) return null;

    const workspaces = this.listWorkspacesByBinding(bindingId);
    if (workspaces.length === 0) {
      // 允许先挂 ref 再绑仓：只要 binding 已有任意 alias 或用户指定的 bindingId 存在于 alias
      const anyAlias = this.db
        .prepare(`SELECT 1 FROM project_id_alias WHERE binding_id = ? LIMIT 1`)
        .get(bindingId);
      if (!anyAlias) return null;
    }

    const existing = this.getAlias(input.provider, projectId);
    if (existing && existing.binding_id !== bindingId) {
      throw new Error(`该 ${providerLabel(input.provider)} 项目已关联到其他映射，请先解除后再关联`);
    }

    this.upsertAlias({
      provider: input.provider,
      projectId,
      bindingId,
      projectName: input.projectName?.trim() || null,
    });
    return this.listBindings().find((item) => item.bindingId === bindingId) ?? null;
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

    const bindingId = current.bindingId;
    const result = this.db.prepare(`DELETE FROM teambition_project_workspace_map WHERE id = ?`).run(id);
    if (result.changes <= 0) return false;

    const remaining = this.listWorkspacesByBinding(bindingId);
    if (current.isDefault && remaining.length > 0) {
      this.setDefault(remaining[0].id);
    }
    if (remaining.length === 0) {
      this.db.prepare(`DELETE FROM project_id_alias WHERE binding_id = ?`).run(bindingId);
    }
    return true;
  }

  removeRef(provider: TaskBoardProvider, projectId: string): boolean {
    const id = projectId.trim();
    if (!id) return false;
    const alias = this.getAlias(provider, id);
    if (!alias) return false;
    this.db
      .prepare(`DELETE FROM project_id_alias WHERE provider = ? AND project_id = ?`)
      .run(provider, id);
    const left = this.db
      .prepare(`SELECT COUNT(1) AS c FROM project_id_alias WHERE binding_id = ?`)
      .get(alias.binding_id) as { c: number };
    if (left.c === 0) {
      this.db
        .prepare(`DELETE FROM teambition_project_workspace_map WHERE project_id = ?`)
        .run(alias.binding_id);
    }
    return true;
  }

  /** 解析默认工作区：provider+projectId → binding → 默认仓；否则 projectName */
  resolve(input: ResolveProjectWorkspaceInput): ProjectWorkspaceMap | null {
    const provider: TaskBoardProvider = input.provider ?? "tb";
    const projectId = input.projectId?.trim();
    if (projectId) {
      const byProject = this.listByProject(projectId, provider);
      if (byProject.length > 0) {
        return byProject.find((item) => item.isDefault) ?? byProject[0] ?? null;
      }
    }

    const projectName = input.projectName?.trim();
    if (projectName) {
      const alias = this.db
        .prepare(
          `SELECT provider, project_id, binding_id, project_name
           FROM project_id_alias
           WHERE project_name IS NOT NULL AND lower(project_name) = lower(?)
           ORDER BY CASE provider WHEN ? THEN 0 ELSE 1 END, project_id`,
        )
        .get(projectName, provider) as AliasRow | undefined;
      if (alias) {
        const byProject = this.listByProject(alias.project_id, alias.provider as TaskBoardProvider);
        if (byProject.length > 0) {
          return byProject.find((item) => item.isDefault) ?? byProject[0] ?? null;
        }
      }

      const rows = this.db
        .prepare(
          `SELECT id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at
           FROM teambition_project_workspace_map
           WHERE project_name IS NOT NULL AND lower(project_name) = lower(?)
           ORDER BY is_default DESC, updated_at DESC`,
        )
        .all(projectName) as DbRow[];
      if (rows.length > 0) {
        const row = mapRow(rows[0]);
        return { ...row, bindingId: row.projectId };
      }
    }

    return null;
  }

  private listWorkspacesByBinding(bindingId: string): ProjectWorkspaceMap[] {
    const id = bindingId.trim();
    if (!id) return [];
    const rows = this.db
      .prepare(
        `SELECT id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at
         FROM teambition_project_workspace_map
         WHERE project_id = ?
         ORDER BY is_default DESC, COALESCE(label, workspace_cwd) COLLATE NOCASE ASC`,
      )
      .all(id) as DbRow[];
    return rows.map((row) => ({ ...mapRow(row), bindingId: id }));
  }

  private resolveBindingId(provider: TaskBoardProvider, projectId: string): string | null {
    const alias = this.getAlias(provider, projectId);
    if (alias) return alias.binding_id;

    // 兼容：旧数据 workspace.project_id 仍是 TB 外部 id，且尚未建 alias
    if (provider === "tb") {
      const legacy = this.db
        .prepare(
          `SELECT 1 FROM teambition_project_workspace_map WHERE project_id = ? LIMIT 1`,
        )
        .get(projectId);
      if (legacy) return projectId;
    }
    return null;
  }

  private getAlias(provider: TaskBoardProvider, projectId: string): AliasRow | undefined {
    return this.db
      .prepare(
        `SELECT provider, project_id, binding_id, project_name
         FROM project_id_alias WHERE provider = ? AND project_id = ?`,
      )
      .get(provider, projectId) as AliasRow | undefined;
  }

  private upsertAlias(input: {
    provider: TaskBoardProvider;
    projectId: string;
    bindingId: string;
    projectName: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO project_id_alias (provider, project_id, binding_id, project_name)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(provider, project_id) DO UPDATE SET
           binding_id = excluded.binding_id,
           project_name = COALESCE(excluded.project_name, project_id_alias.project_name)`,
      )
      .run(input.provider, input.projectId, input.bindingId, input.projectName);
  }

  private getById(id: string): ProjectWorkspaceMap | null {
    const row = this.db
      .prepare(
        `SELECT id, project_id, project_name, workspace_cwd, label, is_default, created_at, updated_at
         FROM teambition_project_workspace_map WHERE id = ?`,
      )
      .get(id) as DbRow | undefined;
    if (!row) return null;
    const bindingId = row.project_id;
    const refs = this.db
      .prepare(
        `SELECT provider, project_id, binding_id, project_name
         FROM project_id_alias WHERE binding_id = ?`,
      )
      .all(bindingId) as AliasRow[];
    const preferred = refs[0];
    return {
      ...mapRow(row),
      bindingId,
      projectId: preferred?.project_id ?? bindingId,
      projectName: preferred?.project_name ?? row.project_name ?? undefined,
    };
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

type AliasRow = {
  provider: string;
  project_id: string;
  binding_id: string;
  project_name: string | null;
};

function mapRow(row: DbRow): ProjectWorkspaceMap {
  return {
    id: row.id,
    bindingId: row.project_id,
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

function providerLabel(provider: TaskBoardProvider): string {
  return provider === "feishu-project" ? "飞书项目" : "Teambition";
}
