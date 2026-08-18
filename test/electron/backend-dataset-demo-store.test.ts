import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  BackendDemoStore,
  backendProjectEndpointSchema,
} from "../../src/electron/libs/backend-demo/backend-demo-store.js";
import {
  BackendDemoProjectService,
  createManagedSkillTrustPort,
  deriveBackendDemoManifestUrl,
  normalizeBackendProjectEndpoint,
  validateBackendRuntimeManifestForEndpoint,
  type BackendDemoFetchPort,
  type BackendProjectEndpoint,
  type ProjectSkillTrustPort,
} from "../../src/electron/libs/backend-demo/backend-demo-service.js";

function sha256(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("hex");
}

function pageSpec() {
  return {
    schemaVersion: 1,
    id: "page-spec-1",
    revision: 1,
    title: "用户管理",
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
        }],
      }],
      relations: [],
    },
    queries: [{
      id: "query-1",
      executionScope: {
        mode: "single-repository",
        repositoryId: "37",
        dataSourceScope: "current-authenticated",
      },
      sourceIds: ["source-1"],
      relationIds: [],
      select: [{
        sourceId: "source-1",
        fieldKey: "USER_ID",
        alias: "userId",
      }],
      filters: [],
      sort: [],
      pagination: {
        defaultPageSize: 20,
        allowedPageSizes: [20, 50],
      },
    }],
    layout: {
      type: "single-column",
      sections: [{
        id: "section-main",
        componentIds: ["table-1"],
      }],
    },
    components: [{
      id: "table-1",
      kind: "table",
      queryId: "query-1",
      sourceId: "source-1",
      fieldKeys: ["USER_ID"],
    }],
    actions: [{
      id: "create-action",
      kind: "create",
      execution: "local-only",
      targetComponentId: "table-1",
    }],
    safety: {
      dataAccess: "read-only",
      mutationMode: "local-only",
      maxRowsPerQuery: 50,
    },
    createdAt: "2026-07-25T10:00:00.000Z",
    updatedAt: "2026-07-25T10:00:00.000Z",
  };
}

function manifest(skillHash: string) {
  return {
    schemaVersion: 1,
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    displayName: "Ligu Manage",
    runtimeId: "ligu-vue2-element",
    demoUrl: "https://test.example.com/#/techcc-backend-demo",
    queryPreviewPath: "/api/config/datasourceSql/queryPreview",
    skill: {
      path: "techcc/backend-demo/skill",
      sha256: skillHash,
    },
    capabilities: {
      pageTypes: ["crud", "custom"],
      components: ["table", "search-form", "pagination", "dialog-form"],
      sameRepositoryJoin: true,
      crossRepositoryJoin: false,
      supportedJoinTypes: ["inner", "left"],
    },
  };
}

function projectEndpoint(): BackendProjectEndpoint {
  return {
    backendProjectId: "ligu-manage",
    wooMetadataProjectId: "woo-ligu",
    testEndpoint: "https://test.example.com/api",
  };
}

function manifestCacheRecord(
  skillHash: string,
  fetchedAt = "2026-07-25T10:00:00.000Z",
  endpoint = projectEndpoint(),
) {
  const validated = validateBackendRuntimeManifestForEndpoint(endpoint, manifest(skillHash));
  return {
    backendProjectId: endpoint.backendProjectId,
    testEndpoint: endpoint.testEndpoint,
    manifestUrl: validated.manifestUrl,
    skillUrl: validated.skillUrl,
    fetchedAt,
    manifest: validated.manifest,
  };
}

function skillCacheRecord(
  content: string,
  status: "trusted" | "candidate",
  fetchedAt = "2026-07-25T10:00:00.000Z",
  endpoint = projectEndpoint(),
) {
  const skillHash = sha256(content);
  const validated = validateBackendRuntimeManifestForEndpoint(endpoint, manifest(skillHash));
  return {
    backendProjectId: endpoint.backendProjectId,
    testEndpoint: endpoint.testEndpoint,
    sha256: skillHash,
    sourceUrl: validated.skillUrl,
    status,
    content,
    fetchedAt,
  };
}

function response(body: string, contentType: string): Awaited<ReturnType<BackendDemoFetchPort["fetch"]>> {
  return { status: 200, contentType, body };
}

function fetcherFrom(
  responses: Map<string, Awaited<ReturnType<BackendDemoFetchPort["fetch"]>>>,
  requested: string[],
): BackendDemoFetchPort {
  return {
    async fetch(url) {
      requested.push(url);
      const value = responses.get(url);
      if (!value) throw new Error(`unexpected fetch: ${url}`);
      return value;
    },
  };
}

const trustAll: ProjectSkillTrustPort = {
  async isTrusted() {
    return true;
  },
};

test("managed Skill trust requires an enabled matching hash with a project-scoped tag", async () => {
  const contentHash = "a".repeat(64);
  const trust = createManagedSkillTrustPort(async () => [{
    id: "installed-ligu-skill",
    contentHash,
    enabled: true,
    status: "ok",
    tags: ["backend-project:ligu-manage"],
  }]);
  assert.equal(await trust.isTrusted({
    backendProjectId: "ligu-manage",
    sha256: contentHash,
    sourceUrl: "https://test.example.com/api/techcc/backend-demo/skill",
  }), true);
  assert.equal(await trust.isTrusted({
    backendProjectId: "other-backend",
    sha256: contentHash,
    sourceUrl: "https://test.example.com/api/techcc/backend-demo/skill",
  }), false);
});

test("managed Skill trust rejects disabled unhealthy or hash-mismatched records", async () => {
  const contentHash = "a".repeat(64);
  const records = [
    {
      id: "disabled",
      contentHash,
      enabled: false,
      status: "ok",
      tags: ["backend-project:ligu-manage"],
    },
    {
      id: "unhealthy",
      contentHash,
      enabled: true,
      status: "error",
      tags: ["backend-project:ligu-manage"],
    },
    {
      id: "different-content",
      contentHash: "b".repeat(64),
      enabled: true,
      status: "ok",
      tags: ["backend-project:ligu-manage"],
    },
  ];
  const trust = createManagedSkillTrustPort(async () => records);
  assert.equal(await trust.isTrusted({
    backendProjectId: "ligu-manage",
    sha256: contentHash,
    sourceUrl: "https://test.example.com/api/techcc/backend-demo/skill",
  }), false);
});

test("normalizes one project test endpoint without storing query or fragment state", () => {
  assert.deepEqual(normalizeBackendProjectEndpoint({
    backendProjectId: "ligu-manage",
    wooMetadataProjectId: "woo-ligu",
    testEndpoint: "https://test.example.com/api/",
  }), projectEndpoint());
  assert.equal(
    deriveBackendDemoManifestUrl(projectEndpoint()),
    "https://test.example.com/api/techcc/backend-demo/manifest",
  );
});

test("rejects insecure remote endpoints but allows local HTTP development", () => {
  assert.throws(() => normalizeBackendProjectEndpoint({
    ...projectEndpoint(),
    testEndpoint: "http://test.example.com/api",
  }), /HTTPS/i);
  assert.equal(normalizeBackendProjectEndpoint({
    ...projectEndpoint(),
    testEndpoint: "http://localhost:8090/api/",
  }).testEndpoint, "http://localhost:8090/api");
});

test("rejects endpoint credentials query strings and fragments", () => {
  for (const testEndpoint of [
    "https://user:password@test.example.com/api",
    "https://test.example.com/api?token=secret",
    "https://test.example.com/api#session",
  ]) {
    assert.throws(
      () => normalizeBackendProjectEndpoint({ ...projectEndpoint(), testEndpoint }),
      /endpoint/i,
    );
  }
});

test("rejects manifests whose project or demo origin does not match the endpoint", () => {
  const skill = "# Ligu backend page skill";
  assert.throws(
    () => validateBackendRuntimeManifestForEndpoint(projectEndpoint(), {
      ...manifest(sha256(skill)),
      backendProjectId: "other-project",
    }),
    /project/i,
  );
  assert.throws(
    () => validateBackendRuntimeManifestForEndpoint(projectEndpoint(), {
      ...manifest(sha256(skill)),
      demoUrl: "https://evil.example.com/#/techcc-backend-demo",
    }),
    /origin/i,
  );
});

test("rejects a same-origin Demo URL that carries query state", () => {
  const skill = "# Ligu backend page skill";
  assert.throws(
    () => validateBackendRuntimeManifestForEndpoint(projectEndpoint(), {
      ...manifest(sha256(skill)),
      demoUrl: "https://test.example.com/?token=must-not-persist#/techcc-backend-demo",
    }),
    /query/i,
  );
});

test("rejects a Demo hash route that carries sensitive state", () => {
  const skill = "# Ligu backend page skill";
  assert.throws(
    () => validateBackendRuntimeManifestForEndpoint(projectEndpoint(), {
      ...manifest(sha256(skill)),
      demoUrl: "https://test.example.com/#/techcc-backend-demo?token=must-not-persist",
    }),
    /route|hash/i,
  );
});

test("derives exact same-origin manifest Skill and query URLs", () => {
  const skill = "# Ligu backend page skill";
  const resolved = validateBackendRuntimeManifestForEndpoint(
    projectEndpoint(),
    manifest(sha256(skill)),
  );
  assert.equal(resolved.manifestUrl, "https://test.example.com/api/techcc/backend-demo/manifest");
  assert.equal(resolved.skillUrl, "https://test.example.com/api/techcc/backend-demo/skill");
  assert.equal(resolved.queryPreviewUrl, "https://test.example.com/api/config/datasourceSql/queryPreview");
});

test("store persists projects and isolates PageSpec drafts by Tech CC Hub session", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  const filePath = join(directory, "backend-demo.json");
  try {
    const store = new BackendDemoStore(filePath);
    await store.saveProject(projectEndpoint());
    await store.saveDraft({
      sessionId: "session-a",
      status: "draft",
      pageSpec: pageSpec(),
    });

    const reloaded = new BackendDemoStore(filePath);
    assert.deepEqual(await reloaded.getProject("ligu-manage"), projectEndpoint());
    assert.equal((await reloaded.listDrafts("session-a")).length, 1);
    assert.equal((await reloaded.listDrafts("session-b")).length, 0);
    assert.equal((await reloaded.getDraft("session-a", "page-spec-1"))?.pageSpec.title, "用户管理");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store rejects real rows credentials and revision rollback in local drafts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    assert.throws(() => store.saveDraft({
      sessionId: "session-a",
      status: "draft",
      pageSpec: pageSpec(),
      rows: [{ USER_ID: 1 }],
    }), /unrecognized|invalid/i);
    assert.throws(() => store.saveProject({
      ...projectEndpoint(),
      token: "secret",
    }), /unrecognized|invalid/i);

    await store.saveDraft({
      sessionId: "session-a",
      status: "draft",
      pageSpec: { ...pageSpec(), revision: 2 },
    });
    await assert.rejects(() => store.saveDraft({
      sessionId: "session-a",
      status: "draft",
      pageSpec: pageSpec(),
    }), /revision/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store itself rejects unsafe endpoint state without relying on the service", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    assert.throws(() => store.saveProject({
      ...projectEndpoint(),
      testEndpoint: "https://test.example.com/api?token=must-not-persist",
    }), /endpoint/i);
    assert.throws(() => store.saveProject({
      ...projectEndpoint(),
      testEndpoint: "http://test.example.com/api",
    }), /HTTPS/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store writes only normalized schema-owned data", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  const filePath = join(directory, "backend-demo.json");
  try {
    const store = new BackendDemoStore(filePath);
    await store.saveProject(projectEndpoint());
    await store.saveDraft({
      sessionId: "session-a",
      status: "confirmed",
      pageSpec: pageSpec(),
    });
    const persisted = JSON.parse(await readFile(filePath, "utf8")) as Record<string, unknown>;
    assert.equal(persisted.schemaVersion, 1);
    assert.equal(JSON.stringify(persisted).includes("USER_ID\":1"), false);
    assert.equal(JSON.stringify(persisted).includes("secret"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store lists normalized projects and prevents duplicate Woo project ownership", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    assert.deepEqual(await store.listProjects(), [projectEndpoint()]);
    await assert.rejects(() => store.saveProject({
      backendProjectId: "other-backend",
      wooMetadataProjectId: "woo-ligu",
      testEndpoint: "https://other.example.com/api",
    }), /already mapped/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store rejects a changed draft that reuses the same revision", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveDraft({
      sessionId: "session-a",
      status: "draft",
      pageSpec: pageSpec(),
    });
    await assert.rejects(() => store.saveDraft({
      sessionId: "session-a",
      status: "draft",
      pageSpec: { ...pageSpec(), title: "未增加 revision 的修改" },
    }), /newer revision/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store deletes only the requested session draft", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveDraft({ sessionId: "session-a", status: "draft", pageSpec: pageSpec() });
    await store.saveDraft({ sessionId: "session-b", status: "draft", pageSpec: pageSpec() });
    await store.deleteDraft("session-a", "page-spec-1");
    assert.equal(await store.getDraft("session-a", "page-spec-1"), null);
    assert.equal((await store.listDrafts("session-b")).length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store rejects manifest cache records mapped to another project", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  const skill = "# Ligu skill";
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    assert.throws(() => store.saveManifest({
      ...manifestCacheRecord(sha256(skill)),
      backendProjectId: "other-backend",
    }), /project/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store rejects Skill cache content that does not match its hash", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    assert.throws(() => store.saveSkill({
      backendProjectId: "ligu-manage",
      testEndpoint: "https://test.example.com/api",
      sha256: "d".repeat(64),
      sourceUrl: "https://test.example.com/api/techcc/backend-demo/skill",
      status: "trusted",
      content: "# Different content",
      fetchedAt: "2026-07-25T10:00:00.000Z",
    }), /hash/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store validates normalized endpoint and exact manifest and Skill cache URLs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  const skill = "# Endpoint-bound cache";
  try {
    assert.throws(() => backendProjectEndpointSchema.parse({
      ...projectEndpoint(),
      testEndpoint: "https://test.example.com/api/",
    }), /normalized/i);

    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    assert.throws(() => store.saveManifest({
      ...manifestCacheRecord(sha256(skill)),
      manifestUrl: "https://test.example.com/api/other-manifest",
    }), /manifest cache URL/i);
    assert.throws(() => store.saveManifest({
      ...manifestCacheRecord(sha256(skill)),
      skillUrl: "https://test.example.com/api/other-skill",
    }), /Skill URL/i);
    assert.throws(() => store.saveSkill({
      ...skillCacheRecord(skill, "trusted"),
      sourceUrl: "https://test.example.com/outside/skill?token=secret",
    }), /source/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("store deterministically orders multiple project manifest Skill and draft records", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-store-"));
  const firstSkill = "# First skill";
  const secondSkill = "# Second skill";
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject({
      backendProjectId: "z-backend",
      wooMetadataProjectId: "woo-z",
      testEndpoint: "https://z.example.com/api",
    });
    await store.saveProject(projectEndpoint());
    await store.saveManifest(manifestCacheRecord(
      sha256(secondSkill),
      "2026-07-25T11:00:00.000Z",
    ));
    await store.saveManifest(manifestCacheRecord(sha256(firstSkill)));
    await store.saveSkill(skillCacheRecord(
      secondSkill,
      "candidate",
      "2026-07-25T11:00:00.000Z",
    ));
    await store.saveSkill(skillCacheRecord(firstSkill, "trusted"));
    await store.saveDraft({ sessionId: "session-z", status: "draft", pageSpec: pageSpec() });
    await store.saveDraft({ sessionId: "session-a", status: "draft", pageSpec: pageSpec() });

    assert.deepEqual(
      (await store.listProjects()).map((project) => project.backendProjectId),
      ["ligu-manage", "z-backend"],
    );
    assert.equal((await store.getManifest("ligu-manage"))?.manifest.skill.sha256, sha256(secondSkill));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service activates a project Skill only when the existing trust port approves its hash", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Ligu backend page skill";
  const skillHash = sha256(skill);
  const requested: string[] = [];
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: fetcherFrom(new Map([
        [
          "https://test.example.com/api/techcc/backend-demo/manifest",
          response(JSON.stringify(manifest(skillHash)), "application/json"),
        ],
        [
          "https://test.example.com/api/techcc/backend-demo/skill",
          response(skill, "text/markdown; charset=utf-8"),
        ],
      ]), requested),
      skillTrust: trustAll,
    });
    await service.saveProject(projectEndpoint());
    const runtime = await service.refreshRuntime("ligu-manage");

    assert.equal(runtime.source, "remote");
    assert.equal(runtime.skill.status, "trusted");
    assert.equal(runtime.skill.content, skill);
    assert.deepEqual(requested, [
      "https://test.example.com/api/techcc/backend-demo/manifest",
      "https://test.example.com/api/techcc/backend-demo/skill",
    ]);
    assert.equal((await store.getTrustedSkill("ligu-manage"))?.sha256, skillHash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service accepts the Ligu success envelope around a valid runtime manifest", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Wrapped Ligu backend page skill";
  const skillHash = sha256(skill);
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: fetcherFrom(new Map([
        [
          "https://test.example.com/api/techcc/backend-demo/manifest",
          response(JSON.stringify({ code: 0, data: manifest(skillHash) }), "application/json"),
        ],
        [
          "https://test.example.com/api/techcc/backend-demo/skill",
          response(skill, "text/markdown; charset=utf-8"),
        ],
      ]), []),
      skillTrust: trustAll,
    });
    await service.saveProject(projectEndpoint());

    const runtime = await service.refreshRuntime("ligu-manage");

    assert.equal(runtime.manifest.runtimeId, "ligu-vue2-element");
    assert.equal(runtime.skill.status, "trusted");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service rejects refresh for an unconfigured backend project", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  try {
    const service = new BackendDemoProjectService({
      store: new BackendDemoStore(join(directory, "backend-demo.json")),
      fetcher: { async fetch() { throw new Error("must not fetch"); } },
      skillTrust: trustAll,
    });
    await assert.rejects(() => service.refreshRuntime("missing-project"), /not configured/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service rejects unsuccessful manifest responses", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    const service = new BackendDemoProjectService({
      store,
      fetcher: { async fetch() { return { status: 503, body: "offline" }; } },
      skillTrust: trustAll,
    });
    await assert.rejects(() => service.refreshRuntime("ligu-manage"), /HTTP 503/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service rejects empty and oversized manifest responses", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    for (const body of ["", "x".repeat(128 * 1024 + 1)]) {
      const service = new BackendDemoProjectService({
        store,
        fetcher: { async fetch() { return response(body, "application/json"); } },
        skillTrust: trustAll,
      });
      await assert.rejects(() => service.refreshRuntime("ligu-manage"), /body size/i);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service rejects invalid manifest content type and JSON", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    const wrongType = new BackendDemoProjectService({
      store,
      fetcher: { async fetch() { return response("{}", "text/html"); } },
      skillTrust: trustAll,
    });
    await assert.rejects(() => wrongType.refreshRuntime("ligu-manage"), /content type/i);
    const invalidJson = new BackendDemoProjectService({
      store,
      fetcher: { async fetch() { return response("{not-json", "application/json"); } },
      skillTrust: trustAll,
    });
    await assert.rejects(() => invalidJson.refreshRuntime("ligu-manage"), /valid JSON/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service quarantines an unknown Skill without exposing its content to the Agent", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Remote unreviewed instructions";
  const skillHash = sha256(skill);
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: fetcherFrom(new Map([
        [
          "https://test.example.com/api/techcc/backend-demo/manifest",
          response(JSON.stringify(manifest(skillHash)), "application/json"),
        ],
        [
          "https://test.example.com/api/techcc/backend-demo/skill",
          response(skill, "text/plain"),
        ],
      ]), []),
      skillTrust: { async isTrusted() { return false; } },
    });
    await service.saveProject(projectEndpoint());
    const runtime = await service.refreshRuntime("ligu-manage");

    assert.equal(runtime.skill.status, "candidate");
    assert.equal("content" in runtime.skill, false);
    assert.equal(await store.getTrustedSkill("ligu-manage"), null);
    assert.equal((await store.getSkillCandidate("ligu-manage", skillHash))?.content, skill);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service quarantines a Skill when the trust adapter is unavailable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Trust service unavailable";
  const skillHash = sha256(skill);
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: fetcherFrom(new Map([
        [
          "https://test.example.com/api/techcc/backend-demo/manifest",
          response(JSON.stringify(manifest(skillHash)), "application/json"),
        ],
        [
          "https://test.example.com/api/techcc/backend-demo/skill",
          response(skill, "text/markdown"),
        ],
      ]), []),
      skillTrust: { async isTrusted() { throw new Error("trust DB unavailable"); } },
    });
    await service.saveProject(projectEndpoint());
    const runtime = await service.refreshRuntime("ligu-manage");
    assert.equal(runtime.skill.status, "candidate");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service never downgrades a matching trusted cache when trust lookup is temporarily unavailable", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Already trusted Ligu skill";
  const skillHash = sha256(skill);
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    await store.saveManifest(manifestCacheRecord(skillHash));
    await store.saveSkill(skillCacheRecord(skill, "trusted"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: fetcherFrom(new Map([
        [
          "https://test.example.com/api/techcc/backend-demo/manifest",
          response(JSON.stringify(manifest(skillHash)), "application/json"),
        ],
        [
          "https://test.example.com/api/techcc/backend-demo/skill",
          response(skill, "text/markdown"),
        ],
      ]), []),
      skillTrust: { async isTrusted() { throw new Error("trust DB unavailable"); } },
    });
    const runtime = await service.refreshRuntime("ligu-manage");
    assert.equal(runtime.source, "remote");
    assert.equal(runtime.skill.status, "candidate");
    assert.equal((await store.getTrustedSkill("ligu-manage"))?.sha256, skillHash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service does not hide a Skill hash mismatch behind an older trusted cache", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const cachedSkill = "# Cached trusted skill";
  const cachedHash = sha256(cachedSkill);
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    await store.saveManifest(manifestCacheRecord(cachedHash));
    await store.saveSkill(skillCacheRecord(cachedSkill, "trusted"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: fetcherFrom(new Map([
        [
          "https://test.example.com/api/techcc/backend-demo/manifest",
          response(JSON.stringify(manifest("f".repeat(64))), "application/json"),
        ],
        [
          "https://test.example.com/api/techcc/backend-demo/skill",
          response("# Tampered remote skill", "text/markdown"),
        ],
      ]), []),
      skillTrust: trustAll,
    });
    await assert.rejects(() => service.refreshRuntime("ligu-manage"), /hash/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service reports a new untrusted Skill candidate instead of silently using an older cache", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const cachedSkill = "# Cached trusted skill";
  const remoteSkill = "# New unreviewed skill";
  const cachedHash = sha256(cachedSkill);
  const remoteHash = sha256(remoteSkill);
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    await store.saveManifest(manifestCacheRecord(cachedHash));
    await store.saveSkill(skillCacheRecord(cachedSkill, "trusted"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: fetcherFrom(new Map([
        [
          "https://test.example.com/api/techcc/backend-demo/manifest",
          response(JSON.stringify(manifest(remoteHash)), "application/json"),
        ],
        [
          "https://test.example.com/api/techcc/backend-demo/skill",
          response(remoteSkill, "text/markdown"),
        ],
      ]), []),
      skillTrust: { async isTrusted() { return false; } },
    });
    const runtime = await service.refreshRuntime("ligu-manage");
    assert.equal(runtime.source, "remote");
    assert.equal(runtime.skill.status, "candidate");
    assert.equal(runtime.skill.sha256, remoteHash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service rejects Skill hash and content-type mismatches", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Ligu backend page skill";
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    const hashMismatch = new BackendDemoProjectService({
      store,
      fetcher: fetcherFrom(new Map([
        [
          "https://test.example.com/api/techcc/backend-demo/manifest",
          response(JSON.stringify(manifest("f".repeat(64))), "application/json"),
        ],
        [
          "https://test.example.com/api/techcc/backend-demo/skill",
          response(skill, "text/markdown"),
        ],
      ]), []),
      skillTrust: trustAll,
    });
    await hashMismatch.saveProject(projectEndpoint());
    await assert.rejects(() => hashMismatch.refreshRuntime("ligu-manage"), /hash/i);

    const wrongContentType = new BackendDemoProjectService({
      store,
      fetcher: fetcherFrom(new Map([
        [
          "https://test.example.com/api/techcc/backend-demo/manifest",
          response(JSON.stringify(manifest(sha256(skill))), "application/json"),
        ],
        [
          "https://test.example.com/api/techcc/backend-demo/skill",
          response(skill, "text/html"),
        ],
      ]), []),
      skillTrust: trustAll,
    });
    await assert.rejects(() => wrongContentType.refreshRuntime("ligu-manage"), /content type/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service falls back to the last trusted project-scoped cache when refresh fails", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Ligu backend page skill";
  const skillHash = sha256(skill);
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    await store.saveManifest(manifestCacheRecord(skillHash));
    await store.saveSkill(skillCacheRecord(skill, "trusted"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: { async fetch() { throw new Error("network offline"); } },
      skillTrust: trustAll,
    });
    const runtime = await service.refreshRuntime("ligu-manage");
    assert.equal(runtime.source, "cache");
    assert.equal(runtime.skill.status, "trusted");
    assert.equal(runtime.skill.content, skill);

    const unavailable = new BackendDemoProjectService({
      store,
      fetcher: { async fetch() { return { status: 503, body: "temporarily unavailable" }; } },
      skillTrust: trustAll,
    });
    assert.equal((await unavailable.refreshRuntime("ligu-manage")).source, "cache");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service does not use cache for an authorization failure", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Trusted cached skill";
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    await store.saveManifest(manifestCacheRecord(sha256(skill)));
    await store.saveSkill(skillCacheRecord(skill, "trusted"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: { async fetch() { return { status: 403, body: "forbidden" }; } },
      skillTrust: trustAll,
    });
    await assert.rejects(() => service.refreshRuntime("ligu-manage"), /HTTP 403/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service cannot fall back from a trusted Skill without its matching manifest", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Trusted but incomplete cache";
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    await store.saveSkill(skillCacheRecord(skill, "trusted"));
    const service = new BackendDemoProjectService({
      store,
      fetcher: { async fetch() { throw new Error("network offline"); } },
      skillTrust: trustAll,
    });
    await assert.rejects(() => service.refreshRuntime("ligu-manage"), /network offline/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("service never reuses trusted cache from a previous test endpoint path", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  const skill = "# Endpoint-bound skill";
  const skillHash = sha256(skill);
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    await store.saveProject(projectEndpoint());
    await store.saveManifest(manifestCacheRecord(skillHash));
    await store.saveSkill(skillCacheRecord(skill, "trusted"));
    await store.saveProject({
      ...projectEndpoint(),
      testEndpoint: "https://test.example.com/api-v2",
    });
    const service = new BackendDemoProjectService({
      store,
      fetcher: { async fetch() { throw new Error("network offline"); } },
      skillTrust: trustAll,
    });
    await assert.rejects(() => service.refreshRuntime("ligu-manage"), /network offline/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("trusted Skill cache never crosses backend project boundaries", async () => {
  const directory = await mkdtemp(join(tmpdir(), "techcc-backend-demo-service-"));
  try {
    const store = new BackendDemoStore(join(directory, "backend-demo.json"));
    const otherSkill = "# Other project";
    await store.saveSkill({
      backendProjectId: "other-backend",
      testEndpoint: "https://other.example.com/api",
      sha256: sha256(otherSkill),
      sourceUrl: "https://other.example.com/api/techcc/backend-demo/skill",
      status: "trusted",
      content: otherSkill,
      fetchedAt: "2026-07-25T10:00:00.000Z",
    });
    assert.equal(await store.getTrustedSkill("ligu-manage"), null);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
