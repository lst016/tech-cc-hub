import assert from "node:assert/strict";
import test from "node:test";

import {
  assertBackendPageSpecCompatibleWithRuntime,
  assertPreviewQueryResultMatchesQuery,
  backendPageSpecSchema,
  createBackendPageSpecTemplate,
  createProtocolOnlyBackendRuntimeManifest,
  isBackendPageSpecDatasetStale,
  previewQueryResultSchema,
  previewQueryRequestSchema,
  runtimeManifestSchema,
} from "../../src/shared/backend-demo.js";
import { backendDatasetSchema } from "../../src/shared/backend-config.js";

type RelationFixture = {
  id: string;
  fromSourceId: string;
  fromField: string;
  toSourceId: string;
  toField: string;
  joinType: "left" | "inner";
  provenance: "woo" | "user-confirmed" | "suggested";
};

type ComponentFixture = {
  id: string;
  kind: string;
  queryId?: string;
  sourceId?: string;
  fieldKeys?: string[];
  fieldConfigs?: Array<{
    sourceId: string;
    fieldKey: string;
    label: string;
    filter?: {
      control: "text" | "number" | "datetime" | "date-range" | "number-range" | "select";
      placeholder?: string;
      options: Array<{ label: string; value: string | number | boolean }>;
    };
    form?: {
      control: "text" | "textarea" | "number" | "datetime" | "select";
      required: boolean;
      options: Array<{ label: string; value: string | number | boolean }>;
      validation: {
        minLength: number | null;
        maxLength: number | null;
        min: number | null;
        max: number | null;
        message: string;
      };
    };
  }>;
  childComponentIds?: string[];
  props?: Record<string, string | number | boolean | null | Array<string | number | boolean | null>>;
  slots?: Array<{ name: string; componentIds: string[] }>;
  events?: Array<{ name: string; actionId: string }>;
  appearance?: { span?: number; variant?: "plain" | "card" | "bordered"; density?: "compact" | "default" | "comfortable" };
};

function validPageSpec() {
  return {
    schemaVersion: 1,
    id: "page-spec-1",
    revision: 1,
    title: "用户管理",
    description: "策划预览用户管理 CRUD 页面",
    project: {
      backendProjectId: "ligu-manage",
      wooMetadataProjectId: "woo-ligu",
      runtimeId: "ligu-vue2-element",
      runtimeProtocol: "techcc.backend-demo.v1",
    },
    pageType: "crud",
    dataset: {
      datasetId: "dataset-1",
      datasetSchemaVersion: 2,
      datasetUpdatedAt: "2026-07-25T10:00:00.000Z",
      datasetHash: "a".repeat(64),
      primarySourceId: "source-1",
      sources: [{
        id: "source-1",
        alias: "user_info",
        repositoryId: "37",
        repositoryKey: "gcuser",
        folderId: "38",
        folderKey: "gcuser",
        entityId: "5561",
        entityName: "user_info",
        entityKind: "table",
        fields: [{
          key: "USER_ID",
          label: "用户 ID",
          dataType: "bigint",
          visible: true,
          filterable: true,
          sortable: true,
          required: true,
        }, {
          key: "NICKNAME",
          label: "昵称",
          dataType: "varchar",
          visible: true,
          filterable: true,
          sortable: true,
          required: false,
        }],
      }],
      relations: [] as RelationFixture[],
    },
    queries: [{
      id: "query-1",
      executionScope: {
        mode: "single-repository",
        repositoryId: "37",
        dataSourceScope: "current-authenticated",
      },
      sourceIds: ["source-1"],
      relationIds: [] as string[],
      select: [{
        sourceId: "source-1",
        fieldKey: "USER_ID",
        alias: "userId",
      }, {
        sourceId: "source-1",
        fieldKey: "NICKNAME",
        alias: "nickname",
      }],
      filters: [{
        sourceId: "source-1",
        fieldKey: "NICKNAME",
        operator: "contains",
        inputKey: "keyword",
      }],
      sort: [{
        sourceId: "source-1",
        fieldKey: "USER_ID",
        direction: "desc",
      }],
      pagination: {
        defaultPageSize: 20,
        allowedPageSizes: [20, 50, 100],
      },
    }],
    layout: {
      type: "single-column",
      sections: [{
        id: "section-main",
        componentIds: ["search-1", "table-1", "pagination-1"],
      }],
    },
    components: [{
      id: "search-1",
      kind: "search-form",
      queryId: "query-1",
      sourceId: "source-1",
      fieldKeys: ["NICKNAME"],
    }, {
      id: "table-1",
      kind: "table",
      queryId: "query-1",
      sourceId: "source-1",
      fieldKeys: ["USER_ID", "NICKNAME"],
    }, {
      id: "pagination-1",
      kind: "pagination",
      queryId: "query-1",
    }] as ComponentFixture[],
    actions: [{
      id: "query-action",
      kind: "query",
      execution: "read-only",
      targetComponentId: "table-1",
    }, {
      id: "create-action",
      kind: "create",
      execution: "local-only",
      targetComponentId: "table-1",
    }],
    safety: {
      dataAccess: "read-only",
      mutationMode: "local-only",
      maxRowsPerQuery: 200,
    },
    handoffNotes: ["真实数据只读，新增只在演示内存中生效。"],
    createdAt: "2026-07-25T10:00:00.000Z",
    updatedAt: "2026-07-25T10:00:00.000Z",
  };
}

function validManifest() {
  return {
    schemaVersion: 1,
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    displayName: "Ligu Manage",
    runtimeId: "ligu-vue2-element",
    demoUrl: "https://ligumanagetest.example.com/#/techcc-backend-demo",
    queryPreviewPath: "/api/config/datasourceSql/queryPreview",
    authentication: {
      mode: "woo-sso-ticket",
      exchangePath: "/api/wooLogin",
    },
    skill: {
      path: "techcc/backend-demo/skill",
      sha256: "b".repeat(64),
    },
    capabilities: {
      pageTypes: ["crud", "custom"],
      components: ["search-form", "table", "pagination", "dialog-form", "tabs", "metric-card"],
      sameRepositoryJoin: true,
      crossRepositoryJoin: false,
      supportedJoinTypes: ["inner", "left"],
    },
  };
}

test("host builds a schema-valid initial PageSpec from confirmed dataset and runtime manifest", async () => {
  const dataset = backendDatasetSchema.parse({
    schemaVersion: 2,
    id: "dataset-1",
    name: "用户管理",
    projectId: "woo-ligu",
    projectName: "Ligu",
    primarySourceId: "source-1",
    sources: validPageSpec().dataset.sources,
    relations: [],
    page: {
      type: "crud",
      name: "用户管理",
      sortField: "USER_ID",
      sortDirection: "desc",
      operations: { detail: true, create: true, update: true, remove: true, export: false },
    },
    updatedAt: "2026-07-25T10:00:00.000Z",
  });

  const template = await createBackendPageSpecTemplate(dataset, runtimeManifestSchema.parse(validManifest()));

  assert.equal(backendPageSpecSchema.safeParse(template).success, true);
  assert.equal(template.schemaVersion, 1);
  assert.equal(template.project.runtimeId, "ligu-vue2-element");
  assert.deepEqual(template.queries[0]?.sourceIds, ["source-1"]);
  assert.equal(template.queries[0]?.executionScope.repositoryId, "37");
  assert.deepEqual(template.layout.sections[0]?.componentIds, ["search-main", "table-main", "pagination-main"]);
  assert.deepEqual(template.actions.map((action) => action.kind), ["query", "reset", "view", "create", "edit", "delete"]);
});

test("configuration templates expose every confirmed operation to the runtime", async () => {
  const dataset = backendDatasetSchema.parse({
    schemaVersion: 2,
    id: "dataset-configuration-template",
    name: "用户管理",
    projectId: "woo-ligu",
    projectName: "Ligu",
    primarySourceId: "source-1",
    sources: validPageSpec().dataset.sources,
    relations: [],
    page: {
      type: "crud",
      name: "用户管理",
      operations: { detail: true, create: true, update: true, remove: true, export: true },
    },
    updatedAt: "2026-07-25T10:00:00.000Z",
  });
  const manifest = runtimeManifestSchema.parse({
    ...validManifest(),
    capabilities: {
      ...validManifest().capabilities,
      components: ["configuration-template"],
    },
  });

  const template = await createBackendPageSpecTemplate(dataset, manifest);

  assert.deepEqual(template.components[0]?.props, {
    showView: true,
    showCreate: true,
    showEdit: true,
    showDelete: true,
    showExport: true,
  });
  assert.deepEqual(template.actions.map((action) => action.kind), [
    "query", "reset", "view", "create", "edit", "delete", "export",
  ]);
});

test("host builds a schema-valid protocol-only template when runtime Manifest is unavailable", async () => {
  const dataset = backendDatasetSchema.parse({
    schemaVersion: 2,
    id: "dataset-1",
    name: "用户管理",
    projectId: "woo-ligu",
    projectName: "Ligu",
    primarySourceId: "source-1",
    sources: validPageSpec().dataset.sources,
    relations: [],
    page: {
      type: "crud",
      name: "用户管理",
      sortDirection: "asc",
      operations: { detail: true, create: false, update: false, remove: false, export: false },
    },
    updatedAt: "2026-07-25T10:00:00.000Z",
  });

  const manifest = createProtocolOnlyBackendRuntimeManifest("ligu-manage");
  const template = await createBackendPageSpecTemplate(dataset, manifest);

  assert.equal(backendPageSpecSchema.safeParse(template).success, true);
  assert.equal(template.project.backendProjectId, "ligu-manage");
  assert.equal(template.project.runtimeId, "protocol-only");
});

function validPreviewQueryResult() {
  return {
    queryId: "query-1",
    queryRevision: "rev-1",
    columns: [{
      sourceId: "source-1",
      fieldKey: "USER_ID",
      alias: "userId",
      dataType: "bigint",
    }, {
      sourceId: "source-1",
      fieldKey: "NICKNAME",
      alias: "nickname",
      dataType: "varchar",
    }],
    rows: [{ userId: "9007199254740993", nickname: "策划账号" }],
    page: 1,
    pageSize: 20,
    totalCount: null,
    hasMore: true,
    truncated: false,
  };
}

function validJoinedPageSpec() {
  const input = validPageSpec();
  input.dataset.sources.push({
    ...input.dataset.sources[0],
    id: "source-2",
    alias: "role_info",
    entityId: "5562",
    entityName: "role_info",
  });
  input.dataset.relations.push({
    id: "relation-1",
    fromSourceId: "source-1",
    fromField: "USER_ID",
    toSourceId: "source-2",
    toField: "USER_ID",
    joinType: "left",
    provenance: "user-confirmed",
  });
  input.queries[0].sourceIds.push("source-2");
  input.queries[0].relationIds.push("relation-1");
  input.queries[0].select.push({
    sourceId: "source-2",
    fieldKey: "NICKNAME",
    alias: "roleName",
  });
  return input;
}

test("page spec accepts a structured read-only CRUD definition", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  assert.equal(pageSpec.pageType, "crud");
  assert.equal(pageSpec.safety.dataAccess, "read-only");
  assert.equal(pageSpec.actions[1]?.execution, "local-only");
});

test("page spec accepts granular component props slots events and responsive appearance", () => {
  const input = validPageSpec();
  input.components = [
    {
      id: "layout-root",
      kind: "section",
      props: { columns: 2, bordered: true, title: "Overview" },
      slots: [{ name: "default", componentIds: ["search-1", "table-1", "pagination-1"] }],
      appearance: { span: 24, variant: "card", density: "compact" },
    },
    ...input.components,
  ];
  input.components[1]!.events = [{ name: "submit", actionId: "query-action" }];
  input.layout.sections = [{ id: "section-main", componentIds: ["layout-root"] }];

  const parsed = backendPageSpecSchema.parse(input);
  assert.equal(parsed.components[0]?.slots?.[0]?.componentIds.length, 3);
  assert.equal(parsed.components[1]?.events?.[0]?.actionId, "query-action");
});

test("page spec rejects unsafe component props missing event actions and slot cycles", () => {
  const unsafeProp = validPageSpec();
  unsafeProp.components[1]!.props = { endpoint: "/api/delete" };
  assert.equal(backendPageSpecSchema.safeParse(unsafeProp).success, false);

  const missingAction = validPageSpec();
  missingAction.components[1]!.events = [{ name: "submit", actionId: "missing-action" }];
  assert.equal(backendPageSpecSchema.safeParse(missingAction).success, false);

  const cyclic = validPageSpec();
  cyclic.components = [
    { id: "container-a", kind: "section", slots: [{ name: "default", componentIds: ["container-b"] }] },
    { id: "container-b", kind: "section", slots: [{ name: "default", componentIds: ["container-a"] }] },
  ];
  cyclic.layout.sections = [{ id: "section-main", componentIds: ["container-a"] }];
  cyclic.actions = [];
  assert.equal(backendPageSpecSchema.safeParse(cyclic).success, false);
});

test("page spec accepts a user-confirmed same-repository join", () => {
  const parsed = backendPageSpecSchema.safeParse(validJoinedPageSpec());
  assert.equal(parsed.success, true);
});

test("page spec accepts a confirmed relation regardless of its stored direction", () => {
  const input = validJoinedPageSpec();
  const relation = input.dataset.relations[0];
  [relation.fromSourceId, relation.toSourceId] = [relation.toSourceId, relation.fromSourceId];
  [relation.fromField, relation.toField] = [relation.toField, relation.fromField];
  assert.equal(backendPageSpecSchema.safeParse(input).success, true);
});

test("dataset relations default to suggested until a user explicitly confirms them", () => {
  const joined = validJoinedPageSpec();
  const relationWithoutProvenance = { ...joined.dataset.relations[0] } as Partial<RelationFixture>;
  delete relationWithoutProvenance.provenance;
  const baseDataset = {
    schemaVersion: 2,
    id: joined.dataset.datasetId,
    name: "用户与角色",
    projectId: joined.project.wooMetadataProjectId,
    projectName: "Ligu",
    primarySourceId: joined.dataset.primarySourceId,
    sources: joined.dataset.sources,
    updatedAt: joined.dataset.datasetUpdatedAt,
  };
  const suggested = backendDatasetSchema.parse({
    ...baseDataset,
    relations: [relationWithoutProvenance],
  });
  const confirmed = backendDatasetSchema.parse({
    ...baseDataset,
    relations: [joined.dataset.relations[0]],
  });
  assert.equal(suggested.relations[0]?.provenance, "suggested");
  assert.equal(confirmed.relations[0]?.provenance, "user-confirmed");
});

test("page spec rejects executable SQL and JavaScript fields", () => {
  const withSql = { ...validPageSpec(), sql: "select * from user_info" };
  const withScript = {
    ...validPageSpec(),
    components: [{
      ...validPageSpec().components[1],
      renderer: "new Function('return 1')",
    }],
  };
  assert.equal(backendPageSpecSchema.safeParse(withSql).success, false);
  assert.equal(backendPageSpecSchema.safeParse(withScript).success, false);
});

test("page spec rejects a real execution mode for create edit and delete", () => {
  for (const kind of ["create", "edit", "delete"] as const) {
    const input = {
      ...validPageSpec(),
      actions: [{
        id: `${kind}-action`,
        kind,
        execution: "read-only",
      }],
    };
    assert.equal(backendPageSpecSchema.safeParse(input).success, false);
  }
});

test("page spec rejects duplicate source relation query component and action IDs", () => {
  const input = validJoinedPageSpec();
  input.dataset.sources.push({ ...input.dataset.sources[0] });
  input.dataset.relations.push({ ...input.dataset.relations[0] });
  input.queries.push({ ...input.queries[0] });
  input.components.push({ ...input.components[0] });
  input.actions.push({ ...input.actions[0] });
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects a primary source outside its dataset", () => {
  const input = validPageSpec();
  input.dataset.primarySourceId = "source-missing";
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects relations with missing endpoints", () => {
  const input = validJoinedPageSpec();
  input.dataset.relations[0].toSourceId = "source-missing";
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects relations with missing endpoint fields", () => {
  const input = validJoinedPageSpec();
  input.dataset.relations[0].fromField = "MISSING_FROM";
  input.dataset.relations[0].toField = "MISSING_TO";
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects duplicate and unresolved query sources", () => {
  const duplicate = validPageSpec();
  duplicate.queries[0].sourceIds.push("source-1");
  const unresolved = validPageSpec();
  unresolved.queries[0].sourceIds[0] = "source-missing";
  assert.equal(backendPageSpecSchema.safeParse(duplicate).success, false);
  assert.equal(backendPageSpecSchema.safeParse(unresolved).success, false);
});

test("page spec rejects unresolved entity kinds in preview queries", () => {
  const input = validPageSpec();
  input.dataset.sources[0].entityKind = "unknown";
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects duplicate and missing query relation references", () => {
  const duplicate = validJoinedPageSpec();
  duplicate.queries[0].relationIds.push("relation-1");
  const missing = validPageSpec();
  missing.queries[0].relationIds.push("relation-missing");
  assert.equal(backendPageSpecSchema.safeParse(duplicate).success, false);
  assert.equal(backendPageSpecSchema.safeParse(missing).success, false);
});

test("page spec rejects relations that reference sources outside the query", () => {
  const input = validJoinedPageSpec();
  input.queries[0].sourceIds = ["source-1"];
  input.queries[0].select = input.queries[0].select.filter((field) => field.sourceId === "source-1");
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects disconnected multi-source queries", () => {
  const input = validJoinedPageSpec();
  input.queries[0].relationIds = [];
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects fields outside the query and unsupported field capabilities", () => {
  const outside = validJoinedPageSpec();
  outside.queries[0].sourceIds = ["source-1"];
  outside.queries[0].relationIds = [];
  outside.queries[0].select = [{
    sourceId: "source-2",
    fieldKey: "NICKNAME",
    alias: "roleName",
  }];
  const unsupported = validPageSpec();
  unsupported.dataset.sources[0].fields[1].filterable = false;
  unsupported.dataset.sources[0].fields[0].sortable = false;
  assert.equal(backendPageSpecSchema.safeParse(outside).success, false);
  assert.equal(backendPageSpecSchema.safeParse(unsupported).success, false);
});

test("page spec rejects duplicate output aliases in a query", () => {
  const input = validPageSpec();
  input.queries[0].select[1].alias = input.queries[0].select[0].alias;
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects duplicate page sizes and a default outside allowed sizes", () => {
  const duplicate = validPageSpec();
  duplicate.queries[0].pagination.allowedPageSizes = [20, 20];
  const missingDefault = validPageSpec();
  missingDefault.queries[0].pagination.allowedPageSizes = [50, 100];
  assert.equal(backendPageSpecSchema.safeParse(duplicate).success, false);
  assert.equal(backendPageSpecSchema.safeParse(missingDefault).success, false);
});

test("page spec rejects pagination above its own max rows safety limit", () => {
  const input = validPageSpec();
  input.safety.maxRowsPerQuery = 20;
  input.queries[0].pagination.allowedPageSizes = [20, 50];
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects suggested relations used by a query", () => {
  const input = validPageSpec();
  input.dataset.sources.push({
    ...input.dataset.sources[0],
    id: "source-2",
    alias: "role_info",
    entityId: "5562",
    entityName: "role_info",
  });
  input.dataset.relations.push({
    id: "relation-1",
    fromSourceId: "source-1",
    fromField: "USER_ID",
    toSourceId: "source-2",
    toField: "USER_ID",
    joinType: "left",
    provenance: "suggested",
  });
  input.queries[0].sourceIds.push("source-2");
  input.queries[0].relationIds.push("relation-1");
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects cross-repository queries", () => {
  const input = validPageSpec();
  input.dataset.sources.push({
    ...input.dataset.sources[0],
    id: "source-2",
    alias: "order_info",
    repositoryId: "99",
    repositoryKey: "orders",
    entityId: "9001",
    entityName: "order_info",
  });
  input.queries[0].sourceIds.push("source-2");
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects unknown source field and component references", () => {
  const input = validPageSpec();
  input.queries[0].select[0].fieldKey = "PASSWORD_HASH";
  input.layout.sections[0].componentIds.push("missing-component");
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects missing component query source field and child references", () => {
  const input = validPageSpec();
  input.components[0].queryId = "query-missing";
  input.components[0].sourceId = "source-missing";
  input.components[0].fieldKeys = ["FIELD_MISSING"];
  input.components[0].childComponentIds = ["child-missing"];
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects self-referencing child components", () => {
  const input = validPageSpec();
  input.components[0].childComponentIds = [input.components[0].id];
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects a component source outside its referenced query", () => {
  const input = validPageSpec();
  input.dataset.sources.push({
    ...input.dataset.sources[0],
    id: "source-2",
    alias: "role_info",
    entityId: "5562",
    entityName: "role_info",
  });
  input.components[0].sourceId = "source-2";
  input.components[0].fieldKeys = ["NICKNAME"];
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec rejects component fields not selected by its referenced query", () => {
  const input = validPageSpec();
  input.dataset.sources[0].fields.push({
    key: "EMAIL",
    label: "邮箱",
    dataType: "varchar",
    visible: true,
    filterable: true,
    sortable: true,
    required: false,
  });
  input.components[1].fieldKeys = ["USER_ID", "EMAIL"];
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("page spec accepts strict component field presentation and rejects unsafe combinations", () => {
  const valid = validPageSpec();
  valid.components[1].fieldConfigs = [{
    sourceId: "source-1",
    fieldKey: "NICKNAME",
    label: "用户昵称",
    filter: {
      control: "select",
      options: [{ label: "Alice", value: "alice" }],
    },
    form: {
      control: "text",
      required: true,
      options: [],
      validation: {
        minLength: 2,
        maxLength: 20,
        min: null,
        max: null,
        message: "昵称长度为 2 到 20 个字符",
      },
    },
  }];
  assert.equal(backendPageSpecSchema.safeParse(valid).success, true);

  const duplicate = structuredClone(valid);
  duplicate.components[1].fieldConfigs!.push({ ...duplicate.components[1].fieldConfigs![0]! });
  assert.equal(backendPageSpecSchema.safeParse(duplicate).success, false);

  const invalidRange = structuredClone(valid);
  invalidRange.components[1].fieldConfigs![0]!.filter = {
    control: "date-range",
    options: [],
  };
  assert.equal(backendPageSpecSchema.safeParse(invalidRange).success, false);

  const invalidNumberRule = structuredClone(valid);
  invalidNumberRule.components[1].fieldConfigs![0]!.form = {
    control: "text",
    required: false,
    options: [],
    validation: {
      minLength: null,
      maxLength: null,
      min: 1,
      max: 10,
      message: "",
    },
  };
  assert.equal(backendPageSpecSchema.safeParse(invalidNumberRule).success, false);
});

test("page spec rejects duplicate layout components and missing action targets", () => {
  const input = validPageSpec();
  input.layout.sections[0].componentIds.push("table-1");
  input.actions[0].targetComponentId = "component-missing";
  assert.equal(backendPageSpecSchema.safeParse(input).success, false);
});

test("runtime manifest rejects unsafe paths and unknown fields", () => {
  const unsafePath = {
    ...validManifest(),
    queryPreviewPath: "https://evil.example.com/write",
  };
  const wildcard = {
    ...validManifest(),
    queryPreviewPath: "/api/*",
  };
  const extra = {
    ...validManifest(),
    evalEnabled: true,
  };
  const unsafeExchange = {
    ...validManifest(),
    authentication: { mode: "woo-sso-ticket", exchangePath: "https://evil.example.com/login" },
  };
  assert.equal(runtimeManifestSchema.safeParse(unsafePath).success, false);
  assert.equal(runtimeManifestSchema.safeParse(wildcard).success, false);
  assert.equal(runtimeManifestSchema.safeParse(extra).success, false);
  assert.equal(runtimeManifestSchema.safeParse(unsafeExchange).success, false);
});

test("runtime manifest rejects every unsafe relative Skill path form", () => {
  for (const path of [
    "/absolute/skill",
    "../outside",
    "folder/../outside",
    "folder\\skill",
    "folder//skill",
    "skill?download=1",
    "skill#fragment",
  ]) {
    assert.equal(runtimeManifestSchema.safeParse({
      ...validManifest(),
      skill: { ...validManifest().skill, path },
    }).success, false, path);
  }
});

test("runtime manifest rejects duplicate capabilities", () => {
  const manifest = validManifest();
  manifest.capabilities.pageTypes = ["crud", "crud"];
  manifest.capabilities.components = ["table", "table"];
  manifest.capabilities.supportedJoinTypes = ["left", "left"];
  assert.equal(runtimeManifestSchema.safeParse(manifest).success, false);
});

test("runtime compatibility rejects undeclared page components", () => {
  const pageSpec = backendPageSpecSchema.parse({
    ...validPageSpec(),
    components: [{
      id: "chart-1",
      kind: "chart",
      queryId: "query-1",
      sourceId: "source-1",
      fieldKeys: ["USER_ID"],
    }],
    layout: {
      type: "single-column",
      sections: [{ id: "section-main", componentIds: ["chart-1"] }],
    },
    actions: [],
  });
  const manifest = runtimeManifestSchema.parse(validManifest());
  assert.throws(
    () => assertBackendPageSpecCompatibleWithRuntime(pageSpec, manifest),
    /component/i,
  );
});

test("runtime compatibility rejects a different backend project", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const manifest = runtimeManifestSchema.parse(validManifest());
  assert.throws(
    () => assertBackendPageSpecCompatibleWithRuntime(pageSpec, {
      ...manifest,
      backendProjectId: "other-backend",
    }),
    /project/i,
  );
});

test("runtime compatibility rejects a different runtime ID", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const manifest = runtimeManifestSchema.parse(validManifest());
  assert.throws(
    () => assertBackendPageSpecCompatibleWithRuntime(pageSpec, {
      ...manifest,
      runtimeId: "other-runtime",
    }),
    /runtime ID/i,
  );
});

test("runtime compatibility rejects an unsupported protocol", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const manifest = runtimeManifestSchema.parse(validManifest());
  assert.throws(
    () => assertBackendPageSpecCompatibleWithRuntime(pageSpec, {
      ...manifest,
      protocolVersion: "unsupported-protocol",
    } as unknown as typeof manifest),
    /protocol/i,
  );
});

test("runtime compatibility rejects an undeclared page type", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const manifest = runtimeManifestSchema.parse({
    ...validManifest(),
    capabilities: {
      ...validManifest().capabilities,
      pageTypes: ["custom"],
    },
  });
  assert.throws(
    () => assertBackendPageSpecCompatibleWithRuntime(pageSpec, manifest),
    /page type/i,
  );
});

test("runtime compatibility rejects an undeclared join type", () => {
  const pageSpec = backendPageSpecSchema.parse(validJoinedPageSpec());
  const manifest = runtimeManifestSchema.parse({
    ...validManifest(),
    capabilities: {
      ...validManifest().capabilities,
      supportedJoinTypes: ["inner"],
    },
  });
  assert.throws(
    () => assertBackendPageSpecCompatibleWithRuntime(pageSpec, manifest),
    /join type/i,
  );
});

test("runtime compatibility rejects joins when the runtime disables them", () => {
  const pageSpec = backendPageSpecSchema.parse(validJoinedPageSpec());
  const manifest = runtimeManifestSchema.parse({
    ...validManifest(),
    capabilities: {
      ...validManifest().capabilities,
      sameRepositoryJoin: false,
    },
  });
  assert.throws(
    () => assertBackendPageSpecCompatibleWithRuntime(pageSpec, manifest),
    /does not support/i,
  );
});

test("preview query request carries the full dataset safety envelope", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const request = {
    protocolVersion: "techcc.backend-demo.v1",
    pageSpecId: pageSpec.id,
    revision: pageSpec.revision,
    wooMetadataProjectId: pageSpec.project.wooMetadataProjectId,
    dataset: pageSpec.dataset,
    query: pageSpec.queries[0],
    inputs: { keyword: "alice" },
    page: 1,
    pageSize: 20,
  };

  assert.equal(previewQueryRequestSchema.safeParse(request).success, true);
  assert.equal(previewQueryRequestSchema.safeParse({ ...request, pageSize: 30 }).success, false);
  assert.equal(previewQueryRequestSchema.safeParse({ ...request, inputs: {} }).success, false);
  assert.equal(previewQueryRequestSchema.safeParse({ ...request, sql: "select 1" }).success, false);
});

test("preview query result enforces stable scalar rows and the 200 row limit", () => {
  const validResult = validPreviewQueryResult();
  assert.equal(previewQueryResultSchema.safeParse(validResult).success, true);
  assert.equal(previewQueryResultSchema.safeParse({
    ...validResult,
    rows: Array.from({ length: 201 }, (_, index) => ({ userId: index })),
  }).success, false);
  assert.equal(previewQueryResultSchema.safeParse({
    ...validResult,
    rows: [{ userId: { nested: "unsafe" } }],
  }).success, false);
});

test("preview query result rejects undeclared scalar row fields", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const result = previewQueryResultSchema.parse({
    ...validPreviewQueryResult(),
    rows: [{
      userId: "9007199254740993",
      nickname: "策划账号",
      passwordHash: "must-not-leak",
    }],
  });
  assert.throws(
    () => assertPreviewQueryResultMatchesQuery(result, pageSpec.queries[0]),
    /row fields/i,
  );
});

test("preview query result rejects missing or reordered selected columns", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const result = previewQueryResultSchema.parse({
    ...validPreviewQueryResult(),
    columns: [validPreviewQueryResult().columns[1]],
    rows: [{ nickname: "策划账号" }],
  });
  assert.throws(
    () => assertPreviewQueryResultMatchesQuery(result, pageSpec.queries[0]),
    /columns/i,
  );
});

test("preview query result rejects duplicate aliases", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const result = previewQueryResultSchema.parse({
    ...validPreviewQueryResult(),
    columns: validPreviewQueryResult().columns.map((column) => ({
      ...column,
      alias: "duplicateAlias",
    })),
    rows: [{ duplicateAlias: "value" }],
  });
  assert.throws(
    () => assertPreviewQueryResultMatchesQuery(result, pageSpec.queries[0]),
    /alias/i,
  );
});

test("preview query result rejects query IDs and page sizes outside the query contract", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const wrongQuery = previewQueryResultSchema.parse({
    ...validPreviewQueryResult(),
    queryId: "query-other",
  });
  const wrongPageSize = previewQueryResultSchema.parse({
    ...validPreviewQueryResult(),
    pageSize: 10,
  });
  assert.throws(
    () => assertPreviewQueryResultMatchesQuery(wrongQuery, pageSpec.queries[0]),
    /query ID/i,
  );
  assert.throws(
    () => assertPreviewQueryResultMatchesQuery(wrongPageSize, pageSpec.queries[0]),
    /page size/i,
  );
});

test("preview query result matches exactly the selected aliases", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  const result = previewQueryResultSchema.parse(validPreviewQueryResult());
  assert.doesNotThrow(
    () => assertPreviewQueryResultMatchesQuery(result, pageSpec.queries[0]),
  );
});

test("dataset freshness check detects hash and timestamp drift", () => {
  const pageSpec = backendPageSpecSchema.parse(validPageSpec());
  assert.equal(isBackendPageSpecDatasetStale(pageSpec, {
    datasetId: "dataset-1",
    datasetUpdatedAt: "2026-07-25T10:00:00.000Z",
    datasetHash: "a".repeat(64),
  }), false);
  assert.equal(isBackendPageSpecDatasetStale(pageSpec, {
    datasetId: "dataset-1",
    datasetUpdatedAt: "2026-07-25T10:05:00.000Z",
    datasetHash: "c".repeat(64),
  }), true);
});
