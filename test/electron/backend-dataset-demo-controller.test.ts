import assert from "node:assert/strict";
import test from "node:test";

import {
  BACKEND_DEMO_CONTROL_CHANNELS,
  BackendDemoController,
  registerBackendDemoControlIpc,
  type BackendDemoControlEventLike,
  type BackendDemoSurfacePort,
} from "../../src/electron/libs/backend-demo/backend-demo-controller.js";
import {
  backendPageSpecSchema,
  runtimeManifestSchema,
  type BackendPageSpec,
} from "../../src/shared/backend-demo.js";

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

class FakeSurface implements BackendDemoSurfacePort {
  openInputs: unknown[] = [];
  boundsInputs: unknown[] = [];
  hideCount = 0;
  showCount = 0;
  closeCount = 0;
  openState = false;
  openError: Error | null = null;

  async open(input: unknown) {
    this.openInputs.push(input);
    if (this.openError) throw this.openError;
    this.openState = true;
    return {
      ok: true as const,
      techCcSessionId: (input as { techCcSessionId: string }).techCcSessionId,
      backendProjectId: "ligu-manage",
      runtimeId: "ligu-vue2-element",
    };
  }

  setBounds(bounds: unknown): boolean {
    this.boundsInputs.push(bounds);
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

function createHarness(options?: {
  trusted?: boolean;
  beforePresent?: () => void | Promise<void>;
}) {
  const surface = new FakeSurface();
  const resolvedProjects: string[] = [];
  let presentCount = 0;
  const controller = new BackendDemoController({
    surface,
    runtimeResolver: {
      async refreshRuntime(backendProjectId) {
        resolvedProjects.push(backendProjectId);
        return {
          source: "remote",
          manifest: manifestFixture(),
          skill: options?.trusted === false
            ? { status: "candidate" as const, sha256: "b".repeat(64) }
            : {
                status: "trusted" as const,
                sha256: "b".repeat(64),
                content: "# Ligu Runtime",
              },
        };
      },
    },
    async beforePresent() {
      presentCount += 1;
      await options?.beforePresent?.();
    },
  });
  return {
    controller,
    surface,
    resolvedProjects,
    presentCount: () => presentCount,
  };
}

function openInput() {
  return {
    techCcSessionId: "tech-session-1",
    backendProjectId: "ligu-manage",
    pageSpec: pageSpecFixture(),
    bounds: { x: 40, y: 80, width: 900, height: 700 },
  };
}

test("controller resolves a trusted manifest in main before presenting the Demo", async () => {
  const harness = createHarness();

  assert.deepEqual(await harness.controller.open(openInput()), {
    ok: true,
    techCcSessionId: "tech-session-1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });
  assert.deepEqual(harness.resolvedProjects, ["ligu-manage"]);
  assert.equal(harness.presentCount(), 1);
  assert.equal(harness.surface.openInputs.length, 1);
  assert.deepEqual(
    (harness.surface.openInputs[0] as { manifest: unknown }).manifest,
    manifestFixture(),
  );
});

test("controller rejects candidate Skills without hiding the existing workspace surface", async () => {
  const harness = createHarness({ trusted: false });

  await assert.rejects(harness.controller.open(openInput()), /trusted|candidate/i);
  assert.equal(harness.presentCount(), 0);
  assert.equal(harness.surface.openInputs.length, 0);
});

test("controller rejects a PageSpec belonging to another backend project before refresh", async () => {
  const harness = createHarness();
  const input = openInput();
  input.pageSpec = {
    ...input.pageSpec,
    project: {
      ...input.pageSpec.project,
      backendProjectId: "other-project",
    },
  };

  await assert.rejects(harness.controller.open(input), /project/i);
  assert.deepEqual(harness.resolvedProjects, []);
});

test("controller keeps Demo controls isolated to the active Tech CC session", async () => {
  const harness = createHarness();
  await harness.controller.open(openInput());

  await assert.rejects(
    harness.controller.show({ techCcSessionId: "other-session" }),
    /active.*session|session.*active/i,
  );
  assert.throws(
    () => harness.controller.setBounds({
      techCcSessionId: "other-session",
      bounds: { x: 0, y: 0, width: 500, height: 500 },
    }),
    /active.*session|session.*active/i,
  );
  assert.equal(harness.surface.showCount, 0);
  assert.equal(harness.surface.boundsInputs.length, 0);
});

test("controller keeps the real chat session while isolating controls per card instance", async () => {
  const harness = createHarness();
  await harness.controller.open({
    ...openInput(),
    controlSessionId: "card-a",
  });

  assert.equal(
    (harness.surface.openInputs[0] as { techCcSessionId: string }).techCcSessionId,
    "tech-session-1",
  );
  assert.throws(
    () => harness.controller.hide({
      techCcSessionId: "tech-session-1",
      controlSessionId: "card-b",
    }),
    /not active/i,
  );
  assert.equal(harness.controller.hide({
    techCcSessionId: "tech-session-1",
    controlSessionId: "card-a",
  }), true);
});

test("owning Tech CC session can update bounds and hide its Demo", async () => {
  const harness = createHarness();
  await harness.controller.open(openInput());

  assert.equal(harness.controller.setBounds({
    techCcSessionId: "tech-session-1",
    bounds: { x: 20, y: 30, width: 800, height: 600 },
  }), true);
  assert.equal(harness.controller.hide({ techCcSessionId: "tech-session-1" }), true);
  assert.deepEqual(harness.surface.boundsInputs, [
    { x: 20, y: 30, width: 800, height: 600 },
  ]);
  assert.equal(harness.surface.hideCount, 1);
});

test("failed surface open clears provisional session ownership", async () => {
  const harness = createHarness();
  harness.surface.openError = new Error("surface load failed");

  await assert.rejects(harness.controller.open(openInput()), /surface load failed/i);
  await assert.rejects(
    harness.controller.show({ techCcSessionId: "tech-session-1" }),
    /not active/i,
  );
});

test("switching to another surface hides Demo without destroying its runtime", async () => {
  const harness = createHarness();
  await harness.controller.open(openInput());

  assert.equal(harness.controller.hideForOtherSurface(), true);
  assert.equal(harness.surface.hideCount, 1);
  assert.equal(harness.surface.closeCount, 0);
  assert.equal(await harness.controller.show({ techCcSessionId: "tech-session-1" }), true);
  assert.equal(harness.presentCount(), 2);
  assert.equal(harness.surface.showCount, 1);
});

test("controller closes the active Demo on its owning session and window lifecycle", async () => {
  const harness = createHarness();
  await harness.controller.open(openInput());

  assert.equal(harness.controller.close({ techCcSessionId: "tech-session-1" }), true);
  assert.equal(harness.surface.closeCount, 1);
  assert.equal(harness.controller.closeForWindowLifecycle(), false);

  await harness.controller.open(openInput());
  assert.equal(harness.controller.closeForWindowLifecycle(), true);
  assert.equal(harness.surface.closeCount, 2);
});

test("control IPC exposes only fixed channels and rejects a foreign renderer", async () => {
  const harness = createHarness();
  const handlers = new Map<
    string,
    (event: BackendDemoControlEventLike, input: unknown) => unknown
  >();
  const removed: string[] = [];
  const authorizedSender = {};
  const dispose = registerBackendDemoControlIpc({
    handle(channel, handler) {
      handlers.set(channel, handler);
    },
    removeHandler(channel) {
      handlers.delete(channel);
      removed.push(channel);
    },
  }, harness.controller, (event) => event.sender === authorizedSender);

  assert.deepEqual([...handlers.keys()].sort(), [...BACKEND_DEMO_CONTROL_CHANNELS].sort());
  await assert.rejects(
    handlers.get("backend-demo-control:open")?.(
      { sender: {} },
      openInput(),
    ) as Promise<unknown>,
    /authorized renderer/i,
  );
  assert.equal(harness.resolvedProjects.length, 0);
  dispose();
  assert.deepEqual(removed.sort(), [...BACKEND_DEMO_CONTROL_CHANNELS].sort());
  assert.equal(handlers.size, 0);
});

test("control IPC forwards every authorized surface lifecycle command", async () => {
  const harness = createHarness();
  const handlers = new Map<
    string,
    (event: BackendDemoControlEventLike, input: unknown) => unknown
  >();
  const authorizedSender = {};
  registerBackendDemoControlIpc({
    handle(channel, handler) {
      handlers.set(channel, handler);
    },
    removeHandler(channel) {
      handlers.delete(channel);
    },
  }, harness.controller, (event) => event.sender === authorizedSender);
  const event = { sender: authorizedSender };
  const session = { techCcSessionId: "tech-session-1" };

  await handlers.get("backend-demo-control:open")?.(event, openInput());
  await handlers.get("backend-demo-control:set-bounds")?.(event, {
    ...session,
    bounds: { x: 10, y: 20, width: 700, height: 500 },
  });
  await handlers.get("backend-demo-control:hide")?.(event, session);
  await handlers.get("backend-demo-control:show")?.(event, session);
  await handlers.get("backend-demo-control:close")?.(event, session);

  assert.deepEqual(harness.surface.boundsInputs, [
    { x: 10, y: 20, width: 700, height: 500 },
  ]);
  assert.equal(harness.surface.hideCount, 1);
  assert.equal(harness.surface.showCount, 1);
  assert.equal(harness.surface.closeCount, 1);
});
