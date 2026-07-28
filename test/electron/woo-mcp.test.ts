import assert from "node:assert/strict";
import test from "node:test";

import { WooAuthenticationRequiredError } from "../../src/electron/libs/woo/woo-auth-manager.js";
import {
  getWooMcpServer,
  WOO_TOOL_NAMES,
  type WooMetadataClientPort,
} from "../../src/electron/libs/mcp-tools/woo/index.js";
import {
  WooMetadataClient,
  type WooAuthenticatedApi,
  type WooMetadataEntity,
  type WooMetadataRepository,
} from "../../src/electron/libs/mcp-tools/woo/client.js";

type HandlerResult = {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
};

type Handler = (input: Record<string, unknown>, extra: unknown) => Promise<HandlerResult>;

type RegisteredToolsHost = {
  _registeredTools?: Record<string, { handler: Handler }>;
};

function toolHandlers(client: WooMetadataClientPort): Record<string, { handler: Handler }> {
  const server = getWooMcpServer({ client });
  const instance = server.instance as unknown as RegisteredToolsHost;
  if (!instance._registeredTools) throw new Error("Woo MCP tools were not registered.");
  return instance._registeredTools;
}

function parseResult(result: HandlerResult): Record<string, unknown> {
  return JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>;
}

function repositoryFixture(): WooMetadataRepository {
  return {
    id: "90071992547409931",
    repoKey: "ligu-database-metadata",
    repoType: 1,
    repoEngine: "mysql",
    folders: [{
      id: "90071992547409932",
      folderKey: "gcuser",
      folderType: 2,
      children: [],
    }],
  };
}

function entityFixture(overrides: Partial<WooMetadataEntity> = {}): WooMetadataEntity {
  return {
    id: "90071992547409933",
    entityName: "activity_info",
    entityType: 1,
    entityKind: "table",
    displayComment: "活动配置",
    ...overrides,
  };
}

function clientStub(overrides: Partial<WooMetadataClientPort> = {}): WooMetadataClientPort {
  return {
    async getCurrentUser() {
      return { universalUserId: "woo-user", realName: "Woo User" };
    },
    async listRepositories() {
      return [repositoryFixture()];
    },
    async listEntities() {
      return [entityFixture(), entityFixture({
        id: "90071992547409934",
        entityName: "activity_view",
        entityType: 2,
        entityKind: "view",
      })];
    },
    async getEntityDetail(entityId) {
      return {
        id: entityId,
        folderId: "90071992547409932",
        entityName: "activity_info",
        entityType: 1,
        entityKind: "table",
        fields: [{ fieldName: "id", fieldType: "bigint" }],
        indexes: [{ indexName: "PRIMARY" }],
      };
    },
    async searchMetadata() {
      return [{
        ...entityFixture(),
        repositoryId: "90071992547409931",
        repositoryKey: "ligu-database-metadata",
        repositoryEngine: "mysql",
        folderId: "90071992547409932",
        folderKey: "gcuser",
      }];
    },
    ...overrides,
  };
}

test("Woo MCP registers the complete read-only account and metadata surface", () => {
  assert.deepEqual(Object.keys(toolHandlers(clientStub())), [...WOO_TOOL_NAMES]);
});

test("Woo MCP filters entity lists while preserving large string IDs", async () => {
  const handlers = toolHandlers(clientStub());
  const result = await handlers.woo_list_metadata_entities.handler({
    folderId: "90071992547409932",
    query: "activity",
    entityKinds: ["view"],
    maxResults: 10,
  }, {});

  assert.equal(result.isError, false);
  const payload = parseResult(result);
  assert.equal(payload.success, true);
  assert.equal(payload.folderId, "90071992547409932");
  assert.equal(payload.count, 1);
  const entities = payload.entities as Array<Record<string, unknown>>;
  assert.equal(entities[0]?.id, "90071992547409934");
  assert.equal(entities[0]?.entityKind, "view");
});

test("Woo MCP returns a stable login-required error without exposing credentials", async () => {
  const handlers = toolHandlers(clientStub({
    async listRepositories() {
      throw new WooAuthenticationRequiredError();
    },
  }));
  const result = await handlers.woo_list_metadata_repositories.handler({}, {});

  assert.equal(result.isError, true);
  const payload = parseResult(result);
  assert.equal(payload.code, "WOO_LOGIN_REQUIRED");
  assert.doesNotMatch(result.content[0]?.text ?? "", /access.?token|refresh.?token/i);
});

test("Woo metadata client calls the deployed manage endpoints and normalizes contracts", async () => {
  const calls: Array<{ path: string; options: unknown }> = [];
  const api: WooAuthenticatedApi = {
    async requestAuthenticated(path, options) {
      calls.push({ path, options });
      if (path.endsWith("/repository/list")) {
        return [{
          id: "90071992547409931",
          repoKey: "ligu-database-metadata",
          repoType: 1,
          repoEngine: "mysql",
          folders: [{
            id: "90071992547409932",
            folderKey: "gcuser",
            folderType: 2,
            children: [],
          }],
        }];
      }
      if (path.endsWith("/entity/list")) {
        return [{ id: "90071992547409933", entityName: "activity_info", entityType: 1, displayComment: "活动配置" }];
      }
      if (path.endsWith("/entity/detail")) {
        return {
          id: "90071992547409933",
          folderId: "90071992547409932",
          entityName: "activity_info",
          entityType: 1,
          fields: [],
          indexes: [],
        };
      }
      throw new Error(`Unexpected Woo path: ${path}`);
    },
  };
  const client = new WooMetadataClient(() => api);

  const repositories = await client.listRepositories();
  const entities = await client.listEntities(repositories[0].folders[0].id);
  const detail = await client.getEntityDetail(entities[0].id);

  assert.equal(repositories[0].id, "90071992547409931");
  assert.equal(entities[0].entityKind, "table");
  assert.equal(detail.folderId, "90071992547409932");
  assert.deepEqual(calls.map((call) => call.path), [
    "/api/manage/metadata/repository/list",
    "/api/manage/metadata/entity/list",
    "/api/manage/metadata/entity/detail",
  ]);
  assert.deepEqual(calls[1].options, { query: { folderId: "90071992547409932" } });
  assert.deepEqual(calls[2].options, { query: { id: "90071992547409933" } });
});

test("Woo metadata search traverses repository folders and returns compact locations", async () => {
  const api: WooAuthenticatedApi = {
    async requestAuthenticated(path) {
      if (path.endsWith("/repository/list")) {
        return [{
          id: "1",
          repoKey: "ligu-database-metadata",
          repoType: 1,
          repoEngine: "starrocks",
          folders: [{ id: "2", folderKey: "ads", folderType: 2, children: [] }],
        }];
      }
      if (path.endsWith("/entity/list")) {
        return [
          { id: "3", entityName: "ads_activity_report", entityType: 1, displayComment: "活动报表" },
          { id: "4", entityName: "ads_user_report", entityType: 2, displayComment: "用户报表" },
        ];
      }
      throw new Error(`Unexpected Woo path: ${path}`);
    },
  };
  const client = new WooMetadataClient(() => api);
  const matches = await client.searchMetadata({
    query: "activity",
    repoKey: "ligu-database-metadata",
    entityKinds: ["table"],
  });

  assert.equal(matches.length, 1);
  assert.equal(matches[0].repositoryKey, "ligu-database-metadata");
  assert.equal(matches[0].folderKey, "ads");
  assert.equal(matches[0].entityName, "ads_activity_report");
});
