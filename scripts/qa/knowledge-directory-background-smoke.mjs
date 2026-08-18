import { app } from "electron";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const testRoot = mkdtempSync(join(tmpdir(), "tech-kb-background-smoke-"));
const userDataDir = join(testRoot, "user-data");
const sourceDir = join(testRoot, "source");
app.setPath("userData", userDataDir);

const waitFor = async (predicate, timeoutMs = 10_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = predicate();
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`等待后台目录导入超时（${timeoutMs}ms）`);
};

app
  .whenReady()
  .then(async () => {
    const service =
      await import("../../dist-electron/electron/libs/knowledge-base/service.js");
    const { createKnowledgeIndexStoreAtPath } =
      await import("../../dist-electron/electron/libs/knowledge-base/pipeline/vectorstore/indexStore/createIndexStore.js");
    let base;
    try {
      mkdirSync(join(sourceDir, ".obsidian"), { recursive: true });
      mkdirSync(join(sourceDir, "产品资料", "版本一"), { recursive: true });
      writeFileSync(
        join(sourceDir, "knowledge.md"),
        "# 后台目录导入\n\nbackground-directory-smoke-marker",
        "utf8",
      );
      writeFileSync(
        join(sourceDir, "产品资料", "overview.md"),
        "# 产品资料\n\ndirectory-level-one-marker",
        "utf8",
      );
      writeFileSync(
        join(sourceDir, "产品资料", "版本一", "release.md"),
        "# 版本一\n\ndirectory-level-two-marker",
        "utf8",
      );
      writeFileSync(
        join(sourceDir, ".obsidian", "workspace.json"),
        '{"hidden-marker":true}',
        "utf8",
      );
      base = await service.createKnowledgeBase({
        name: "directory-background-smoke",
        embeddingModelId: null,
      });
      const orphanId = randomUUID();
      const orphanRelativePath = `${orphanId}-interrupted.md`;
      const orphanRawPath = join(
        userDataDir,
        "knowledge-bases",
        base.id,
        "raw",
        orphanRelativePath,
      );
      mkdirSync(join(userDataDir, "knowledge-bases", base.id, "raw"), {
        recursive: true,
      });
      writeFileSync(orphanRawPath, "interrupted-orphan-marker", "utf8");
      const orphanStore = createKnowledgeIndexStoreAtPath(
        join(userDataDir, "knowledge-bases", base.id, ".tech", "index.sqlite"),
        { baseId: base.id },
      );
      orphanStore.rebuildMaterial(orphanId, {
        material: { relativePath: orphanRelativePath },
        content: { text: "interrupted-orphan-marker" },
        usesEmbeddings: false,
        embeddings: [],
        units: [{ unitType: "chunk", unitIndex: 0, charStart: 0, charEnd: 25 }],
      });
      orphanStore.close();

      const startedAt = Date.now();
      const queued = await service.addKnowledgeDirectory(
        base.id,
        sourceDir,
        "directory-background-smoke",
      );
      const queueLatency = Date.now() - startedAt;
      if (queued.length !== 1 || queued[0].type !== "directory")
        throw new Error("目录没有作为单条数据源立即返回");
      if (queueLatency > 1_000)
        throw new Error(`目录入队耗时过长：${queueLatency}ms`);
      if (existsSync(orphanRawPath))
        throw new Error("上次中断留下的孤儿原文件未清理");

      const completed = await waitFor(() =>
        service
          .listKnowledgeItems(base.id)
          .find(
            (item) => item.id === queued[0].id && item.status === "completed",
          ),
      );
      if (!completed) throw new Error("后台目录导入没有完成");
      const visibleItems = service.listKnowledgeItems(base.id);
      if (visibleItems.length !== 1)
        throw new Error(`目录子文件泄漏到数据源列表：${visibleItems.length}`);
      const rootEntries = service.listKnowledgeDirectoryEntries(
        base.id,
        queued[0].id,
      );
      const projectedFolder = rootEntries.find(
        (item) => item.type === "directory" && item.name === "产品资料",
      );
      if (
        !projectedFolder?.virtual ||
        projectedFolder.browsePath !== "产品资料"
      )
        throw new Error("根目录没有投影直属文件夹");
      if (
        !rootEntries.some(
          (item) => item.type === "file" && item.name === "knowledge.md",
        )
      )
        throw new Error("根目录没有返回直属文件");
      const levelOneEntries = service.listKnowledgeDirectoryEntries(
        base.id,
        queued[0].id,
        projectedFolder.browsePath,
      );
      const nestedFolder = levelOneEntries.find(
        (item) => item.type === "directory" && item.name === "版本一",
      );
      if (
        !nestedFolder ||
        !levelOneEntries.some((item) => item.name === "overview.md")
      )
        throw new Error("一级目录无法下钻");
      const levelTwoEntries = service.listKnowledgeDirectoryEntries(
        base.id,
        queued[0].id,
        nestedFolder.browsePath,
      );
      const releaseFile = levelTwoEntries.find(
        (item) => item.name === "release.md",
      );
      if (!releaseFile) throw new Error("二级目录无法下钻");
      const registryPath = join(
        userDataDir,
        "knowledge-bases",
        "registry.json",
      );
      const registry = JSON.parse(readFileSync(registryPath, "utf8"));
      const failedRelease = registry.items.find(
        (item) => item.id === releaseFile.id,
      );
      failedRelease.status = "failed";
      failedRelease.error = "批量失败重试 smoke";
      writeFileSync(registryPath, JSON.stringify(registry, null, 2), "utf8");
      const failedRetry = await service.reindexFailedKnowledgeItems(
        base.id,
        queued[0].id,
        "产品资料",
        "directory-failed-retry-smoke",
      );
      if (
        failedRetry.total !== 1 ||
        failedRetry.succeeded !== 1 ||
        failedRetry.failed !== 0
      )
        throw new Error(
          `目录失败文件批量重试结果不正确：${JSON.stringify(failedRetry)}`,
        );
      const preview = await service.getKnowledgeItemPreview(
        base.id,
        releaseFile.id,
      );
      if (
        preview.language !== "markdown" ||
        !preview.content.includes("directory-level-two-marker")
      )
        throw new Error("目录文件无法预览原始内容");
      const chunks = service.listKnowledgeItemChunks(base.id, releaseFile.id);
      if (
        chunks.length === 0 ||
        !chunks.some((chunk) =>
          chunk.content.includes("directory-level-two-marker"),
        )
      )
        throw new Error("目录文件无法查看索引 Chunks");
      const reindexed = await service.reindexKnowledgeItem(
        base.id,
        releaseFile.id,
        "directory-reindex-smoke",
      );
      if (reindexed.status !== "completed")
        throw new Error("目录文件重新索引没有完成");
      const hits = await service.searchKnowledge(
        [base.id],
        "background-directory-smoke-marker",
        3,
      );
      if (!hits.some((hit) => hit.name === "knowledge.md"))
        throw new Error("后台索引完成后无法召回目录文档");

      await service.deleteKnowledgeItems(base.id, [queued[0].id]);
      if (service.listKnowledgeItems(base.id).length !== 0)
        throw new Error("删除目录后仍残留可见数据源");
      const hitsAfterDelete = await service.searchKnowledge(
        [base.id],
        "background-directory-smoke-marker",
        3,
      );
      if (hitsAfterDelete.length !== 0) throw new Error("删除目录后仍残留索引");
      console.log(
        `KNOWLEDGE_DIRECTORY_BACKGROUND_SMOKE_OK queueLatency=${queueLatency}ms recallHits=${hits.length}`,
      );
    } finally {
      if (base) service.deleteKnowledgeBase(base.id);
      rmSync(testRoot, { recursive: true, force: true });
      app.quit();
    }
  })
  .catch((error) => {
    console.error("KNOWLEDGE_DIRECTORY_BACKGROUND_SMOKE_FAILED", error);
    rmSync(testRoot, { recursive: true, force: true });
    app.exit(1);
  });
