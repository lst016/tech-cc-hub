import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

import {
  BackendDatasetService,
  DEFAULT_BACKEND_DATASET_PROJECTS,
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
    filterable: false,
    sortable: true,
    required: true,
    search: { match: "exact", control: "input" },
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

test("dataset configurator lists the bundled Ligu and BossDomino Woo projects", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-dataset-projects-"));
  try {
    const service = new BackendDatasetService({ userDataPath: directory });
    assert.deepEqual(
      (await service.overview()).projects.map(({ id, name }) => ({ id, name })),
      DEFAULT_BACKEND_DATASET_PROJECTS,
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service uses the selected Woo project and saves a multi-table dataset without an address", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-dataset-service-"));
  const requestedProjects: string[] = [];
  try {
    const service = new BackendDatasetService({
      userDataPath: directory,
      createWooClient: (projectId) => {
        requestedProjects.push(projectId);
        return clientStub();
      },
    });
    await service.listRepositories("project-1");
    assert.deepEqual(requestedProjects, ["project-1"]);

    const dataset = await service.saveDataset({
      name: "活动配置等 2 张表",
      projectId: "project-1",
      projectName: "Ligu",
      primarySourceId: "source-1",
      sources: [{
        id: "source-1",
        alias: "activity_info",
        repositoryId: "1",
        repositoryKey: "ligu",
        folderId: "2",
        folderKey: "gcuser",
        entityId: "3",
        entityName: "activity_info",
        entityKind: "table",
        fields: [{ key: "id", label: "主键", dataType: "bigint", visible: true, filterable: true, sortable: true, required: true }],
      }, {
        id: "source-2",
        alias: "activity_reward",
        repositoryId: "1",
        repositoryKey: "ligu",
        folderId: "2",
        folderKey: "gcuser",
        entityId: "4",
        entityName: "activity_reward",
        entityKind: "table",
        fields: [{ key: "activity_id", label: "活动 ID", dataType: "bigint", visible: true, filterable: true, sortable: true, required: true }],
      }],
      relations: [{
        id: "relation-1",
        fromSourceId: "source-1",
        fromField: "id",
        toSourceId: "source-2",
        toField: "activity_id",
        joinType: "left",
      }],
    });
    assert.equal(dataset.sources.length, 2);
    assert.equal(dataset.relations.length, 1);
    assert.equal("testBaseUrl" in dataset, false);
    assert.equal((await service.overview()).datasets.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service validates that relations reference fields in the selected tables", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-dataset-invalid-relation-"));
  try {
    const service = new BackendDatasetService({ userDataPath: directory, createWooClient: () => clientStub() });
    await assert.rejects(() => service.saveDataset({
      name: "活动配置",
      projectId: "project-1",
      projectName: "Ligu",
      primarySourceId: "source-1",
      sources: [{
        id: "source-1",
        alias: "activity_info",
        repositoryId: "1",
        repositoryKey: "ligu",
        folderId: "2",
        folderKey: "gcuser",
        entityId: "3",
        entityName: "activity_info",
        entityKind: "table",
        fields: [{ key: "id" }],
      }, {
        id: "source-2",
        alias: "activity_reward",
        repositoryId: "1",
        repositoryKey: "ligu",
        folderId: "2",
        folderKey: "gcuser",
        entityId: "4",
        entityName: "activity_reward",
        entityKind: "table",
        fields: [{ key: "activity_id" }],
      }],
      relations: [{
        id: "relation-1",
        fromSourceId: "source-1",
        fromField: "missing_field",
        toSourceId: "source-2",
        toField: "activity_id",
        joinType: "left",
      }],
    }), /关联左字段不存在/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
