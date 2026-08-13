import assert from "node:assert/strict";
import test from "node:test";

import { BackendDemoQueryClient } from "../../src/electron/libs/backend-demo/backend-demo-query-client.js";
import {
  previewQueryRequestSchema,
  runtimeManifestSchema,
} from "../../src/shared/backend-demo.js";

function manifestFixture(withAuthentication = true) {
  return runtimeManifestSchema.parse({
    schemaVersion: 1,
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    displayName: "Ligu Manage",
    runtimeId: "ligu-manage-vue2",
    demoUrl: "http://localhost:8009/#/techccPreview",
    queryPreviewPath: "/api/techcc/backend-demo/query",
    ...(withAuthentication ? {
      authentication: {
        mode: "woo-sso-ticket",
        exchangePath: "/api/wooLogin",
      },
    } : {}),
    skill: { path: "techcc/backend-demo/skill", sha256: "b".repeat(64) },
    capabilities: {
      pageTypes: ["crud"],
      components: ["configuration-template"],
      sameRepositoryJoin: true,
      crossRepositoryJoin: false,
      supportedJoinTypes: ["inner", "left"],
    },
  });
}

function requestFixture() {
  const source = {
    id: "source-1",
    alias: "user_info",
    repositoryId: "37",
    repositoryKey: "gcuser",
    folderId: "38",
    folderKey: "gcuser",
    entityId: "5561",
    entityName: "user_info",
    entityKind: "table" as const,
    fields: [{
      key: "USER_ID",
      label: "用户 ID",
      dataType: "bigint",
      visible: true,
      filterable: true,
      sortable: true,
      required: true,
    }],
  };
  return previewQueryRequestSchema.parse({
    protocolVersion: "techcc.backend-demo.v1",
    pageSpecId: "page-1",
    revision: 1,
    wooMetadataProjectId: "woo-ligu",
    dataset: {
      datasetId: "dataset-1",
      datasetSchemaVersion: 2,
      datasetUpdatedAt: "2026-07-26T00:00:00.000Z",
      datasetHash: "a".repeat(64),
      primarySourceId: "source-1",
      sources: [source],
      relations: [],
    },
    query: {
      id: "query-1",
      executionScope: {
        mode: "single-repository",
        repositoryId: "37",
        dataSourceScope: "current-authenticated",
      },
      sourceIds: ["source-1"],
      relationIds: [],
      select: [{ sourceId: "source-1", fieldKey: "USER_ID", alias: "userId" }],
      filters: [],
      sort: [],
      pagination: { defaultPageSize: 20, allowedPageSizes: [20] },
    },
    inputs: {},
    page: 1,
    pageSize: 20,
  });
}

function queryResult() {
  return {
    queryId: "query-1",
    queryRevision: "page-1:1:query-1",
    columns: [{
      sourceId: "source-1",
      fieldKey: "USER_ID",
      alias: "userId",
      dataType: "bigint",
    }],
    rows: [{ userId: 7 }],
    page: 1,
    pageSize: 20,
    totalCount: 1,
    hasMore: false,
    truncated: false,
  };
}

test("query client exchanges a Woo ticket in main and never exposes it to the page request", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  let authorizations = 0;
  const client = new BackendDemoQueryClient({
    wooAuth: {
      getRestoredState: async () => ({
        status: "authenticated",
        user: { universalUserId: "user-1" },
      }),
      createProjectAuthorization: async (projectId) => {
        authorizations += 1;
        assert.equal(projectId, "woo-ligu");
        return { ticket: "one-time-ticket", universalUserId: "user-1" };
      },
    },
    fetcher: {
      async fetch(url, init) {
        calls.push({ url, init });
        if (url.endsWith("/api/wooLogin")) {
          return {
            status: 200,
            text: async () => JSON.stringify({
              type: "success",
              data: { loginStatus: "success", loginBO: { jwt: "ligu-jwt" } },
            }),
          };
        }
        return { status: 200, text: async () => JSON.stringify(queryResult()) };
      },
    },
  });

  const request = requestFixture();
  assert.deepEqual(await client.query({ manifest: manifestFixture(), request }), queryResult());
  assert.deepEqual(await client.query({ manifest: manifestFixture(), request }), queryResult());
  assert.equal(authorizations, 1, "the in-memory Ligu session should be reused for the same Woo principal");
  assert.equal(calls[0]!.url, "http://localhost:8009/api/wooLogin");
  const exchangeBody = calls[0]!.init?.body;
  assert.ok(exchangeBody instanceof Blob);
  assert.deepEqual(JSON.parse(await exchangeBody.text()), { ticket: "one-time-ticket" });
  const queryHeaders = calls[1]!.init?.headers as Record<string, string>;
  assert.equal(queryHeaders.token, "ligu-jwt");
  assert.equal(queryHeaders.gcuser, "0");
  assert.equal(queryHeaders["content-type"], "application/json; charset=utf-8");
  const queryBody = calls[1]!.init?.body;
  assert.ok(queryBody instanceof Blob);
  const decodedQuery = await queryBody.text();
  assert.equal(
    [...decodedQuery].some((character) => character.codePointAt(0)! > 0x7f),
    false,
    "wire JSON must be ASCII-safe on Windows",
  );
  assert.equal(JSON.parse(decodedQuery).dataset.sources[0].fields[0].label, "用户 ID");
  assert.equal(decodedQuery.includes("one-time-ticket"), false);
});

test("query client creates a one-time browser bootstrap ticket without fetching Ligu itself", async () => {
  const projects: string[] = [];
  const client = new BackendDemoQueryClient({
    wooAuth: {
      getRestoredState: async () => ({
        status: "authenticated",
        user: { universalUserId: "user-1" },
      }),
      createProjectAuthorization: async (projectId) => {
        projects.push(projectId);
        return { ticket: "browser-ticket", universalUserId: "user-1" };
      },
    },
    fetcher: { async fetch() { throw new Error("browser bootstrap must exchange in the Ligu page"); } },
  });

  assert.deepEqual(await client.createBrowserAuthentication({
    manifest: manifestFixture(),
    wooMetadataProjectId: "woo-ligu",
  }), {
    mode: "woo-sso-ticket",
    exchangePath: "/api/wooLogin",
    ticket: "browser-ticket",
  });
  assert.deepEqual(projects, ["woo-ligu"]);
});

test("query client replaces only its in-memory backend session after a 401", async () => {
  let authorizations = 0;
  let queryAttempts = 0;
  const client = new BackendDemoQueryClient({
    wooAuth: {
      getRestoredState: async () => ({
        status: "authenticated",
        user: { universalUserId: "user-1" },
      }),
      createProjectAuthorization: async () => ({
        ticket: `ticket-${++authorizations}`,
        universalUserId: "user-1",
      }),
    },
    fetcher: {
      async fetch(url) {
        if (url.endsWith("/api/wooLogin")) {
          return {
            status: 200,
            text: async () => JSON.stringify({
              type: "success",
              data: { loginBO: { jwt: `jwt-${authorizations}` } },
            }),
          };
        }
        queryAttempts += 1;
        if (queryAttempts === 1) {
          return { status: 401, text: async () => JSON.stringify({ message: "expired" }) };
        }
        return { status: 200, text: async () => JSON.stringify(queryResult()) };
      },
    },
  });

  assert.deepEqual(
    await client.query({ manifest: manifestFixture(), request: requestFixture() }),
    queryResult(),
  );
  assert.equal(authorizations, 2);
  assert.equal(queryAttempts, 2);
});

test("query client refuses runtimes that omit the explicit Woo SSO exchange contract", async () => {
  const client = new BackendDemoQueryClient({
    wooAuth: {
      getRestoredState: async () => ({ status: "authenticated", user: { universalUserId: "user-1" } }),
      createProjectAuthorization: async () => ({ ticket: "unused", universalUserId: "user-1" }),
    },
    fetcher: { async fetch() { throw new Error("must not fetch"); } },
  });
  await assert.rejects(
    client.query({ manifest: manifestFixture(false), request: requestFixture() }),
    /does not declare Woo SSO/i,
  );
});

test("query client preserves a Ligu business error returned in the data field", async () => {
  const client = new BackendDemoQueryClient({
    wooAuth: {
      getRestoredState: async () => ({
        status: "authenticated",
        user: { universalUserId: "user-1" },
      }),
      createProjectAuthorization: async () => ({
        ticket: "one-time-ticket",
        universalUserId: "user-1",
      }),
    },
    fetcher: {
      async fetch(url) {
        if (url.endsWith("/api/wooLogin")) {
          return {
            status: 200,
            text: async () => JSON.stringify({
              type: "success",
              data: { loginBO: { jwt: "ligu-jwt" } },
            }),
          };
        }
        return {
          status: 200,
          text: async () => JSON.stringify({
            code: 1,
            data: "实体不在预览白名单中",
          }),
        };
      },
    },
  });

  await assert.rejects(
    client.query({ manifest: manifestFixture(), request: requestFixture() }),
    /实体不在预览白名单中/,
  );
});
