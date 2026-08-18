import { app } from "electron";

const [userDataDir, baseId, itemId] = process.argv.slice(2);
if (!userDataDir || !baseId || !itemId) {
  throw new Error("用法：electron knowledge-reindex-item-smoke.mjs <userDataDir> <baseId> <itemId>");
}

app.setPath("userData", userDataDir);

app
  .whenReady()
  .then(async () => {
    try {
      const service =
        await import("../../dist-electron/electron/libs/knowledge-base/service.js");
      const item = await service.reindexKnowledgeItem(
        baseId,
        itemId,
        "knowledge-reindex-item-smoke",
      );
      if (item.status !== "completed" || item.error) {
        throw new Error(`重新索引后的状态不正确：${item.status}`);
      }
      const chunks = service.listKnowledgeItemChunks(baseId, itemId);
      if (chunks.length === 0) throw new Error("重新索引后没有生成 Chunks");
      console.log(
        `KNOWLEDGE_REINDEX_ITEM_SMOKE_OK item=${item.name} chunks=${chunks.length}`,
      );
      app.quit();
    } catch (error) {
      console.error("KNOWLEDGE_REINDEX_ITEM_SMOKE_FAILED", error);
      app.exit(1);
    }
  });
