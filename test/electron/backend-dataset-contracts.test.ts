import assert from "node:assert/strict";
import test from "node:test";

import {
  BACKEND_DATASET_UI_KIND,
  backendDatasetSchema,
  parseDatasetConfigLaunch,
} from "../../src/shared/backend-config.js";

test("dataset launch parser accepts the Woo tool payload without exposing extra fields", () => {
  const launch = parseDatasetConfigLaunch(JSON.stringify({
    action: "woo_configure_dataset",
    success: true,
    ui: BACKEND_DATASET_UI_KIND,
    requestId: "request-1",
    projectId: "project-1",
    title: "数据集配置",
    instruction: "wait",
  }));
  assert.deepEqual(launch, {
    ui: BACKEND_DATASET_UI_KIND,
    requestId: "request-1",
    projectId: "project-1",
    title: "数据集配置",
  });
});

test("dataset launch parser ignores unrelated or malformed tool results", () => {
  assert.equal(parseDatasetConfigLaunch("not json"), null);
  assert.equal(parseDatasetConfigLaunch({ ui: "other", requestId: "request-1" }), null);
  assert.equal(parseDatasetConfigLaunch({ ui: BACKEND_DATASET_UI_KIND, requestId: "../escape" }), null);
});

test("dataset contract keeps multiple sources and optional relations without an address", () => {
  const dataset = backendDatasetSchema.parse({
    schemaVersion: 2,
    id: "dataset-1",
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
      fields: [{
        key: "id",
        label: "主键",
        dataType: "bigint",
        visible: true,
        filterable: true,
        sortable: true,
        required: true,
      }],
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
      fields: [{
        key: "activity_id",
        label: "活动 ID",
        dataType: "bigint",
        visible: true,
        filterable: true,
        sortable: true,
        required: true,
      }],
    }],
    relations: [{
      id: "relation-1",
      fromSourceId: "source-1",
      fromField: "id",
      toSourceId: "source-2",
      toField: "activity_id",
      joinType: "left",
    }],
    updatedAt: "2026-07-22T10:00:00.000Z",
  });
  assert.equal(dataset.sources.length, 2);
  assert.equal(dataset.sources[0]?.fields[0]?.required, true);
  assert.equal(dataset.relations[0]?.joinType, "left");
  assert.equal("testBaseUrl" in dataset, false);
});

test("legacy single-table datasets migrate to one primary source and drop the address", () => {
  const dataset = backendDatasetSchema.parse({
    schemaVersion: 1,
    id: "dataset-legacy",
    name: "活动配置",
    projectId: "project-1",
    projectName: "Ligu",
    testBaseUrl: "https://test.example.com/",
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
  });

  assert.equal(dataset.schemaVersion, 2);
  assert.equal(dataset.primarySourceId, "source-1");
  assert.equal(dataset.sources[0]?.entityName, "activity_info");
  assert.equal("testBaseUrl" in dataset, false);
});
