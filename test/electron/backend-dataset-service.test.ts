import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import {
  BackendDatasetService,
  normalizeWooEntityFields,
} from "../../src/electron/libs/backend-dataset/backend-dataset-service.js";
import {
  WooMetadataClient,
  type WooMetadataClientPort,
} from "../../src/electron/libs/mcp-tools/woo/client.js";

function clientStub(): WooMetadataClientPort {
  return {
    async getCurrentUser() { return { universalUserId: "user-1" }; },
    async listRepositories() { return [{ id: "1", repoKey: "ligu", repoType: 1, repoEngine: "mysql", folders: [] }]; },
    async listEntities() { return [{ id: "3", entityName: "activity_info", entityType: 1, entityKind: "table" }]; },
    async getEntityDetail() {
      return {
        id: "3",
        folderId: "2",
        entityName: "activity_info",
        entityType: 1,
        entityKind: "table",
        fields: [
          { fieldName: "id", fieldType: "bigint", displayComment: "主键", ifNullable: false, ifPrimary: true },
          { fieldName: "payload", fieldType: "json", ifNullable: true },
        ],
      };
    },
    async searchMetadata() { return []; },
  };
}

test("Woo entity fields become simple display/filter/sort controls", () => {
  const fields = normalizeWooEntityFields({ fields: [
    { fieldName: "id", fieldType: "bigint", displayComment: "主键", ifNullable: false, ifPrimary: true },
    { fieldName: "payload", fieldType: "json", ifNullable: true },
  ] });
  assert.deepEqual(fields[0], {
    key: "id",
    label: "主键",
    dataType: "bigint",
    visible: true,
    filterable: true,
    sortable: true,
    required: true,
  });
  assert.equal(fields[1]?.filterable, false);
  assert.equal(fields[1]?.sortable, false);
});

test("selected Woo project is forwarded as the metadata project header option", async () => {
  const calls: Array<{ pathname: string; projectId?: string }> = [];
  const client = new WooMetadataClient(() => ({
    async requestAuthenticated(pathname, options) {
      calls.push({ pathname, projectId: options?.projectId });
      return [];
    },
  }), "project-1");
  await client.listRepositories();
  assert.deepEqual(calls, [{
    pathname: "/api/manage/metadata/repository/list",
    projectId: "project-1",
  }]);
});

test("service verifies a test address, uses the selected Woo project, and saves the dataset", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-dataset-service-"));
  const requestedProjects: string[] = [];
  try {
    const service = new BackendDatasetService({
      userDataPath: directory,
      fetchImpl: async () => new Response(JSON.stringify({ schemaVersion: 1, projectId: "project-1", projectName: "Ligu" }), { status: 200 }),
      createWooClient: (projectId) => {
        requestedProjects.push(projectId);
        return clientStub();
      },
    });
    await service.testAndSaveConnection({ projectId: "project-1", testBaseUrl: "https://test.example.com" });
    await service.listRepositories("project-1");
    assert.deepEqual(requestedProjects, ["project-1"]);

    const dataset = await service.saveDataset({
      name: "活动配置",
      projectId: "project-1",
      repositoryId: "1",
      repositoryKey: "ligu",
      folderId: "2",
      folderKey: "gcuser",
      entityId: "3",
      entityName: "activity_info",
      entityKind: "table",
      fields: [{ key: "id", label: "主键", dataType: "bigint", visible: true, filterable: true, sortable: true, required: true }],
    });
    assert.equal(dataset.testBaseUrl, "https://test.example.com/");
    assert.equal((await service.overview()).datasets.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service refuses to save a dataset before the project address is verified", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-dataset-unverified-"));
  try {
    const service = new BackendDatasetService({ userDataPath: directory, createWooClient: () => clientStub() });
    await assert.rejects(() => service.saveDataset({
      name: "活动配置",
      projectId: "project-1",
      repositoryId: "1",
      repositoryKey: "ligu",
      folderId: "2",
      folderKey: "gcuser",
      entityId: "3",
      entityName: "activity_info",
      entityKind: "table",
      fields: [{ key: "id" }],
    }), /测试并保存/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
