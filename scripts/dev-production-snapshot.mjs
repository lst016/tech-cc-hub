import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

// better-sqlite3 需按 Electron ABI 编译；Node 启动脚本按需探测，失败时可跳过快照。
const require = createRequire(import.meta.url);
function loadSqliteDatabase() {
  const Database = require("better-sqlite3");
  // require 只加载 JS 包装；构造时才会 dlopen 原生模块。
  const probe = new Database(":memory:");
  probe.close();
  return Database;
}

const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "utf8");
const EPHEMERAL_DIRECTORIES = new Set([
  "Cache",
  "Code Cache",
  "GPUCache",
  "DawnGraphiteCache",
  "DawnWebGPUCache",
  "GrShaderCache",
  "ShaderCache",
  "Crashpad",
  "Crash Reports",
  "logs",
  "Network",
]);
const EPHEMERAL_FILES = new Set(["SingletonCookie", "SingletonLock", "SingletonSocket"]);
const SNAPSHOT_PATH_COLUMNS = [
  ["sessions", "cwd"],
  ["project_profiles", "cwd"],
  ["channel_workspace_routes", "workspace_root"],
  ["channel_session_routes", "workspace_root"],
];

function resolveDirectory(value) {
  return path.resolve(value);
}

function assertSafeSnapshotPaths(sourceDir, destinationDir) {
  const source = resolveDirectory(sourceDir);
  const destination = resolveDirectory(destinationDir);
  const sourceRoot = path.parse(source).root;
  const destinationRoot = path.parse(destination).root;
  if (source === sourceRoot || destination === destinationRoot) {
    throw new Error("开发资料快照不能以磁盘根目录作为源或目标。");
  }
  if (source === destination || destination.startsWith(`${source}${path.sep}`) || source.startsWith(`${destination}${path.sep}`)) {
    throw new Error("开发资料快照的源目录与目标目录必须互不嵌套。");
  }
}

function isSqliteDatabase(filePath) {
  let descriptor;
  try {
    descriptor = openSync(filePath, "r");
    const header = Buffer.alloc(SQLITE_HEADER.length);
    const read = readSync(descriptor, header, 0, header.length, 0);
    return read === SQLITE_HEADER.length && header.equals(SQLITE_HEADER);
  } catch {
    return false;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function shouldCopyProfilePath(sourceDir, sourcePath) {
  const relativePath = path.relative(sourceDir, sourcePath);
  if (!relativePath) return true;

  const segments = relativePath.split(path.sep);
  const name = segments.at(-1);
  if (segments.some((segment) => EPHEMERAL_DIRECTORIES.has(segment))) return false;
  if (EPHEMERAL_FILES.has(name) || /-(?:wal|shm)$/i.test(name)) return false;

  try {
    if (isSqliteDatabase(sourcePath)) return false;
  } catch {
    // An unreadable profile file is skipped by the copy operation below.
  }
  return true;
}

function listSqliteDatabases(directory) {
  const databases = [];
  const visit = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!EPHEMERAL_DIRECTORIES.has(entry.name)) visit(entryPath);
        continue;
      }
      if (entry.isFile() && !/-(?:wal|shm)$/i.test(entry.name) && isSqliteDatabase(entryPath)) {
        databases.push(entryPath);
      }
    }
  };
  visit(directory);
  return databases;
}

async function backupSqliteDatabase(sourcePath, destinationPath) {
  mkdirSync(path.dirname(destinationPath), { recursive: true });
  const Database = loadSqliteDatabase();
  const database = new Database(sourcePath, { readonly: true, fileMustExist: true });
  try {
    await database.backup(destinationPath);
  } finally {
    database.close();
  }
}

function remapSnapshotPath(value, sourceDir, destinationDir) {
  if (typeof value !== "string" || !path.isAbsolute(value)) return undefined;
  const relativePath = path.relative(sourceDir, value);
  if (
    relativePath === ".."
    || relativePath.startsWith(`..${path.sep}`)
    || path.isAbsolute(relativePath)
  ) {
    return undefined;
  }
  return relativePath ? path.join(destinationDir, relativePath) : destinationDir;
}

function hasColumn(database, table, column) {
  return database
    .prepare(`pragma table_info(${table})`)
    .all()
    .some((entry) => entry.name === column);
}

export function remapSnapshotWorkspacePaths({ snapshotDir, sourceDir, destinationDir }) {
  const sessionDatabasePath = path.join(snapshotDir, "sessions.db");
  if (!existsSync(sessionDatabasePath)) return;

  let Database;
  try {
    Database = loadSqliteDatabase();
  } catch (error) {
    console.warn(
      `[dev:snapshot] better-sqlite3 unavailable in Node, skip workspace path remap: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return;
  }
  const database = new Database(sessionDatabasePath);
  try {
    const updates = SNAPSHOT_PATH_COLUMNS
      .filter(([table, column]) => hasColumn(database, table, column))
      .flatMap(([table, column]) => {
        const rows = database
          .prepare(`select rowid, ${column} as value from ${table} where typeof(${column}) = 'text'`)
          .all();
        return rows.flatMap((row) => {
          const remapped = remapSnapshotPath(row.value, sourceDir, destinationDir);
          return remapped && remapped !== row.value
            ? [{ table, column, rowid: row.rowid, value: remapped }]
            : [];
        });
      });
    const statements = new Map();
    const updateAll = database.transaction(() => {
      for (const update of updates) {
        const key = `${update.table}.${update.column}`;
        let statement = statements.get(key);
        if (!statement) {
          statement = database.prepare(`update ${update.table} set ${update.column} = ? where rowid = ?`);
          statements.set(key, statement);
        }
        statement.run(update.value, update.rowid);
      }
    });
    updateAll();
  } finally {
    database.close();
  }
}

export function resolveProductionUserDataDir({
  appDataDir = process.env.APPDATA || tmpdir(),
  override = process.env.TECH_CC_HUB_PRODUCTION_USER_DATA_DIR,
} = {}) {
  return resolveDirectory(override?.trim() || path.join(appDataDir, "tech-cc-hub"));
}

/**
 * Creates a read/write development profile from a consistent production-data
 * snapshot. SQLite files use the online backup API so a running production app
 * never shares database files with the development process.
 */
export async function snapshotProductionUserData({ sourceDir, destinationDir }) {
  const source = resolveDirectory(sourceDir);
  const destination = resolveDirectory(destinationDir);
  assertSafeSnapshotPaths(source, destination);

  if (!existsSync(source)) {
    mkdirSync(destination, { recursive: true });
    return { sourceExists: false, databaseCount: 0 };
  }

  try {
    loadSqliteDatabase();
  } catch (error) {
    console.warn(
      `[dev:snapshot] better-sqlite3 unavailable in Node, reuse existing snapshot: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    mkdirSync(destination, { recursive: true });
    return null;
  }

  const temporaryDestination = `${destination}.snapshot-${process.pid}-${Date.now()}`;
  rmSync(temporaryDestination, { recursive: true, force: true });

  try {
    cpSync(source, temporaryDestination, {
      recursive: true,
      dereference: false,
      filter: (sourcePath) => shouldCopyProfilePath(source, sourcePath),
    });

    const databases = listSqliteDatabases(source);
    for (const databasePath of databases) {
      const relativePath = path.relative(source, databasePath);
      await backupSqliteDatabase(databasePath, path.join(temporaryDestination, relativePath));
    }
    remapSnapshotWorkspacePaths({
      snapshotDir: temporaryDestination,
      sourceDir: source,
      destinationDir: destination,
    });

    rmSync(destination, { recursive: true, force: true });
    renameSync(temporaryDestination, destination);
    return { sourceExists: true, databaseCount: databases.length };
  } catch (error) {
    rmSync(temporaryDestination, { recursive: true, force: true });
    throw error;
  }
}
