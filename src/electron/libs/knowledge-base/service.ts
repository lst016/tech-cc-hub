// 核心索引、分块与检索直接移植自上游；本文件只负责 tech-cc-hub 的生命周期和持久化适配。
import { app } from "electron";
import { createHash, randomUUID } from "node:crypto";
import chokidar, { type FSWatcher } from "chokidar";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { KnowledgeBase } from "../../../shared/knowledge-base/types.js";
import { chunkKnowledgeDocuments } from "./pipeline/indexing/chunk.js";
import { loadKnowledgeFile } from "./pipeline/readers/file-reader.js";
import { createKnowledgeIndexStoreAtPath } from "./pipeline/vectorstore/indexStore/createIndexStore.js";
import { hashEmbeddingText } from "./pipeline/vectorstore/indexStore/hashing.js";
import { embedWithConfiguredKnowledgeModel } from "./ai-host.js";

export type KnowledgeBaseRecord = KnowledgeBase & { itemCount: number };
export type KnowledgeItemRecord = {
  id: string;
  baseId: string;
  name: string;
  sourcePath: string | null;
  type: "file" | "directory" | "url" | "note";
  relativePath: string;
  status: "processing" | "completed" | "failed";
  error: string | null;
  createdAt: string;
  parentId?: string | null;
  sourceHash?: string | null;
  lastSyncedAt?: string | null;
};

export type KnowledgeDirectoryEntryRecord = KnowledgeItemRecord & {
  /** 上游目录面板按当前层级投影；虚拟目录没有独立索引记录。 */
  browsePath: string;
  virtual: boolean;
};

export type KnowledgeItemPreviewRecord = {
  id: string;
  name: string;
  content: string;
  language: "markdown" | "text";
  sourceRoot: string;
};

export type KnowledgeItemChunkRecord = {
  id: string;
  index: number;
  content: string;
};

type Registry = {
  bases: KnowledgeBaseRecord[];
  items: KnowledgeItemRecord[];
  workspaceBindings?: Record<string, string[]>;
};
const EMPTY_REGISTRY: Registry = { bases: [], items: [], workspaceBindings: {} };

const normalizeWorkspaceKey = (workspaceCwd: string): string =>
  path.resolve(workspaceCwd.trim()).toLowerCase();

const normalizeBaseIds = (baseIds: unknown): string[] =>
  Array.isArray(baseIds)
    ? [...new Set(baseIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0))]
    : [];

const rootDir = (): string =>
  path.join(app.getPath("userData"), "knowledge-bases");
const registryPath = (): string => path.join(rootDir(), "registry.json");
const baseDir = (id: string): string => path.join(rootDir(), id);
const indexPath = (id: string): string =>
  path.join(baseDir(id), ".tech", "index.sqlite");

const readRegistry = (): Registry => {
  try {
    return JSON.parse(readFileSync(registryPath(), "utf8")) as Registry;
  } catch {
    return structuredClone(EMPTY_REGISTRY);
  }
};
const writeRegistry = (value: Registry): void => {
  mkdirSync(rootDir(), { recursive: true });
  writeFileSync(registryPath(), JSON.stringify(value, null, 2), "utf8");
};

export const listKnowledgeBases = (): KnowledgeBaseRecord[] =>
  readRegistry().bases;

export const getKnowledgeWorkspaceBinding = (workspaceCwd: string): string[] => {
  if (!workspaceCwd.trim()) return [];
  return normalizeBaseIds(readRegistry().workspaceBindings?.[normalizeWorkspaceKey(workspaceCwd)]);
};

export const setKnowledgeWorkspaceBinding = (
  workspaceCwd: string,
  baseIds: string[],
): string[] => {
  if (!workspaceCwd.trim()) throw new Error("工作区路径不能为空");
  const registry = readRegistry();
  const resolvedBaseIds = normalizeBaseIds(baseIds)
    .filter((id) => registry.bases.some((base) => base.id === id));
  const key = normalizeWorkspaceKey(workspaceCwd);
  registry.workspaceBindings ??= {};
  if (resolvedBaseIds.length > 0) registry.workspaceBindings[key] = resolvedBaseIds;
  else delete registry.workspaceBindings[key];
  writeRegistry(registry);
  return resolvedBaseIds;
};

export type CreateKnowledgeBaseInput = {
  name: string;
  embeddingModelId?: string | null;
};

export const createKnowledgeBase = async (
  input: string | CreateKnowledgeBaseInput,
): Promise<KnowledgeBaseRecord> => {
  const requested =
    typeof input === "string" ? { name: input, embeddingModelId: null } : input;
  const embeddingModelId = requested.embeddingModelId?.trim() || null;
  const dimensions = embeddingModelId
    ? ((
        await embedWithConfiguredKnowledgeModel(embeddingModelId, [
          "dimension probe",
        ])
      )[0]?.length ?? null)
    : null;
  const now = new Date().toISOString();
  const base: KnowledgeBaseRecord = {
    id: randomUUID(),
    name: requested.name.trim(),
    groupId: null,
    dimensions,
    embeddingModelId,
    status: "completed",
    error: null,
    rerankModelId: null,
    fileProcessorId: null,
    chunkSize: 1024,
    chunkOverlap: 200,
    chunkStrategy: "structured",
    chunkSeparator: "\\n\\n",
    threshold: 0,
    documentCount: 6,
    createdAt: now,
    updatedAt: now,
    itemCount: 0,
  };
  if (!base.name) throw new Error("知识库名称不能为空");
  mkdirSync(path.dirname(indexPath(base.id)), { recursive: true });
  const store = createKnowledgeIndexStoreAtPath(indexPath(base.id), {
    baseId: base.id,
  });
  store.close();
  const registry = readRegistry();
  registry.bases.push(base);
  writeRegistry(registry);
  return base;
};

export const deleteKnowledgeBase = (baseId: string): void => {
  const registry = readRegistry();
  for (const directory of registry.items)
    if (directory.baseId === baseId && directory.type === "directory")
      stopKnowledgeDirectoryWatcher(directory.id);
  registry.bases = registry.bases.filter((base) => base.id !== baseId);
  registry.items = registry.items.filter((item) => item.baseId !== baseId);
  writeRegistry(registry);
  rmSync(baseDir(baseId), { recursive: true, force: true });
};

const activeDirectoryJobs = new Set<string>();
const DIRECTORY_SYNC_DEBOUNCE_MS = 750;
const directoryWatchers = new Map<string, FSWatcher>();
const pendingDirectoryChanges = new Map<string, Set<string>>();
const directorySyncTimers = new Map<string, ReturnType<typeof setTimeout>>();

const isSupportedKnowledgeFile = (filePath: string): boolean =>
  KNOWLEDGE_FILE_EXTENSIONS.has(path.extname(filePath).toLowerCase());

const hashKnowledgeSource = (filePath: string): string =>
  createHash("sha256").update(readFileSync(filePath)).digest("hex");

export const listKnowledgeItems = (baseId: string): KnowledgeItemRecord[] => {
  const registry = readRegistry();
  let changed = false;
  // 后台导入不会跨主进程重启恢复；把遗留状态明确标成失败，避免永久显示“处理中”。
  for (const item of registry.items) {
    if (
      item.baseId === baseId &&
      item.status === "processing" &&
      !activeDirectoryJobs.has(item.id)
    ) {
      item.status = "failed";
      item.error = "导入已中断，请删除后重新添加";
      changed = true;
    }
  }
  if (changed) writeRegistry(registry);
  return registry.items.filter(
    (item) => item.baseId === baseId && !item.parentId,
  );
};

/**
 * 返回一个知识库的全部条目（含目录子项）。`listKnowledgeItems` 只返回顶层条目，
 * 而目录导入的知识库大部分文档是子项；文档清单预注入和标题匹配需要看到全部子项。
 */
export const listAllKnowledgeItems = (baseId: string): KnowledgeItemRecord[] => {
  const registry = readRegistry();
  return registry.items.filter((item) => item.baseId === baseId);
};

const normalizeBrowsePath = (value: string): string => {
  const normalized = value.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!normalized) return "";
  if (
    normalized.split("/").some((segment) => segment === ".." || segment === ".")
  )
    throw new Error("目录路径无效");
  return normalized;
};

/**
 * 上游来源：src/renderer/pages/knowledge/panels/dataSource/DataSourcePanel.tsx。
 * 直接移植其“目录下钻”数据语义：根目录仍是一条数据源，
 * 进入后只投影当前层的直属目录与文件；目录由已持久化的子文件路径聚合生成。
 */
export const listKnowledgeDirectoryEntries = (
  baseId: string,
  directoryId: string,
  browsePath = "",
): KnowledgeDirectoryEntryRecord[] => {
  const registry = readRegistry();
  const root = registry.items.find(
    (item) =>
      item.id === directoryId &&
      item.baseId === baseId &&
      item.type === "directory" &&
      !item.parentId,
  );
  if (!root?.sourcePath) throw new Error("目录数据源不存在");
  const currentPath = normalizeBrowsePath(browsePath);
  const prefix = currentPath ? `${currentPath}/` : "";
  const folders = new Map<string, KnowledgeItemRecord[]>();
  const files: KnowledgeDirectoryEntryRecord[] = [];

  for (const item of registry.items) {
    if (
      item.baseId !== baseId ||
      item.parentId !== directoryId ||
      !item.sourcePath
    )
      continue;
    const sourceRelativePath = path
      .relative(root.sourcePath, item.sourcePath)
      .replace(/\\/g, "/");
    if (
      !sourceRelativePath ||
      sourceRelativePath === ".." ||
      sourceRelativePath.startsWith("../") ||
      path.isAbsolute(sourceRelativePath)
    )
      continue;
    if (prefix && !sourceRelativePath.startsWith(prefix)) continue;
    const remainder = prefix
      ? sourceRelativePath.slice(prefix.length)
      : sourceRelativePath;
    if (!remainder) continue;
    const separatorIndex = remainder.indexOf("/");
    if (separatorIndex < 0) {
      files.push({ ...item, browsePath: sourceRelativePath, virtual: false });
      continue;
    }
    const folderPath = `${prefix}${remainder.slice(0, separatorIndex)}`;
    const descendants = folders.get(folderPath) ?? [];
    descendants.push(item);
    folders.set(folderPath, descendants);
  }

  const directoryEntries: KnowledgeDirectoryEntryRecord[] = [...folders].map(
    ([folderPath, descendants]) => {
      const failedCount = descendants.filter(
        (item) => item.status === "failed",
      ).length;
      const processing = descendants.some(
        (item) => item.status === "processing",
      );
      const status: KnowledgeItemRecord["status"] = processing
        ? "processing"
        : failedCount === descendants.length
          ? "failed"
          : "completed";
      return {
        id: `${directoryId}::${folderPath}`,
        baseId,
        name: folderPath.slice(folderPath.lastIndexOf("/") + 1),
        sourcePath: path.join(root.sourcePath!, ...folderPath.split("/")),
        type: "directory",
        relativePath: "",
        status,
        error: failedCount > 0 ? `${failedCount} 个文件处理失败` : null,
        createdAt: descendants.reduce(
          (latest, item) => (item.createdAt > latest ? item.createdAt : latest),
          root.createdAt,
        ),
        parentId: directoryId,
        browsePath: folderPath,
        virtual: true,
      };
    },
  );

  return [...directoryEntries, ...files].sort((left, right) => {
    if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
    return left.name.localeCompare(right.name, "zh-CN", {
      numeric: true,
      sensitivity: "base",
    });
  });
};

const PREVIEW_MAX_BYTES = 2 * 1024 * 1024;
const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown", ".mdx"]);
const EXTRACTED_PREVIEW_EXTENSIONS = new Set([".pdf", ".docx"]);

/** 上游 FilePreview 的知识库路径解析适配：优先读取知识库 raw 快照，原始路径只作兼容回退。 */
export const getKnowledgeItemPreview = async (
  baseId: string,
  itemId: string,
): Promise<KnowledgeItemPreviewRecord> => {
  const registry = readRegistry();
  const item = registry.items.find(
    (entry) => entry.baseId === baseId && entry.id === itemId,
  );
  if (!item || item.type === "directory") throw new Error("知识文件不存在");
  const storedPath = item.relativePath
    ? path.join(baseDir(baseId), "raw", item.relativePath)
    : null;
  const filePath =
    storedPath && existsSync(storedPath)
      ? storedPath
      : item.sourcePath && existsSync(item.sourcePath)
        ? item.sourcePath
        : null;
  if (!filePath) throw new Error("原始文件不可用");
  const extension = path.extname(item.name).toLowerCase();
  let content: string;
  if (EXTRACTED_PREVIEW_EXTENSIONS.has(extension)) {
    const documents = await loadKnowledgeFile(filePath);
    content = documents.map((document) => document.text).join("\n\n");
  } else {
    const size = statSync(filePath).size;
    if (size > PREVIEW_MAX_BYTES)
      throw new Error("文件超过 2 MiB，无法在应用内预览");
    content = readFileSync(filePath, "utf8");
  }
  if (Buffer.byteLength(content, "utf8") > PREVIEW_MAX_BYTES)
    throw new Error("文件内容超过 2 MiB，无法在应用内预览");
  return {
    id: item.id,
    name: item.name,
    content,
    language: MARKDOWN_EXTENSIONS.has(extension) ? "markdown" : "text",
    sourceRoot: item.sourcePath && existsSync(item.sourcePath)
      ? path.dirname(item.sourcePath)
      : path.dirname(filePath),
  };
};

export const listKnowledgeItemChunks = (
  baseId: string,
  itemId: string,
): KnowledgeItemChunkRecord[] => {
  const item = readRegistry().items.find(
    (entry) => entry.baseId === baseId && entry.id === itemId,
  );
  if (!item || item.type === "directory") throw new Error("知识文件不存在");
  const store = createKnowledgeIndexStoreAtPath(indexPath(baseId), { baseId });
  try {
    return store.listMaterialUnits(itemId).map((unit) => ({
      id: unit.unitId,
      index: unit.unitIndex,
      content: unit.text,
    }));
  } finally {
    store.close();
  }
};

export const reindexKnowledgeItem = async (
  baseId: string,
  itemId: string,
  traceId = "reindex",
): Promise<KnowledgeItemRecord> => {
  const registry = readRegistry();
  const base = registry.bases.find((entry) => entry.id === baseId);
  const item = registry.items.find(
    (entry) => entry.baseId === baseId && entry.id === itemId,
  );
  if (!base || !item || item.type === "directory")
    throw new Error("知识文件不存在");
  const storedPath = item.relativePath
    ? path.join(baseDir(baseId), "raw", item.relativePath)
    : null;
  const filePath =
    item.sourcePath && existsSync(item.sourcePath)
      ? item.sourcePath
      : storedPath && existsSync(storedPath)
        ? storedPath
        : null;
  if (!filePath) throw new Error("原始文件不可用");
  const sourceHash = item.type === "file" ? hashKnowledgeSource(filePath) : null;
  if (sourceHash && item.sourceHash === sourceHash) return item;
  item.status = "processing";
  item.error = null;
  writeRegistry(registry);
  const store = createKnowledgeIndexStoreAtPath(indexPath(baseId), { baseId });
  try {
    if (item.type === "file" && item.sourcePath && item.relativePath) {
      copyFileSync(item.sourcePath, path.join(baseDir(baseId), "raw", item.relativePath));
    }
    const documents = await loadKnowledgeFile(filePath);
    const chunked = chunkKnowledgeDocuments(base, documents);
    const vectors = base.embeddingModelId
      ? await embedWithConfiguredKnowledgeModel(
          base.embeddingModelId,
          chunked.chunks.map((chunk) => chunk.text),
          undefined,
          traceId,
        )
      : [];
    store.rebuildMaterial(item.id, {
      material: { relativePath: item.relativePath },
      content: { text: chunked.contentText },
      usesEmbeddings: Boolean(base.embeddingModelId),
      embeddings: chunked.chunks
        .map((chunk, index) => ({
          embeddingTextHash: hashEmbeddingText(chunk.text),
          vector: vectors[index],
        }))
        .filter(() => Boolean(base.embeddingModelId)),
      units: chunked.chunks.map((chunk) => ({
        unitType: "chunk",
        unitIndex: chunk.unitIndex,
        charStart: chunk.charStart,
        charEnd: chunk.charEnd,
      })),
    });
    const latest = readRegistry();
    const current = latest.items.find((entry) => entry.id === itemId);
    if (!current) throw new Error("知识文件已被删除");
    current.status = "completed";
    current.error = null;
    current.sourceHash = sourceHash;
    current.lastSyncedAt = new Date().toISOString();
    const latestBase = latest.bases.find((entry) => entry.id === baseId);
    if (latestBase) latestBase.updatedAt = new Date().toISOString();
    writeRegistry(latest);
    console.info("[knowledge-base][item:reindexed]", {
      traceId,
      baseId,
      itemId,
      chunkCount: chunked.chunks.length,
    });
    return current;
  } catch (reason) {
    const latest = readRegistry();
    const current = latest.items.find((entry) => entry.id === itemId);
    const message = reason instanceof Error ? reason.message : String(reason);
    if (current) {
      current.status = "failed";
      current.error = message;
      writeRegistry(latest);
    }
    console.error("[knowledge-base][item:reindex-failed]", {
      traceId,
      baseId,
      itemId,
      error: message,
    });
    throw reason;
  } finally {
    store.close();
  }
};

export type ReindexFailedKnowledgeItemsResult = {
  total: number;
  succeeded: number;
  failed: number;
  errors: Array<{ itemId: string; name: string; error: string }>;
};

/**
 * 当前目录的一键失败重试适配：虚拟目录本身没有索引记录，
 * 因此按根数据源与 browsePath 递归选中失败的真实文件，并顺序执行以保护模型限流。
 */
export const reindexFailedKnowledgeItems = async (
  baseId: string,
  directoryId: string,
  browsePath = "",
  traceId = "reindex-failed",
): Promise<ReindexFailedKnowledgeItemsResult> => {
  const registry = readRegistry();
  const root = registry.items.find(
    (item) =>
      item.id === directoryId &&
      item.baseId === baseId &&
      item.type === "directory" &&
      !item.parentId,
  );
  if (!root?.sourcePath) throw new Error("目录数据源不存在");
  const currentPath = normalizeBrowsePath(browsePath);
  const prefix = currentPath ? `${currentPath}/` : "";
  const targets = registry.items.filter((item) => {
    if (
      item.baseId !== baseId ||
      item.parentId !== directoryId ||
      item.type === "directory" ||
      item.status !== "failed" ||
      !item.sourcePath
    )
      return false;
    const sourceRelativePath = path
      .relative(root.sourcePath!, item.sourcePath)
      .replace(/\\/g, "/");
    if (
      !sourceRelativePath ||
      sourceRelativePath === ".." ||
      sourceRelativePath.startsWith("../") ||
      path.isAbsolute(sourceRelativePath)
    )
      return false;
    return !prefix || sourceRelativePath.startsWith(prefix);
  });
  const errors: ReindexFailedKnowledgeItemsResult["errors"] = [];
  let succeeded = 0;
  for (const [index, item] of targets.entries()) {
    try {
      await reindexKnowledgeItem(
        baseId,
        item.id,
        `${traceId}:${index + 1}/${targets.length}`,
      );
      succeeded += 1;
    } catch (reason) {
      errors.push({
        itemId: item.id,
        name: item.name,
        error: reason instanceof Error ? reason.message : String(reason),
      });
    }
  }
  const latest = readRegistry();
  const latestRoot = latest.items.find((item) => item.id === directoryId);
  if (latestRoot) {
    const remainingFailed = latest.items.filter(
      (item) =>
        item.baseId === baseId &&
        item.parentId === directoryId &&
        item.status === "failed",
    ).length;
    latestRoot.error =
      remainingFailed > 0 ? `${remainingFailed} 个文件处理失败` : null;
    writeRegistry(latest);
  }
  const result = {
    total: targets.length,
    succeeded,
    failed: errors.length,
    errors,
  };
  console.info("[knowledge-base][failed-items:reindexed]", {
    traceId,
    baseId,
    directoryId,
    browsePath: currentPath,
    total: result.total,
    succeeded: result.succeeded,
    failed: result.failed,
  });
  return result;
};

export const updateKnowledgeBase = (
  baseId: string,
  patch: Partial<
    Pick<
      KnowledgeBaseRecord,
      | "name"
      | "chunkSize"
      | "chunkOverlap"
      | "chunkStrategy"
      | "chunkSeparator"
      | "threshold"
      | "documentCount"
      | "embeddingModelId"
      | "rerankModelId"
      | "fileProcessorId"
    >
  >,
): KnowledgeBaseRecord => {
  const registry = readRegistry();
  const base = registry.bases.find((entry) => entry.id === baseId);
  if (!base) throw new Error("知识库不存在");
  Object.assign(base, patch, { updatedAt: new Date().toISOString() });
  writeRegistry(registry);
  return base;
};

export const deleteKnowledgeItems = async (
  baseId: string,
  itemIds: string[],
): Promise<void> => {
  const registry = readRegistry();
  const base = registry.bases.find((entry) => entry.id === baseId);
  if (!base) throw new Error("知识库不存在");
  const descendantIds = new Set(itemIds);
  for (const item of registry.items)
    if (item.parentId && descendantIds.has(item.parentId))
      descendantIds.add(item.id);
  for (const itemId of itemIds) {
    activeDirectoryJobs.delete(itemId);
    stopKnowledgeDirectoryWatcher(itemId);
  }
  const store = createKnowledgeIndexStoreAtPath(indexPath(baseId), { baseId });
  try {
    await store.deleteMaterials([...descendantIds]);
  } finally {
    store.close();
  }
  for (const item of registry.items.filter(
    (entry) => descendantIds.has(entry.id) && entry.relativePath,
  ))
    rmSync(path.join(baseDir(baseId), "raw", item.relativePath), {
      recursive: true,
      force: true,
    });
  registry.items = registry.items.filter(
    (entry) => !descendantIds.has(entry.id),
  );
  base.itemCount = registry.items.filter(
    (entry) => entry.baseId === baseId && !entry.parentId,
  ).length;
  base.updatedAt = new Date().toISOString();
  writeRegistry(registry);
};

const collectDirectoryFiles = (directoryPath: string): string[] =>
  readdirSync(directoryPath, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".") || entry.name === "node_modules") return [];
    const entryPath = path.join(directoryPath, entry.name);
    return entry.isDirectory() ? collectDirectoryFiles(entryPath) : [entryPath];
  });

const KNOWLEDGE_FILE_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".markdown",
  ".mdx",
  ".csv",
  ".json",
  ".html",
  ".htm",
  ".pdf",
  ".docx",
  ".xml",
  ".yaml",
  ".yml",
]);
const UUID_PREFIX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i;

const cleanupOrphanedKnowledgeMaterials = async (
  baseId: string,
  traceId: string,
): Promise<void> => {
  const registry = readRegistry();
  if (
    registry.items.some(
      (item) =>
        item.baseId === baseId &&
        item.status === "processing" &&
        activeDirectoryJobs.has(item.id),
    )
  )
    return;
  const rawDir = path.join(baseDir(baseId), "raw");
  if (!existsSync(rawDir)) return;
  const knownPaths = new Set(
    registry.items
      .filter((item) => item.baseId === baseId)
      .map((item) => item.relativePath)
      .filter(Boolean),
  );
  const orphanPaths = readdirSync(rawDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && !knownPaths.has(entry.name))
    .map((entry) => entry.name);
  const orphanIds = orphanPaths
    .map((relativePath) => relativePath.match(UUID_PREFIX)?.[0])
    .filter((id): id is string => Boolean(id));
  if (orphanIds.length === 0) return;
  const store = createKnowledgeIndexStoreAtPath(indexPath(baseId), { baseId });
  try {
    await store.deleteMaterials(orphanIds);
  } finally {
    store.close();
  }
  for (const relativePath of orphanPaths)
    rmSync(path.join(rawDir, relativePath), { force: true });
  console.info("[knowledge-base][orphans:cleaned]", {
    traceId,
    baseId,
    materialCount: orphanIds.length,
  });
};

export const addKnowledgeFiles = async (
  baseId: string,
  filePaths: string[],
  traceId = "untracked",
  parentId: string | null = null,
): Promise<KnowledgeItemRecord[]> => {
  console.info("[knowledge-base][files:start]", {
    traceId,
    baseId,
    fileCount: filePaths.length,
    extensions: [
      ...new Set(
        filePaths.map((filePath) => path.extname(filePath).toLowerCase()),
      ),
    ],
  });
  const registry = readRegistry();
  const base = registry.bases.find((entry) => entry.id === baseId);
  if (!base) throw new Error("知识库不存在");
  const rawDir = path.join(baseDir(baseId), "raw");
  mkdirSync(rawDir, { recursive: true });
  const store = createKnowledgeIndexStoreAtPath(indexPath(baseId), { baseId });
  const added: KnowledgeItemRecord[] = [];
  try {
    for (const sourcePath of filePaths) {
      if (parentId && !activeDirectoryJobs.has(parentId)) break;
      if (!existsSync(sourcePath)) continue;
      const id = randomUUID();
      const name = path.basename(sourcePath);
      const relativePath = `${id}-${name}`;
      console.info("[knowledge-base][file:read]", {
        traceId,
        itemId: id,
        name,
        extension: path.extname(name).toLowerCase(),
      });
      let item: KnowledgeItemRecord;
      try {
        const sourceHash = hashKnowledgeSource(sourcePath);
        copyFileSync(sourcePath, path.join(rawDir, relativePath));
        const documents = await loadKnowledgeFile(sourcePath);
        const chunked = chunkKnowledgeDocuments(base, documents);
        console.info("[knowledge-base][file:chunked]", {
          traceId,
          itemId: id,
          documentCount: documents.length,
          chunkCount: chunked.chunks.length,
          textLength: chunked.contentText.length,
        });
        const vectors = base.embeddingModelId
          ? await embedWithConfiguredKnowledgeModel(
              base.embeddingModelId,
              chunked.chunks.map((chunk) => chunk.text),
              undefined,
              traceId,
            )
          : [];
        store.rebuildMaterial(id, {
          material: { relativePath },
          content: { text: chunked.contentText },
          usesEmbeddings: Boolean(base.embeddingModelId),
          embeddings: chunked.chunks
            .map((chunk, index) => ({
              embeddingTextHash: hashEmbeddingText(chunk.text),
              vector: vectors[index],
            }))
            .filter(() => Boolean(base.embeddingModelId)),
          units: chunked.chunks.map((chunk) => ({
            unitType: "chunk",
            unitIndex: chunk.unitIndex,
            charStart: chunk.charStart,
            charEnd: chunk.charEnd,
          })),
        });
        item = {
          id,
          baseId,
          name,
          sourcePath,
          type: "file",
          relativePath,
          status: "completed",
          error: null,
          createdAt: new Date().toISOString(),
          parentId,
          sourceHash,
          lastSyncedAt: new Date().toISOString(),
        };
        console.info("[knowledge-base][file:indexed]", {
          traceId,
          itemId: id,
          name,
          vectorCount: vectors.length,
        });
      } catch (reason) {
        const message =
          reason instanceof Error ? reason.message : String(reason);
        item = {
          id,
          baseId,
          name,
          sourcePath,
          type: "file",
          relativePath,
          status: "failed",
          error: message,
          createdAt: new Date().toISOString(),
          parentId,
        };
        console.error("[knowledge-base][file:failed]", {
          traceId,
          itemId: id,
          name,
          error: message,
        });
      }
      // 长任务逐项提交，避免结束时用旧快照覆盖期间发生的其他写入。
      const latest = readRegistry();
      const latestBase = latest.bases.find((entry) => entry.id === baseId);
      if (!latestBase) break;
      latest.items.push(item);
      latestBase.itemCount = latest.items.filter(
        (entry) => entry.baseId === baseId && !entry.parentId,
      ).length;
      latestBase.updatedAt = new Date().toISOString();
      writeRegistry(latest);
      added.push(item);
    }
  } finally {
    store.close();
  }
  console.info("[knowledge-base][files:complete]", {
    traceId,
    baseId,
    addedCount: added.length,
  });
  return added;
};

const startKnowledgeDirectoryIndexing = (
  baseId: string,
  directoryItem: KnowledgeItemRecord,
  files: string[],
  traceId: string,
): void => {
  activeDirectoryJobs.add(directoryItem.id);
  console.info("[knowledge-base][directory:queued]", {
    traceId,
    baseId,
    itemId: directoryItem.id,
    fileCount: files.length,
  });
  void addKnowledgeFiles(baseId, files, traceId, directoryItem.id)
    .then((children) => {
      const latest = readRegistry();
      const current = latest.items.find((entry) => entry.id === directoryItem.id);
      if (!current) {
        activeDirectoryJobs.delete(directoryItem.id);
        return;
      }
      const failedCount = children.filter(
        (entry) => entry.status === "failed",
      ).length;
      current.status =
        children.length > 0 && failedCount === children.length
          ? "failed"
          : "completed";
      current.error = failedCount > 0 ? `${failedCount} 个文件处理失败` : null;
      const latestBase = latest.bases.find((entry) => entry.id === baseId);
      if (latestBase) latestBase.updatedAt = new Date().toISOString();
      writeRegistry(latest);
      activeDirectoryJobs.delete(directoryItem.id);
      console.info("[knowledge-base][directory:complete]", {
        traceId,
        baseId,
        itemId: directoryItem.id,
        fileCount: children.length,
        failedCount,
      });
    })
    .catch((reason) => {
      const latest = readRegistry();
      const current = latest.items.find((entry) => entry.id === directoryItem.id);
      if (current) {
        current.status = "failed";
        current.error = reason instanceof Error ? reason.message : String(reason);
        writeRegistry(latest);
      }
      activeDirectoryJobs.delete(directoryItem.id);
    });
};

export const addKnowledgeDirectory = async (
  baseId: string,
  directoryPath: string,
  traceId = "untracked",
): Promise<KnowledgeItemRecord[]> => {
  console.info("[knowledge-base][directory:scan]", {
    traceId,
    baseId,
    directoryName: path.basename(directoryPath),
  });
  if (!statSync(directoryPath).isDirectory())
    throw new Error("所选路径不是目录");
  await cleanupOrphanedKnowledgeMaterials(baseId, traceId);
  const discovered = collectDirectoryFiles(directoryPath);
  const files = discovered.filter((filePath) =>
    KNOWLEDGE_FILE_EXTENSIONS.has(path.extname(filePath).toLowerCase()),
  );
  console.info("[knowledge-base][directory:filtered]", {
    traceId,
    discoveredCount: discovered.length,
    supportedCount: files.length,
    ignoredCount: discovered.length - files.length,
  });
  if (files.length === 0) throw new Error("所选目录中没有支持的知识文件");
  const registry = readRegistry();
  const base = registry.bases.find((entry) => entry.id === baseId);
  if (!base) throw new Error("知识库不存在");
  const directoryItem: KnowledgeItemRecord = {
    id: randomUUID(),
    baseId,
    name: path.basename(directoryPath),
    sourcePath: directoryPath,
    type: "directory",
    relativePath: "",
    status: "processing",
    error: null,
    createdAt: new Date().toISOString(),
    parentId: null,
  };
  registry.items.push(directoryItem);
  base.itemCount = registry.items.filter(
    (entry) => entry.baseId === baseId && !entry.parentId,
  ).length;
  base.updatedAt = new Date().toISOString();
  writeRegistry(registry);
  startKnowledgeDirectoryIndexing(baseId, directoryItem, files, traceId);
  startKnowledgeDirectoryWatcher(directoryItem);
  return [directoryItem];
};

/**
 * 上游来源：src/main/features/knowledge/tasks/reindexSubtreeJobHandler.ts。
 * 目录重建以保存的源路径重新扫描，删除旧快照和索引材料后异步导入当前文件集。
 */
export const reindexKnowledgeDirectory = async (
  baseId: string,
  directoryId: string,
  traceId = "reindex-directory",
): Promise<KnowledgeItemRecord> => {
  const registry = readRegistry();
  const base = registry.bases.find((entry) => entry.id === baseId);
  const directory = registry.items.find(
    (entry) =>
      entry.id === directoryId &&
      entry.baseId === baseId &&
      entry.type === "directory" &&
      !entry.parentId,
  );
  if (!base || !directory?.sourcePath) throw new Error("知识目录不存在");
  if (activeDirectoryJobs.has(directory.id)) throw new Error("目录正在处理中");
  if (
    !existsSync(directory.sourcePath) ||
    !statSync(directory.sourcePath).isDirectory()
  )
    throw new Error("原始目录不可用");

  const files = collectDirectoryFiles(directory.sourcePath).filter((filePath) =>
    KNOWLEDGE_FILE_EXTENSIONS.has(path.extname(filePath).toLowerCase()),
  );
  const childItems = registry.items.filter(
    (item) => item.baseId === baseId && item.parentId === directory.id,
  );
  const store = createKnowledgeIndexStoreAtPath(indexPath(baseId), { baseId });
  try {
    await store.deleteMaterials(childItems.map((item) => item.id));
  } finally {
    store.close();
  }
  for (const child of childItems)
    if (child.relativePath)
      rmSync(path.join(baseDir(baseId), "raw", child.relativePath), {
        force: true,
      });
  registry.items = registry.items.filter((item) => item.parentId !== directory.id);
  directory.status = "processing";
  directory.error = null;
  base.updatedAt = new Date().toISOString();
  writeRegistry(registry);
  startKnowledgeDirectoryIndexing(baseId, directory, files, traceId);
  return directory;
};

const stopKnowledgeDirectoryWatcher = (directoryId: string): void => {
  const timer = directorySyncTimers.get(directoryId);
  if (timer) clearTimeout(timer);
  directorySyncTimers.delete(directoryId);
  pendingDirectoryChanges.delete(directoryId);
  const watcher = directoryWatchers.get(directoryId);
  if (watcher) void watcher.close();
  directoryWatchers.delete(directoryId);
};

const scheduleKnowledgeDirectorySync = (directoryId: string, filePath: string): void => {
  const changes = pendingDirectoryChanges.get(directoryId) ?? new Set<string>();
  changes.add(filePath);
  pendingDirectoryChanges.set(directoryId, changes);
  const existingTimer = directorySyncTimers.get(directoryId);
  if (existingTimer) clearTimeout(existingTimer);
  directorySyncTimers.set(
    directoryId,
    setTimeout(() => {
      directorySyncTimers.delete(directoryId);
      void syncKnowledgeDirectoryChanges(directoryId);
    }, DIRECTORY_SYNC_DEBOUNCE_MS),
  );
};

const syncKnowledgeDirectoryChanges = async (directoryId: string): Promise<void> => {
  const changes = pendingDirectoryChanges.get(directoryId);
  pendingDirectoryChanges.delete(directoryId);
  if (!changes?.size) return;
  if (activeDirectoryJobs.has(directoryId)) {
    for (const filePath of changes) scheduleKnowledgeDirectorySync(directoryId, filePath);
    return;
  }
  const registry = readRegistry();
  const directory = registry.items.find(
    (item) => item.id === directoryId && item.type === "directory" && !item.parentId,
  );
  if (!directory?.sourcePath || !existsSync(directory.sourcePath)) return;
  activeDirectoryJobs.add(directoryId);
  const syncingRegistry = readRegistry();
  const syncingDirectory = syncingRegistry.items.find((item) => item.id === directoryId);
  if (syncingDirectory) {
    syncingDirectory.status = "processing";
    syncingDirectory.error = null;
    writeRegistry(syncingRegistry);
  }
  try {
    for (const sourcePath of changes) {
      if (!isSupportedKnowledgeFile(sourcePath)) continue;
      const latest = readRegistry();
      const currentDirectory = latest.items.find((item) => item.id === directoryId);
      if (!currentDirectory) return;
      const child = latest.items.find(
        (item) =>
          item.parentId === directoryId &&
          item.sourcePath &&
          path.resolve(item.sourcePath).toLowerCase() === path.resolve(sourcePath).toLowerCase(),
      );
      if (!existsSync(sourcePath)) {
        if (child) await deleteKnowledgeItems(child.baseId, [child.id]);
        continue;
      }
      if (child) {
        await reindexKnowledgeItem(
          child.baseId,
          child.id,
          `watch:${directoryId}`,
        );
      } else {
        await addKnowledgeFiles(
          currentDirectory.baseId,
          [sourcePath],
          `watch:${directoryId}`,
          directoryId,
        );
      }
    }
    const latest = readRegistry();
    const currentDirectory = latest.items.find((item) => item.id === directoryId);
    if (currentDirectory) {
      currentDirectory.status = "completed";
      currentDirectory.error = null;
      currentDirectory.lastSyncedAt = new Date().toISOString();
      writeRegistry(latest);
    }
  } catch (reason) {
    const latest = readRegistry();
    const currentDirectory = latest.items.find((item) => item.id === directoryId);
    if (currentDirectory) {
      currentDirectory.status = "failed";
      currentDirectory.error =
        reason instanceof Error ? reason.message : String(reason);
      writeRegistry(latest);
    }
    console.error("[knowledge-base][directory:watch-sync-failed]", {
      directoryId,
      error: reason instanceof Error ? reason.message : String(reason),
    });
  } finally {
    activeDirectoryJobs.delete(directoryId);
  }
};

const startKnowledgeDirectoryWatcher = (directory: KnowledgeItemRecord): void => {
  if (!directory.sourcePath || directoryWatchers.has(directory.id)) return;
  if (!existsSync(directory.sourcePath) || !statSync(directory.sourcePath).isDirectory())
    return;
  const watcher = chokidar.watch(directory.sourcePath, {
    ignoreInitial: true,
    ignored: /(^|[\\/])(?:\.|node_modules)([\\/]|$)/,
    awaitWriteFinish: { stabilityThreshold: DIRECTORY_SYNC_DEBOUNCE_MS, pollInterval: 100 },
  });
  const enqueue = (filePath: string) => scheduleKnowledgeDirectorySync(directory.id, filePath);
  watcher.on("add", enqueue).on("change", enqueue).on("unlink", enqueue);
  watcher.on("error", (reason) => {
    console.error("[knowledge-base][directory:watch-failed]", {
      directoryId: directory.id,
      error: reason instanceof Error ? reason.message : String(reason),
    });
  });
  directoryWatchers.set(directory.id, watcher);
};

export const startKnowledgeDirectoryWatchers = (): void => {
  for (const directory of readRegistry().items)
    if (directory.type === "directory" && !directory.parentId)
      startKnowledgeDirectoryWatcher(directory);
};

export const stopKnowledgeDirectoryWatchers = (): void => {
  for (const timer of directorySyncTimers.values()) clearTimeout(timer);
  for (const directoryId of directoryWatchers.keys())
    stopKnowledgeDirectoryWatcher(directoryId);
};

const indexTextItem = async (
  baseId: string,
  type: "url" | "note",
  name: string,
  text: string,
  source: string,
): Promise<KnowledgeItemRecord> => {
  const registry = readRegistry();
  const base = registry.bases.find((entry) => entry.id === baseId);
  if (!base) throw new Error("知识库不存在");
  const id = randomUUID();
  const extension = type === "url" ? ".url.md" : ".note.md";
  const relativePath = `${id}-${name}${extension}`;
  const rawDir = path.join(baseDir(baseId), "raw");
  mkdirSync(rawDir, { recursive: true });
  writeFileSync(path.join(rawDir, relativePath), text, "utf8");
  const store = createKnowledgeIndexStoreAtPath(indexPath(baseId), { baseId });
  try {
    const chunks = chunkKnowledgeDocuments(base, [{ text } as never]);
    const vectors = base.embeddingModelId
      ? await embedWithConfiguredKnowledgeModel(
          base.embeddingModelId,
          chunks.chunks.map((chunk) => chunk.text),
        )
      : [];
    store.rebuildMaterial(id, {
      material: { relativePath },
      content: { text: chunks.contentText },
      usesEmbeddings: Boolean(base.embeddingModelId),
      embeddings: chunks.chunks
        .map((chunk, index) => ({
          embeddingTextHash: hashEmbeddingText(chunk.text),
          vector: vectors[index],
        }))
        .filter(() => Boolean(base.embeddingModelId)),
      units: chunks.chunks.map((chunk) => ({
        unitType: "chunk",
        unitIndex: chunk.unitIndex,
        charStart: chunk.charStart,
        charEnd: chunk.charEnd,
      })),
    });
  } finally {
    store.close();
  }
  const item: KnowledgeItemRecord = {
    id,
    baseId,
    name,
    sourcePath: source,
    type,
    relativePath,
    status: "completed",
    error: null,
    createdAt: new Date().toISOString(),
  };
  registry.items.push(item);
  base.itemCount = registry.items.filter(
    (entry) => entry.baseId === baseId && !entry.parentId,
  ).length;
  base.updatedAt = new Date().toISOString();
  writeRegistry(registry);
  return item;
};

export const addKnowledgeNote = (
  baseId: string,
  title: string,
  content: string,
): Promise<KnowledgeItemRecord> =>
  indexTextItem(baseId, "note", title.trim() || "未命名笔记", content, "note");

export const addKnowledgeUrl = async (
  baseId: string,
  url: string,
): Promise<KnowledgeItemRecord> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`URL 获取失败：HTTP ${response.status}`);
  const body = await response.text();
  const title = new URL(url).hostname;
  return indexTextItem(
    baseId,
    "url",
    title,
    body
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " "),
    url,
  );
};

export const searchKnowledge = async (
  baseIds: string[],
  query: string,
  topK = 6,
) => {
  const registry = readRegistry();
  const output: Array<{
    baseId: string;
    itemId: string;
    name: string;
    text: string;
    score: number;
  }> = [];
  for (const baseId of baseIds) {
    const base = registry.bases.find((entry) => entry.id === baseId);
    if (!base) continue;
    await cleanupOrphanedKnowledgeMaterials(baseId, "search");
    const store = createKnowledgeIndexStoreAtPath(indexPath(baseId), {
      baseId,
    });
    try {
      const queryEmbedding = base.embeddingModelId
        ? (
            await embedWithConfiguredKnowledgeModel(base.embeddingModelId, [
              query,
            ])
          )[0]
        : undefined;
      for (const match of store.search({
        queryText: query,
        mode: queryEmbedding ? "hybrid" : "bm25",
        queryEmbedding,
        topK,
      })) {
        // 只接受属于当前 base 的 material：索引库可能混入跨库残留 id，
        // 若不校验 baseId，引用 token 的 baseId/itemId 会错配导致详情页无法打开。
        const item = registry.items.find(
          (entry) => entry.baseId === baseId && entry.id === match.materialId,
        );
        if (item)
          output.push({
            baseId,
            itemId: item.id,
            name: item.name,
            text: match.text,
            score: match.score,
          });
      }
    } finally {
      store.close();
    }
  }
  return output.sort((a, b) => b.score - a.score).slice(0, topK);
};
