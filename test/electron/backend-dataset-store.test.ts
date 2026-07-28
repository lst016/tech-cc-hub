import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { BackendDatasetStore } from "../../src/electron/libs/backend-dataset/backend-dataset-store.js";

test("store migrates legacy single-table data and removes saved addresses", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-dataset-"));
  const filePath = join(directory, "backend-datasets.json");
  try {
    await writeFile(filePath, JSON.stringify({
      schemaVersion: 1,
      bindings: [{
        projectId: "project-1",
        projectName: "Ligu",
        testBaseUrl: "https://old.example.com/",
        verifiedAt: "2026-07-22T10:00:00.000Z",
      }],
      datasets: [{
        schemaVersion: 1,
        id: "dataset-1",
        name: "活动配置",
        projectId: "project-1",
        projectName: "Ligu",
        testBaseUrl: "https://old.example.com/",
        repositoryId: "1",
        repositoryKey: "ligu",
        folderId: "2",
        folderKey: "gcuser",
        entityId: "3",
        entityName: "activity_info",
        entityKind: "table",
        fields: [{
          key: "id",
          label: "主键",
          dataType: "bigint",
          visible: true,
          filterable: true,
          sortable: true,
          required: true,
        }],
        updatedAt: "2026-07-22T10:00:00.000Z",
      }],
    }), "utf8");
    const store = new BackendDatasetStore(filePath);
    const overview = await store.overview();
    assert.equal(overview.projects.length, 0);
    assert.equal(overview.datasets[0]?.schemaVersion, 2);
    assert.equal(overview.datasets[0]?.sources[0]?.entityName, "activity_info");
    assert.equal("testBaseUrl" in (overview.datasets[0] ?? {}), false);

    await store.saveDataset(overview.datasets[0]!);
    const persisted = JSON.parse(await readFile(filePath, "utf8")) as Record<string, unknown>;
    assert.equal(persisted.schemaVersion, 2);
    assert.equal("bindings" in persisted, false);
    assert.equal(JSON.stringify(persisted).includes("testBaseUrl"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
