import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import type { BackendDemoSurfacePort } from "../../src/electron/libs/backend-demo/backend-demo-controller.js";
import {
  BACKEND_DEMO_LIFECYCLE_CANCELLED,
  createAuthenticatedBackendDemoFetchPort,
  createBackendDemoMainRuntime,
  createManagedSkillTrustSnapshotLoader,
  type BackendDemoMainIpcEventLike,
  type BackendDemoMainIpcPort,
} from "../../src/electron/libs/backend-demo/backend-demo-main-runtime.js";
import {
  backendPageSpecSchema,
  runtimeManifestSchema,
  type BackendPageSpec,
} from "../../src/shared/backend-demo.js";

const mainSource = readFileSync("src/electron/main.ts", "utf8");

function manifestFixture() {
  return runtimeManifestSchema.parse({
    schemaVersion: 1,
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    displayName: "Ligu Manage",
    runtimeId: "ligu-vue2-element",
    demoUrl: "https://ligumanagetest.example.com/#/techcc-backend-demo",
    queryPreviewPath: "/api/config/datasourceSql/queryPreview",
    skill: {
      path: "techcc/backend-demo/skill",
      sha256: "b".repeat(64),
    },
    capabilities: {
      pageTypes: ["crud"],
      components: ["table"],
      sameRepositoryJoin: false,
      crossRepositoryJoin: false,
      supportedJoinTypes: [],
    },
  });
}

function pageSpecFixture(): BackendPageSpec {
  return backendPageSpecSchema.parse({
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
      sections: [{ id: "section-main", componentIds: ["table-1"] }],
    },
    components: [{
      id: "table-1",
      kind: "table",
      queryId: "query-1",
      sourceId: "source-1",
      fieldKeys: ["USER_ID"],
    }],
    actions: [{
      id: "query-action",
      kind: "query",
      execution: "read-only",
      targetComponentId: "table-1",
    }],
    safety: {
      dataAccess: "read-only",
      mutationMode: "local-only",
      maxRowsPerQuery: 200,
    },
    createdAt: "2026-07-25T10:00:00.000Z",
    updatedAt: "2026-07-25T10:00:00.000Z",
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

class FakeSurface implements BackendDemoSurfacePort {
  openCount = 0;
  closeCount = 0;
  setBoundsCount = 0;
  hideCount = 0;
  showCount = 0;
  openState = false;
  openImpl: BackendDemoSurfacePort["open"] | null = null;
  lastOpenInput: Parameters<BackendDemoSurfacePort["open"]>[0] | null = null;

  async open(input: Parameters<BackendDemoSurfacePort["open"]>[0]) {
    this.openCount += 1;
    this.openState = true;
    this.lastOpenInput = input;
    if (this.openImpl) return await this.openImpl(input);
    return {
      ok: true as const,
      techCcSessionId: input.techCcSessionId,
      backendProjectId: input.manifest.backendProjectId,
      runtimeId: input.manifest.runtimeId,
    };
  }

  setBounds(): boolean {
    this.setBoundsCount += 1;
    return this.openState;
  }

  hide(): boolean {
    this.hideCount += 1;
    return this.openState;
  }

  show(): boolean {
    this.showCount += 1;
    return this.openState;
  }

  close(): boolean {
    this.closeCount += 1;
    const wasOpen = this.openState;
    this.openState = false;
    return wasOpen;
  }

  isOpen(): boolean {
    return this.openState;
  }
}

class FakeIpc implements BackendDemoMainIpcPort {
  readonly handlers = new Map<string, (
    event: BackendDemoMainIpcEventLike,
    input: unknown,
  ) => unknown>();

  handle(
    channel: string,
    handler: (event: BackendDemoMainIpcEventLike, input: unknown) => unknown,
  ): void {
    if (this.handlers.has(channel)) throw new Error(`duplicate ${channel}`);
    this.handlers.set(channel, handler);
  }

  removeHandler(channel: string): void {
    this.handlers.delete(channel);
  }
}

const rendererWebContents = {
  mainFrame: { processId: 7, routingId: 41 },
};

const authorizedEvent = {
  sender: rendererWebContents,
  senderFrame: rendererWebContents.mainFrame,
};

function openInput(
  techCcSessionId = "tech-session-1",
  controlSessionId = techCcSessionId,
) {
  return {
    techCcSessionId,
    controlSessionId,
    backendProjectId: "ligu-manage",
    pageSpec: pageSpecFixture(),
    bounds: { x: 10, y: 20, width: 900, height: 600 },
  };
}

function createRuntimeHarness(input?: {
  ipc?: FakeIpc;
  surface?: FakeSurface;
  refreshRuntime?: () => Promise<{
    source: "remote";
    manifest: ReturnType<typeof manifestFixture>;
    skill: { status: "trusted"; sha256: string; content: string };
  }>;
  beforePresent?: () => void | Promise<void>;
}) {
  const ipc = input?.ipc ?? new FakeIpc();
  const surface = input?.surface ?? new FakeSurface();
  const bridgeHost = {
    bootstrap: async () => ({ sessionId: "bridge-1", pageSpec: pageSpecFixture() }),
    reportEvent: async () => undefined,
    queryPreview: async () => ({ queryId: "query-1" }),
  };
  const runtime = createBackendDemoMainRuntime({
    ipcMain: ipc,
    rendererWebContents,
    surface,
    bridgeHost,
    runtimeResolver: {
      refreshRuntime: input?.refreshRuntime ?? (async () => ({
        source: "remote" as const,
        manifest: manifestFixture(),
        skill: { status: "trusted" as const, sha256: "b".repeat(64), content: "# Skill" },
      })),
    },
    beforePresent: input?.beforePresent ?? (() => undefined),
    listProjects: async () => [{ backendProjectId: "ligu-manage" }],
    saveProject: async (project) => project,
  });
  return { ipc, runtime, surface };
}

test("authenticated fetch adapter executes through the selected Electron session with cookies", async () => {
  const calls: unknown[] = [];
  const fetcher = createAuthenticatedBackendDemoFetchPort({
    async fetch(url, init) {
      calls.push({ url, init });
      return {
        status: 200,
        headers: { get: (name: string) => name === "content-type" ? "application/json" : null },
        text: async () => "{\"ok\":true}",
      };
    },
  });

  const response = await fetcher.fetch("https://test.example.com/manifest");

  assert.deepEqual(calls, [{
    url: "https://test.example.com/manifest",
    init: { method: "GET", credentials: "include", cache: "no-store" },
  }]);
  assert.deepEqual(response, {
    status: 200,
    contentType: "application/json",
    body: "{\"ok\":true}",
  });
});

test("main runtime reuses the latest Browser Workbench bounds when a Demo opens", async () => {
  const { ipc, runtime, surface } = createRuntimeHarness();
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const workbenchBounds = { x: 620, y: 88, width: 980, height: 760 };

  assert.equal(runtime.setActiveBounds(workbenchBounds), false);
  await open(authorizedEvent as never, {
    ...openInput(),
    bounds: { x: 0, y: 0, width: 1, height: 1 },
  });

  assert.deepEqual(surface.lastOpenInput?.bounds, workbenchBounds);
  runtime.dispose();
});

test("managed Skill snapshot loader joins project tags without weakening hash or status fields", async () => {
  const load = createManagedSkillTrustSnapshotLoader(
    () => [{ id: "skill-1", content_hash: "abc", enabled: true, status: "ok" }],
    () => ({ "skill-1": ["backend-project:ligu-manage"] }),
  );

  assert.deepEqual(await load(), [{
    id: "skill-1",
    contentHash: "abc",
    enabled: true,
    status: "ok",
    tags: ["backend-project:ligu-manage"],
  }]);
});

test("authenticated fetch adapter omits an absent response content type", async () => {
  const fetcher = createAuthenticatedBackendDemoFetchPort({
    async fetch() {
      return {
        status: 204,
        headers: { get: () => null },
        text: async () => "",
      };
    },
  });

  assert.deepEqual(await fetcher.fetch("https://test.example.com/empty"), {
    status: 204,
    contentType: undefined,
    body: "",
  });
});

test("managed Skill snapshot loader defaults missing project tags to an empty list", async () => {
  const load = createManagedSkillTrustSnapshotLoader(
    () => [{ id: "skill-2", content_hash: null, enabled: false, status: "error" }],
    () => ({}),
  );

  assert.deepEqual(await load(), [{
    id: "skill-2",
    contentHash: null,
    enabled: false,
    status: "error",
    tags: [],
  }]);
});

test("main runtime executes sender and main-frame authorization and removes every handler on dispose", async () => {
  const { ipc, runtime, surface } = createRuntimeHarness();
  const list = ipc.handlers.get("backend-demo-project:list")!;
  const hide = ipc.handlers.get("backend-demo-control:hide")!;

  await assert.rejects(async () => await list({
    sender: {},
    senderFrame: rendererWebContents.mainFrame,
  } as never, undefined));
  await assert.rejects(async () => await hide({
    sender: rendererWebContents,
    senderFrame: { processId: 7, routingId: 99 },
  } as never, { techCcSessionId: "tech-session-1" }));
  await assert.rejects(async () => await list({
    sender: rendererWebContents,
    senderFrame: { processId: 8, routingId: 41 },
  } as never, undefined));
  await assert.rejects(async () => await hide({
    sender: rendererWebContents,
    senderFrame: { processId: 8, routingId: 41 },
  } as never, { techCcSessionId: "tech-session-1" }));
  assert.deepEqual(await list(authorizedEvent as never, undefined), [{ backendProjectId: "ligu-manage" }]);
  assert.equal(ipc.handlers.size, 10);

  runtime.dispose();

  assert.equal(ipc.handlers.size, 0);
  assert.equal(surface.closeCount, 1);
});

test("main runtime delegates all narrow Bridge channels to the active Demo host", async () => {
  const { ipc, runtime } = createRuntimeHarness();
  const bootstrap = ipc.handlers.get("backend-demo:bootstrap")!;
  const reportEvent = ipc.handlers.get("backend-demo:report-event")!;
  const query = ipc.handlers.get("backend-demo:query")!;

  const result = await bootstrap(authorizedEvent as never, {});
  await reportEvent(authorizedEvent as never, { type: "ready" });
  assert.deepEqual(await query(authorizedEvent as never, {}), { queryId: "query-1" });

  assert.deepEqual(result, { sessionId: "bridge-1", pageSpec: pageSpecFixture() });
  runtime.dispose();
});

test("main runtime forwards authorized project saves and successful Demo lifecycle controls", async () => {
  const { ipc, runtime, surface } = createRuntimeHarness();
  const save = ipc.handlers.get("backend-demo-project:save")!;
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const setBounds = ipc.handlers.get("backend-demo-control:set-bounds")!;
  const hide = ipc.handlers.get("backend-demo-control:hide")!;
  const show = ipc.handlers.get("backend-demo-control:show")!;
  const close = ipc.handlers.get("backend-demo-control:close")!;

  assert.deepEqual(
    await save(authorizedEvent as never, { backendProjectId: "ligu-manage" }),
    { backendProjectId: "ligu-manage" },
  );
  await open(authorizedEvent as never, openInput());
  assert.equal(await setBounds(authorizedEvent as never, {
    techCcSessionId: "tech-session-1",
    bounds: { x: 20, y: 30, width: 800, height: 500 },
  }), true);
  assert.equal(await hide(authorizedEvent as never, {
    techCcSessionId: "tech-session-1",
  }), true);
  assert.equal(await show(authorizedEvent as never, {
    techCcSessionId: "tech-session-1",
  }), true);
  assert.equal(runtime.hideForOtherSurface(), true);
  assert.equal(runtime.closeForWindowLifecycle(), true);
  assert.equal(surface.openState, false);

  await open(authorizedEvent as never, openInput());
  assert.equal(await close(authorizedEvent as never, {
    techCcSessionId: "tech-session-1",
  }), true);
  await assert.rejects(
    async () => await show(authorizedEvent as never, { techCcSessionId: "tech-session-1" }),
    /not active/,
  );
  runtime.dispose();
  runtime.dispose();
});

test("main runtime rebinds a generated PageSpec to the refreshed runtime before injection", async () => {
  const refreshedManifest = runtimeManifestSchema.parse({
    ...manifestFixture(),
    runtimeId: "ligu-vue2-element-v2",
  });
  const { ipc, runtime, surface } = createRuntimeHarness({
    refreshRuntime: async () => ({
      source: "remote",
      manifest: refreshedManifest,
      skill: { status: "trusted", sha256: "b".repeat(64), content: "# Skill" },
    }),
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;

  await open(authorizedEvent as never, openInput());

  assert.equal(surface.lastOpenInput?.manifest.runtimeId, "ligu-vue2-element-v2");
  assert.equal(surface.lastOpenInput?.pageSpec.project.runtimeId, "ligu-vue2-element-v2");
  runtime.dispose();
});

test("main runtime drops stale optional template components not declared by the refreshed runtime", async () => {
  const stalePageSpec = backendPageSpecSchema.parse({
    ...pageSpecFixture(),
    layout: {
      type: "single-column",
      sections: [{ id: "section-main", componentIds: ["search-main", "table-1"] }],
    },
    components: [
      {
        id: "search-main",
        kind: "search-form",
        queryId: "query-1",
        sourceId: "source-1",
        fieldKeys: ["USER_ID"],
      },
      ...pageSpecFixture().components,
    ],
  });
  const { ipc, runtime, surface } = createRuntimeHarness();
  const open = ipc.handlers.get("backend-demo-control:open")!;

  await open(authorizedEvent as never, {
    ...openInput(),
    pageSpec: stalePageSpec,
  });

  assert.deepEqual(surface.lastOpenInput?.pageSpec.components.map((component) => component.kind), ["table"]);
  assert.deepEqual(surface.lastOpenInput?.pageSpec.layout.sections[0]?.componentIds, ["table-1"]);
  runtime.dispose();
});

test("main runtime adapts a protocol-only table to the refreshed configuration template runtime", async () => {
  const configurationTemplateManifest = runtimeManifestSchema.parse({
    ...manifestFixture(),
    capabilities: {
      ...manifestFixture().capabilities,
      components: ["configuration-template"],
    },
  });
  const { ipc, runtime, surface } = createRuntimeHarness({
    refreshRuntime: async () => ({
      source: "remote",
      manifest: configurationTemplateManifest,
      skill: { status: "trusted", sha256: "b".repeat(64), content: "# Skill" },
    }),
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;

  await open(authorizedEvent as never, openInput());

  assert.deepEqual(
    surface.lastOpenInput?.pageSpec.components.map((component) => component.kind),
    ["configuration-template"],
  );
  runtime.dispose();
});

test("main runtime still rejects unsupported non-template components", async () => {
  const unsupportedPageSpec = backendPageSpecSchema.parse({
    ...pageSpecFixture(),
    components: pageSpecFixture().components.map((component) => ({
      ...component,
      kind: "metric-card",
    })),
  });
  const { ipc, runtime } = createRuntimeHarness();
  const open = ipc.handlers.get("backend-demo-control:open")!;

  await assert.rejects(
    async () => await open(authorizedEvent as never, {
      ...openInput(),
      pageSpec: unsupportedPageSpec,
    }),
    /not declared by the runtime/,
  );
  runtime.dispose();
});

test("main runtime rejects a second open while the first runtime refresh is pending", async () => {
  const refresh = deferred<{
    source: "remote";
    manifest: ReturnType<typeof manifestFixture>;
    skill: { status: "trusted"; sha256: string; content: string };
  }>();
  const { ipc, runtime } = createRuntimeHarness({
    refreshRuntime: async () => await refresh.promise,
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const first = Promise.resolve(open(authorizedEvent as never, openInput()));

  await assert.rejects(
    async () => await open(authorizedEvent as never, openInput()),
    /already in progress/,
  );
  refresh.resolve({
    source: "remote",
    manifest: manifestFixture(),
    skill: { status: "trusted", sha256: "b".repeat(64), content: "# Skill" },
  });
  await first;
  runtime.dispose();
});

test("owning renderer close cancels a pending open and immediately releases the Demo slot", async () => {
  const firstRefresh = deferred<{
    source: "remote";
    manifest: ReturnType<typeof manifestFixture>;
    skill: { status: "trusted"; sha256: string; content: string };
  }>();
  let refreshCount = 0;
  const resolution = {
    source: "remote" as const,
    manifest: manifestFixture(),
    skill: { status: "trusted" as const, sha256: "b".repeat(64), content: "# Skill" },
  };
  const { ipc, runtime, surface } = createRuntimeHarness({
    refreshRuntime: async () => {
      refreshCount += 1;
      return refreshCount === 1 ? await firstRefresh.promise : resolution;
    },
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const close = ipc.handlers.get("backend-demo-control:close")!;
  const openingA = Promise.resolve(open(
    authorizedEvent as never,
    openInput("tech-session-1", "card-a"),
  ));
  await Promise.resolve();

  assert.equal(await close(authorizedEvent as never, {
    techCcSessionId: "tech-session-1",
    controlSessionId: "card-a",
  }), true);
  await open(authorizedEvent as never, openInput("tech-session-1", "card-b"));
  assert.equal(surface.openCount, 1);
  assert.equal(surface.lastOpenInput?.techCcSessionId, "tech-session-1");

  firstRefresh.resolve(resolution);
  await assert.rejects(openingA, (error: unknown) => (
    error instanceof Error && error.message === BACKEND_DEMO_LIFECYCLE_CANCELLED
  ));
  assert.equal(surface.openCount, 1);
  runtime.dispose();
});

test("cancelling a replacement during refresh preserves the active Demo owner", async () => {
  const replacementRefresh = deferred<{
    source: "remote";
    manifest: ReturnType<typeof manifestFixture>;
    skill: { status: "trusted"; sha256: string; content: string };
  }>();
  const resolution = {
    source: "remote" as const,
    manifest: manifestFixture(),
    skill: { status: "trusted" as const, sha256: "b".repeat(64), content: "# Skill" },
  };
  let refreshCount = 0;
  const { ipc, runtime, surface } = createRuntimeHarness({
    refreshRuntime: async () => {
      refreshCount += 1;
      return refreshCount === 1 ? resolution : await replacementRefresh.promise;
    },
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const setBounds = ipc.handlers.get("backend-demo-control:set-bounds")!;
  const hide = ipc.handlers.get("backend-demo-control:hide")!;
  const show = ipc.handlers.get("backend-demo-control:show")!;
  const close = ipc.handlers.get("backend-demo-control:close")!;
  const ownerA = { techCcSessionId: "tech-session-1", controlSessionId: "card-a" };
  const ownerB = { techCcSessionId: "tech-session-1", controlSessionId: "card-b" };

  await open(authorizedEvent as never, openInput(ownerA.techCcSessionId, ownerA.controlSessionId));
  const openingB = Promise.resolve(open(
    authorizedEvent as never,
    openInput(ownerB.techCcSessionId, ownerB.controlSessionId),
  ));
  await Promise.resolve();
  const closeCountBeforeCancel = surface.closeCount;

  assert.equal(await close(authorizedEvent as never, ownerB), true);
  assert.equal(surface.closeCount, closeCountBeforeCancel);
  assert.equal(await setBounds(authorizedEvent as never, {
    ...ownerA,
    bounds: { x: 30, y: 40, width: 700, height: 400 },
  }), true);
  assert.equal(await hide(authorizedEvent as never, ownerA), true);
  assert.equal(await show(authorizedEvent as never, ownerA), true);

  replacementRefresh.resolve(resolution);
  await assert.rejects(openingB, (error: unknown) => (
    error instanceof Error && error.message === BACKEND_DEMO_LIFECYCLE_CANCELLED
  ));
  assert.equal(await close(authorizedEvent as never, ownerA), true);
  runtime.dispose();
});

test("failed replacement surface load clears the stale active owner and permits recovery", async () => {
  const surface = new FakeSurface();
  const { ipc, runtime } = createRuntimeHarness({ surface });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const hide = ipc.handlers.get("backend-demo-control:hide")!;
  const ownerA = { techCcSessionId: "tech-session-1", controlSessionId: "card-a" };

  await open(authorizedEvent as never, openInput(ownerA.techCcSessionId, ownerA.controlSessionId));
  surface.openImpl = async () => {
    surface.openState = false;
    throw new Error("replacement load failed");
  };
  await assert.rejects(
    async () => await open(
      authorizedEvent as never,
      openInput("tech-session-1", "card-b"),
    ),
    /replacement load failed/,
  );
  await assert.rejects(
    async () => await hide(authorizedEvent as never, ownerA),
    /not active/,
  );

  surface.openImpl = null;
  await open(
    authorizedEvent as never,
    openInput("tech-session-1", "card-c"),
  );
  assert.equal(surface.openState, true);
  runtime.dispose();
});

test("main runtime preserves a normal refresh failure when lifecycle remains current", async () => {
  const expected = new Error("manifest unavailable");
  const { ipc, runtime } = createRuntimeHarness({
    refreshRuntime: async () => { throw expected; },
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;

  await assert.rejects(
    async () => await open(authorizedEvent as never, openInput()),
    (error: unknown) => error === expected,
  );
  runtime.dispose();
});

test("main runtime atomically rolls back every partial registration without removing the conflicting handler", () => {
  const channels = [
    "backend-demo:bootstrap",
    "backend-demo:query",
    "backend-demo:report-event",
    "backend-demo-control:open",
    "backend-demo-control:set-bounds",
    "backend-demo-control:hide",
    "backend-demo-control:show",
    "backend-demo-control:close",
    "backend-demo-project:list",
    "backend-demo-project:save",
  ];

  for (const channel of channels) {
    const ipc = new FakeIpc();
    const existing = () => `existing:${channel}`;
    ipc.handlers.set(channel, existing);

    assert.throws(
      () => createRuntimeHarness({ ipc }),
      new RegExp(`duplicate ${channel}`),
      channel,
    );
    assert.equal(ipc.handlers.size, 1, channel);
    assert.equal(ipc.handlers.get(channel), existing, channel);
  }
});

test("renderer lifecycle cancels an open waiting for runtime refresh before it can present", async () => {
  const refresh = deferred<{
    source: "remote";
    manifest: ReturnType<typeof manifestFixture>;
    skill: { status: "trusted"; sha256: string; content: string };
  }>();
  let presentCount = 0;
  const { ipc, runtime, surface } = createRuntimeHarness({
    refreshRuntime: async () => await refresh.promise,
    beforePresent: () => { presentCount += 1; },
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const opening = Promise.resolve(open(authorizedEvent as never, openInput()));
  await Promise.resolve();

  runtime.closeForWindowLifecycle();
  refresh.resolve({
    source: "remote",
    manifest: manifestFixture(),
    skill: { status: "trusted", sha256: "b".repeat(64), content: "# Skill" },
  });

  await assert.rejects(opening, (error: unknown) => (
    error instanceof Error && error.message === BACKEND_DEMO_LIFECYCLE_CANCELLED
  ));
  assert.equal(presentCount, 0);
  assert.equal(surface.openCount, 0);
  runtime.dispose();
});

test("renderer lifecycle closes and cancels a Demo whose surface open is still pending", async () => {
  const pendingSurface = deferred<Awaited<ReturnType<BackendDemoSurfacePort["open"]>>>();
  const surface = new FakeSurface();
  surface.openImpl = async () => await pendingSurface.promise;
  let presentCount = 0;
  const { ipc, runtime } = createRuntimeHarness({
    surface,
    beforePresent: () => { presentCount += 1; },
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const opening = Promise.resolve(open(authorizedEvent as never, openInput()));
  while (surface.openCount === 0) await Promise.resolve();

  runtime.closeForWindowLifecycle();
  pendingSurface.resolve({
    ok: true,
    techCcSessionId: "tech-session-1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });

  await assert.rejects(opening, (error: unknown) => (
    error instanceof Error && error.message === BACKEND_DEMO_LIFECYCLE_CANCELLED
  ));
  assert.equal(presentCount, 1);
  assert.equal(surface.openState, false);
  assert.ok(surface.closeCount >= 1);
  runtime.dispose();
});

test("another surface cancels an open waiting for runtime refresh before it can present", async () => {
  const refresh = deferred<{
    source: "remote";
    manifest: ReturnType<typeof manifestFixture>;
    skill: { status: "trusted"; sha256: string; content: string };
  }>();
  let presentCount = 0;
  const { ipc, runtime, surface } = createRuntimeHarness({
    refreshRuntime: async () => await refresh.promise,
    beforePresent: () => { presentCount += 1; },
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const opening = Promise.resolve(open(authorizedEvent as never, openInput()));
  await Promise.resolve();

  assert.equal(runtime.hideForOtherSurface(), true);
  refresh.resolve({
    source: "remote",
    manifest: manifestFixture(),
    skill: { status: "trusted", sha256: "b".repeat(64), content: "# Skill" },
  });

  await assert.rejects(opening, (error: unknown) => (
    error instanceof Error && error.message === BACKEND_DEMO_LIFECYCLE_CANCELLED
  ));
  assert.equal(presentCount, 0);
  assert.equal(surface.openCount, 0);
  runtime.dispose();
});

test("another surface closes and cancels a Demo whose surface open is still pending", async () => {
  const pendingSurface = deferred<Awaited<ReturnType<BackendDemoSurfacePort["open"]>>>();
  const surface = new FakeSurface();
  surface.openImpl = async () => await pendingSurface.promise;
  const { ipc, runtime } = createRuntimeHarness({ surface });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const opening = Promise.resolve(open(authorizedEvent as never, openInput()));
  while (surface.openCount === 0) await Promise.resolve();

  assert.equal(runtime.hideForOtherSurface(), true);
  pendingSurface.resolve({
    ok: true,
    techCcSessionId: "tech-session-1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });

  await assert.rejects(opening, (error: unknown) => (
    error instanceof Error && error.message === BACKEND_DEMO_LIFECYCLE_CANCELLED
  ));
  assert.equal(surface.openState, false);
  assert.ok(surface.closeCount >= 1);
  runtime.dispose();
});

test("a cancelled refresh cannot present through the generation of a replacement open", async () => {
  const refreshA = deferred<{
    source: "remote";
    manifest: ReturnType<typeof manifestFixture>;
    skill: { status: "trusted"; sha256: string; content: string };
  }>();
  const refreshB = deferred<{
    source: "remote";
    manifest: ReturnType<typeof manifestFixture>;
    skill: { status: "trusted"; sha256: string; content: string };
  }>();
  let refreshCount = 0;
  let presentCount = 0;
  const { ipc, runtime, surface } = createRuntimeHarness({
    refreshRuntime: async () => await (refreshCount++ === 0 ? refreshA.promise : refreshB.promise),
    beforePresent: () => { presentCount += 1; },
  });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const openingA = Promise.resolve(open(authorizedEvent as never, openInput("session-a")));
  await Promise.resolve();

  assert.equal(runtime.hideForOtherSurface(), true);
  const openingB = Promise.resolve(open(authorizedEvent as never, openInput("session-b")));
  refreshA.resolve({
    source: "remote",
    manifest: manifestFixture(),
    skill: { status: "trusted", sha256: "b".repeat(64), content: "# Skill A" },
  });
  await assert.rejects(openingA, (error: unknown) => (
    error instanceof Error && error.message === BACKEND_DEMO_LIFECYCLE_CANCELLED
  ));
  assert.equal(presentCount, 0);
  assert.equal(surface.openCount, 0);

  refreshB.resolve({
    source: "remote",
    manifest: manifestFixture(),
    skill: { status: "trusted", sha256: "b".repeat(64), content: "# Skill B" },
  });
  await openingB;
  assert.equal(presentCount, 1);
  assert.equal(surface.openCount, 1);
  assert.equal(surface.openState, true);
  runtime.dispose();
});

test("a cancelled surface load cannot close a replacement Demo when it settles late", async () => {
  const pendingSurfaceA = deferred<Awaited<ReturnType<BackendDemoSurfacePort["open"]>>>();
  const surface = new FakeSurface();
  surface.openImpl = async (input) => {
    if (input.techCcSessionId === "session-a") return await pendingSurfaceA.promise;
    return {
      ok: true,
      techCcSessionId: input.techCcSessionId,
      backendProjectId: input.manifest.backendProjectId,
      runtimeId: input.manifest.runtimeId,
    };
  };
  const { ipc, runtime } = createRuntimeHarness({ surface });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const openingA = Promise.resolve(open(authorizedEvent as never, openInput("session-a")));
  while (surface.openCount === 0) await Promise.resolve();

  assert.equal(runtime.hideForOtherSurface(), true);
  const openingB = Promise.resolve(open(authorizedEvent as never, openInput("session-b")));
  await openingB;
  assert.equal(surface.openState, true);

  pendingSurfaceA.resolve({
    ok: true,
    techCcSessionId: "session-a",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });
  await assert.rejects(openingA, (error: unknown) => (
    error instanceof Error && error.message === BACKEND_DEMO_LIFECYCLE_CANCELLED
  ));
  assert.equal(surface.openState, true);
  runtime.dispose();
});

test("an active session cannot control a replacement Demo while its surface is opening", async () => {
  const pendingSurfaceB = deferred<Awaited<ReturnType<BackendDemoSurfacePort["open"]>>>();
  const surface = new FakeSurface();
  surface.openImpl = async (input) => {
    if (input.techCcSessionId === "session-b") return await pendingSurfaceB.promise;
    return {
      ok: true,
      techCcSessionId: input.techCcSessionId,
      backendProjectId: input.manifest.backendProjectId,
      runtimeId: input.manifest.runtimeId,
    };
  };
  const { ipc, runtime } = createRuntimeHarness({ surface });
  const open = ipc.handlers.get("backend-demo-control:open")!;
  const setBounds = ipc.handlers.get("backend-demo-control:set-bounds")!;
  const hide = ipc.handlers.get("backend-demo-control:hide")!;
  const show = ipc.handlers.get("backend-demo-control:show")!;
  const close = ipc.handlers.get("backend-demo-control:close")!;
  await open(authorizedEvent as never, openInput("session-a"));

  const openingB = Promise.resolve(open(authorizedEvent as never, openInput("session-b")));
  while (surface.openCount < 2) await Promise.resolve();
  const countsBeforeRejectedControls = {
    setBounds: surface.setBoundsCount,
    hide: surface.hideCount,
    show: surface.showCount,
    close: surface.closeCount,
  };
  const sessionA = { techCcSessionId: "session-a" };
  await assert.rejects(
    async () => await setBounds(authorizedEvent as never, {
      ...sessionA,
      bounds: { x: 30, y: 40, width: 700, height: 400 },
    }),
    /replacement open/i,
  );
  await assert.rejects(async () => await hide(authorizedEvent as never, sessionA), /replacement open/i);
  await assert.rejects(async () => await show(authorizedEvent as never, sessionA), /replacement open/i);
  await assert.rejects(async () => await close(authorizedEvent as never, sessionA), /replacement open/i);
  assert.deepEqual({
    setBounds: surface.setBoundsCount,
    hide: surface.hideCount,
    show: surface.showCount,
    close: surface.closeCount,
  }, countsBeforeRejectedControls);

  pendingSurfaceB.resolve({
    ok: true,
    techCcSessionId: "session-b",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });
  await openingB;
  await assert.rejects(
    async () => await hide(authorizedEvent as never, sessionA),
    /not active/,
  );
  const sessionB = { techCcSessionId: "session-b" };
  assert.equal(await setBounds(authorizedEvent as never, {
    ...sessionB,
    bounds: { x: 30, y: 40, width: 700, height: 400 },
  }), true);
  assert.equal(await hide(authorizedEvent as never, sessionB), true);
  assert.equal(await show(authorizedEvent as never, sessionB), true);
  assert.equal(await close(authorizedEvent as never, sessionB), true);
  runtime.dispose();
});

test("workspace bounds resize and hide the active Backend Demo surface", async () => {
  const { ipc, runtime, surface } = createRuntimeHarness();
  const open = ipc.handlers.get("backend-demo-control:open")!;

  assert.equal(runtime.setActiveBounds({ x: 10, y: 20, width: 800, height: 600 }), false);
  await open(authorizedEvent as never, openInput());

  const setBoundsBefore = surface.setBoundsCount;
  const showBefore = surface.showCount;
  assert.equal(runtime.setActiveBounds({ x: 30, y: 40, width: 700, height: 400 }), true);
  assert.equal(surface.setBoundsCount, setBoundsBefore + 1);
  assert.equal(surface.showCount, showBefore + 1);

  const hideBefore = surface.hideCount;
  assert.equal(runtime.setActiveBounds({ x: 0, y: 0, width: 0, height: 0 }), true);
  assert.equal(surface.hideCount, hideBefore + 1);
  runtime.dispose();
});

test("main initializes the injectable Backend Demo runtime before loading the renderer", () => {
  const initializeCallIndex = mainSource.indexOf("initializeBackendDemoRuntime();");
  const loadRendererIndex = mainSource.indexOf("await loadRenderer(mainWindow)");

  assert.ok(initializeCallIndex >= 0);
  assert.ok(loadRendererIndex > initializeCallIndex);
  assert.match(mainSource, /electronSession\.fromPartition\(BROWSER_WORKBENCH_PARTITION\)/);
  assert.match(mainSource, /createAuthenticatedBackendDemoFetchPort\(backendDemoSession\)/);
  assert.match(mainSource, /createBackendDemoMainRuntime\(\{/);
});

test("main reserves the existing Browser Workbench area for an isolated Backend Demo view", () => {
  assert.match(
    mainSource,
    /preloadPath:\s*getBackendDemoPreloadPath\(\)/,
  );
  assert.match(mainSource, /new BackendDemoSurfaceHost\(\{/);
  assert.match(mainSource, /const backendDemoManagers = new WeakMap<object, BrowserWorkbenchManager>\(\)/);
  assert.match(mainSource, /backendDemoManagers\.set\(view, manager\)/);
  assert.match(mainSource, /createView:\s*\(preferences, context\)/);
  assert.match(mainSource, /createView:\s*\(\) => new WebContentsView\(\{ webPreferences: preferences \}\)/);
  assert.match(mainSource, /createView:[\s\S]*prepareManagedView\(\)/);
  assert.match(mainSource, /loadView:\s*async \(view, url\)[\s\S]{0,120}getBackendDemoManager\(view\)\.openManagedUrl\(url\)/);
  assert.match(mainSource, /destroyView:\s*\(view\)[\s\S]{0,180}getBackendDemoManager\(view\)[\s\S]{0,180}backendDemoManagers\.delete\(view\)/);
  assert.doesNotMatch(
    mainSource,
    /loadView:[\s\S]{0,180}const manager = backendDemoBrowserWorkbench/,
  );
  assert.doesNotMatch(
    mainSource,
    /createView:[\s\S]{0,240}getBrowserWorkbench\(context\.techCcSessionId\)/,
  );
});

test("owned Demo navigation reuses only its isolated manager without superseding normal browsing", () => {
  assert.match(
    mainSource,
    /backendDemoBrowserWorkbench\?\.showManagedView\(\)/,
  );
  assert.match(
    mainSource,
    /function openBrowserWorkbenchForIpc[\s\S]*ownsBrowserNavigation\(resolvedSessionId, url\)[\s\S]*backendDemoBrowserWorkbench\?\.showManagedView\(\)[\s\S]*closeForWindowLifecycle\(\)[\s\S]*browserWorkbench\.open\(url\)/,
  );
  assert.doesNotMatch(
    mainSource,
    /ownsBrowserNavigation\(resolvedSessionId, url\)[\s\S]{0,180}browserWorkbench\.showManagedView\(\)/,
  );
});

test("reload crash window close and cleanup invalidate the Backend Demo runtime", () => {
  assert.doesNotMatch(
    mainSource,
    /will-navigate[\s\S]{0,180}closeBackendDemoForWindowLifecycle\(\)/,
    "will-navigate overlaps did-start-navigation and must not cancel an in-flight managed Demo open",
  );
  assert.doesNotMatch(
    mainSource,
    /did-start-loading[\s\S]{0,180}closeBackendDemoForWindowLifecycle\(\)/,
    "ordinary renderer loading must not cancel an in-flight managed Demo open",
  );
  assert.match(
    mainSource,
    /did-start-navigation[\s\S]{0,220}isMainFrame\s*&&\s*!isInPlace[\s\S]{0,180}closeBackendDemoForWindowLifecycle\(\)/,
  );
  assert.match(mainSource, /render-process-gone[\s\S]{0,500}closeBackendDemoForWindowLifecycle\(\)/);
  assert.match(mainSource, /mainWindow\.on\("closed"[\s\S]{0,200}closeBackendDemoForWindowLifecycle\(\)/);
  assert.match(
    mainSource,
    /function cleanup\(\)[\s\S]*closeBackendDemoForWindowLifecycle\(\)[\s\S]*backendDemoRuntime\?\.dispose\(\)/,
  );
});
