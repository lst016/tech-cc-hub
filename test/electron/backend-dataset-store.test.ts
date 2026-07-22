import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import { BackendDatasetStore } from "../../src/electron/libs/backend-dataset/backend-dataset-store.js";

test("store keeps exactly one verified test address per Woo project", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-dataset-"));
  const filePath = join(directory, "backend-datasets.json");
  try {
    const store = new BackendDatasetStore(filePath);
    await store.setBinding({
      projectId: "project-1",
      projectName: "Ligu",
      testBaseUrl: "https://old.example.com/",
      verifiedAt: "2026-07-22T10:00:00.000Z",
    });
    await store.setBinding({
      projectId: "project-1",
      projectName: "Ligu",
      testBaseUrl: "https://new.example.com/",
      verifiedAt: "2026-07-22T11:00:00.000Z",
    });
    const overview = await store.overview();
    assert.equal(overview.projects.length, 1);
    assert.equal(overview.projects[0]?.testBaseUrl, "https://new.example.com/");
    const persisted = JSON.parse(await readFile(filePath, "utf8")) as { bindings: unknown[] };
    assert.equal(persisted.bindings.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
