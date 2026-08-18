import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import type { Rectangle, WebPreferences } from "electron";

import {
  BACKEND_DEMO_BOOTSTRAP_CHANNEL,
  BACKEND_DEMO_QUERY_CHANNEL,
  BACKEND_DEMO_REPORT_EVENT_CHANNEL,
  BackendDemoSurfaceHost,
  buildBackendDemoWebPreferences,
  registerBackendDemoBridgeIpc,
  registerWebContentsNetworkPolicy,
  type BackendDemoBridgeEventLike,
  type BackendDemoSurfaceViewLike,
  type WebContentsNetworkPolicyPort,
} from "../../src/electron/libs/backend-demo/backend-demo-surface.js";
import { BROWSER_WORKBENCH_PARTITION } from "../../src/electron/libs/browser-workbench/browser-workbench-session.js";
import {
  backendPageSpecSchema,
  runtimeManifestSchema,
  type BackendPageSpec,
  type BackendRuntimeManifest,
} from "../../src/shared/backend-demo.js";

type RequestDetails = {
  webContentsId?: number;
  method?: string;
  resourceType?: string;
  url: string;
};
type RequestCallback = (response: { cancel: boolean }) => void;
type RequestListener = (details: RequestDetails, callback: RequestCallback) => void;

class FakeWebRequest {
  listener: RequestListener | null = null;

  onBeforeRequest(
    filterOrListener: { urls: string[] } | RequestListener | null,
    listener?: RequestListener | null,
  ): void {
    this.listener = typeof filterOrListener === "function"
      ? filterOrListener
      : listener ?? null;
  }
}

class FakeWebContents {
  readonly id = 701;
  readonly mainFrame = { routingId: 91 };
  readonly session: { webRequest: FakeWebRequest };
  readonly events = new Map<string, Set<(...args: unknown[]) => void>>();
  loadedUrls: string[] = [];
  closeCount = 0;
  loadUrlHook: (() => void | Promise<void>) | null = null;
  windowOpenHandler: ((details: { url: string }) => { action: "allow" | "deny" }) | null = null;

  constructor(webRequest = new FakeWebRequest()) {
    this.session = { webRequest };
  }

  isDestroyed(): boolean {
    return this.closeCount > 0;
  }

  setWindowOpenHandler(
    handler: (details: { url: string }) => { action: "allow" | "deny" },
  ): void {
    this.windowOpenHandler = handler;
  }

  on(event: string, handler: (...args: unknown[]) => void): void {
    const listeners = this.events.get(event) ?? new Set();
    listeners.add(handler);
    this.events.set(event, listeners);
  }

  removeListener(event: string, handler: (...args: unknown[]) => void): void {
    this.events.get(event)?.delete(handler);
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of this.events.get(event) ?? []) listener(...args);
  }

  async loadURL(url: string): Promise<void> {
    this.loadedUrls.push(url);
    await this.loadUrlHook?.();
  }

  close(): void {
    this.closeCount += 1;
    this.emit("destroyed");
  }
}

class FakeView implements BackendDemoSurfaceViewLike {
  readonly bounds: Rectangle[] = [];
  #currentBounds: Rectangle = { x: 0, y: 0, width: 0, height: 0 };

  constructor(readonly fakeWebContents: FakeWebContents) {}

  get webContents() {
    return this.fakeWebContents as unknown as BackendDemoSurfaceViewLike["webContents"];
  }

  getBounds(): Rectangle {
    return this.#currentBounds;
  }

  setBounds(bounds: Rectangle): void {
    this.#currentBounds = { ...bounds };
    this.bounds.push(bounds);
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function manifestFixture(): BackendRuntimeManifest {
  return runtimeManifestSchema.parse({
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
      components: ["search-form", "table", "pagination"],
      sameRepositoryJoin: true,
      crossRepositoryJoin: false,
      supportedJoinTypes: ["inner", "left"],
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
    createdAt: "2026-07-25T10:00:00.000Z",
    updatedAt: "2026-07-25T10:00:00.000Z",
  });
}

function queryRequestFixture() {
  const pageSpec = pageSpecFixture();
  return {
    protocolVersion: "techcc.backend-demo.v1" as const,
    pageSpecId: pageSpec.id,
    revision: pageSpec.revision,
    wooMetadataProjectId: pageSpec.project.wooMetadataProjectId,
    dataset: pageSpec.dataset,
    query: pageSpec.queries[0]!,
    inputs: {},
    page: 1,
    pageSize: 20,
  };
}

function queryResultFixture() {
  return {
    queryId: "query-1",
    queryRevision: "page-spec-1:1:query-1",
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

function bridgeEvent(
  webContents: FakeWebContents,
  url = manifestFixture().demoUrl,
  routingId = webContents.mainFrame.routingId,
): BackendDemoBridgeEventLike {
  return {
    sender: webContents as unknown as BackendDemoBridgeEventLike["sender"],
    senderFrame: { routingId, url },
  };
}

function createHarness(options?: {
  maxEventsPerMinute?: number;
  detachError?: Error;
  attachError?: Error;
  bridgeSessionId?: string;
  webRequest?: FakeWebRequest;
  onLoadUrl?: (
    host: BackendDemoSurfaceHost,
    contents: FakeWebContents,
  ) => void | Promise<void>;
  queryPreview?: (input: unknown) => Promise<unknown>;
  createAuthentication?: (input: unknown) => Promise<{
    mode: "woo-sso-ticket";
    exchangePath: string;
    ticket: string;
  }>;
  surfaceReadyTimeoutMs?: number;
}) {
  const created: Array<{ preferences: WebPreferences; view: FakeView }> = [];
  const attached: FakeView[] = [];
  const detached: FakeView[] = [];
  const destroyed: FakeView[] = [];
  const runtimeEvents: unknown[] = [];
  let sessionSequence = 0;
  let now = 1_000;
  const hostReference: { current?: BackendDemoSurfaceHost } = {};
  const host = new BackendDemoSurfaceHost({
    preloadPath: "D:/app/dist-electron/electron/backend-demo-preload.cjs",
    createView(preferences) {
      const contents = new FakeWebContents(options?.webRequest);
      contents.loadUrlHook = options?.onLoadUrl
        ? () => options.onLoadUrl!(hostReference.current!, contents)
        : async () => {
          const event = bridgeEvent(contents);
          await hostReference.current!.bootstrap(event, {
            protocolVersion: "techcc.backend-demo.v1",
            backendProjectId: "ligu-manage",
            runtimeId: "ligu-vue2-element",
          });
          await hostReference.current!.reportEvent(event, { type: "rendered" });
          contents.emit("did-start-navigation", {}, manifestFixture().demoUrl, false, true);
          runtimeEvents.length = 0;
          sessionSequence = 0;
        };
      const view = new FakeView(contents);
      created.push({ preferences, view });
      return view;
    },
    attachView(view) {
      attached.push(view as FakeView);
      if (options?.attachError) throw options.attachError;
    },
    detachView(view) {
      detached.push(view as FakeView);
      if (options?.detachError) throw options.detachError;
    },
    destroyView(view) {
      destroyed.push(view as FakeView);
      (view as FakeView).fakeWebContents.close();
    },
    createBridgeSessionId: () => options?.bridgeSessionId ?? `bridge-${++sessionSequence}`,
    now: () => now,
    onRuntimeEvent: (event) => {
      runtimeEvents.push(event);
    },
    queryPreview: options?.queryPreview,
    createAuthentication: options?.createAuthentication,
    maxEventsPerMinute: options?.maxEventsPerMinute,
    surfaceReadyTimeoutMs: options?.surfaceReadyTimeoutMs,
  });
  hostReference.current = host;
  return {
    host,
    created,
    attached,
    detached,
    destroyed,
    runtimeEvents,
    advance: (milliseconds: number) => { now += milliseconds; },
  };
}

test("Bridge query requires bootstrap and forwards only the active PageSpec contract", async () => {
  const queries: unknown[] = [];
  const harness = createHarness({
    queryPreview: async (input) => {
      queries.push(input);
      return queryResultFixture();
    },
  });
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;
  const event = bridgeEvent(contents);
  await assert.rejects(
    harness.host.queryPreview(event, queryRequestFixture()),
    /handshake/i,
  );
  await harness.host.bootstrap(event, {
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });
  assert.deepEqual(
    await harness.host.queryPreview(event, queryRequestFixture()),
    queryResultFixture(),
  );
  assert.equal(queries.length, 1);

  const changedDataset = queryRequestFixture();
  changedDataset.dataset = { ...changedDataset.dataset, datasetHash: "c".repeat(64) };
  await assert.rejects(
    harness.host.queryPreview(event, changedDataset),
    /active PageSpec/i,
  );
  assert.equal(queries.length, 1);
});

async function openHarness(
  harness: ReturnType<typeof createHarness>,
  overrides: Partial<Parameters<BackendDemoSurfaceHost["open"]>[0]> = {},
) {
  return await harness.host.open({
    techCcSessionId: "tech-session-1",
    manifest: manifestFixture(),
    pageSpec: pageSpecFixture(),
    bounds: { x: 10, y: 20, width: 800, height: 600 },
    ...overrides,
  });
}

function authorizeRequest(
  listener: RequestListener,
  details: RequestDetails,
): Promise<{ cancel: boolean }> {
  return new Promise((resolve) => listener(details, resolve));
}

test("Demo surface uses a dedicated sandboxed preload and the persistent login partition", () => {
  assert.deepEqual(buildBackendDemoWebPreferences("D:/backend-demo-preload.cjs"), {
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    navigateOnDragDrop: false,
    safeDialogs: true,
    partition: BROWSER_WORKBENCH_PARTITION,
    preload: "D:/backend-demo-preload.cjs",
  });
  assert.throws(() => buildBackendDemoWebPreferences("  "), /preload path/i);
});

test("Demo host rejects invalid construction, session and bounds before creating a view", async () => {
  assert.throws(
    () => createHarness({ maxEventsPerMinute: 0 }),
    /positive integer/i,
  );
  assert.throws(
    () => createHarness({ surfaceReadyTimeoutMs: 0 }),
    /positive integer/i,
  );
  const harness = createHarness();
  assert.equal(harness.host.hide(), false);
  assert.equal(harness.host.show(), false);
  assert.equal(harness.host.close(), false);
  assert.equal(harness.host.setBounds({ x: 0, y: 0, width: 1, height: 1 }), false);
  await assert.rejects(
    openHarness(harness, { techCcSessionId: " " }),
    /session id/i,
  );
  await assert.rejects(
    openHarness(harness, { bounds: { x: 0, y: 0, width: 0, height: 600 } }),
    /bounds/i,
  );
  assert.equal(harness.created.length, 0);
});

test("Demo surface validates PageSpec compatibility before loading and attaching", async () => {
  const harness = createHarness();
  const incompatible = {
    ...pageSpecFixture(),
    project: {
      ...pageSpecFixture().project,
      runtimeId: "different-runtime",
    },
  };

  await assert.rejects(
    openHarness(harness, { pageSpec: incompatible }),
    /runtime id/i,
  );
  assert.equal(harness.created.length, 0);

  assert.deepEqual(await openHarness(harness), {
    ok: true,
    techCcSessionId: "tech-session-1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });
  assert.deepEqual(harness.created[0]?.view.fakeWebContents.loadedUrls, [
    manifestFixture().demoUrl,
  ]);
  assert.deepEqual(harness.created[0]?.view.bounds, [
    { x: 10, y: 20, width: 800, height: 600 },
  ]);
  assert.equal(harness.attached.length, 1);
  assert.equal(harness.host.setBounds({ x: 0.4, y: 1.6, width: 900.2, height: 700.8 }), true);
  assert.equal(harness.attached.length, 2);
  assert.deepEqual(harness.created[0]?.view.bounds.at(-1), {
    x: 0,
    y: 2,
    width: 900,
    height: 701,
  });
  const attachedCount = harness.attached.length;
  const boundsCount = harness.created[0]!.view.bounds.length;
  assert.equal(harness.host.setBounds({ x: 0, y: 2, width: 900, height: 701 }), false);
  assert.equal(harness.attached.length, attachedCount);
  assert.equal(harness.created[0]!.view.bounds.length, boundsCount);
});

test("Demo surface destroys a view when attaching fails even if detach also fails", async () => {
  const harness = createHarness({
    attachError: new Error("attach failed"),
    detachError: new Error("detach failed"),
  });

  await assert.rejects(openHarness(harness), /attach failed/i);
  assert.equal(harness.created.length, 1);
  assert.equal(harness.attached.length, 1);
  assert.equal(harness.detached.length, 1);
  assert.equal(harness.destroyed.length, 1);
  assert.equal(harness.created[0]!.view.fakeWebContents.session.webRequest.listener, null);
  assert.equal(harness.host.isOpen(), false);
});

test("reopening the same Demo reuses its authorized view without a blank replacement", async () => {
  const harness = createHarness();
  await openHarness(harness);
  const view = harness.created[0]!.view;
  const contents = view.fakeWebContents;

  await harness.host.bootstrap(bridgeEvent(contents), {
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });
  assert.equal(harness.host.hide(), true);

  await openHarness(harness, {
    bounds: { x: 30, y: 40, width: 900, height: 700 },
  });

  assert.equal(harness.created.length, 1);
  assert.equal(harness.destroyed.length, 0);
  assert.equal(harness.detached.length, 1);
  assert.deepEqual(harness.attached, [view, view]);
  assert.deepEqual(view.bounds.at(-1), { x: 30, y: 40, width: 900, height: 700 });
  await assert.doesNotReject(harness.host.reportEvent(
    bridgeEvent(contents),
    { type: "ready" },
  ));
});

test("reopening an attached Demo reasserts it over the normal Browser Workbench view", async () => {
  const harness = createHarness();
  await openHarness(harness);
  const view = harness.created[0]!.view;

  await openHarness(harness, {
    bounds: { x: 40, y: 50, width: 760, height: 560 },
  });

  assert.equal(harness.created.length, 1);
  assert.deepEqual(harness.attached, [view, view]);
  assert.deepEqual(view.bounds.at(-1), { x: 40, y: 50, width: 760, height: 560 });
});

test("Demo Runtime can bootstrap during its initial loadURL lifecycle", async () => {
  let earlySessionId = "";
  const harness = createHarness({
    async onLoadUrl(host, contents) {
      const result = await host.bootstrap(bridgeEvent(contents), {
        protocolVersion: "techcc.backend-demo.v1",
        backendProjectId: "ligu-manage",
        runtimeId: "ligu-vue2-element",
      });
      earlySessionId = result.sessionId;
      await host.reportEvent(bridgeEvent(contents), { type: "rendered" });
    },
  });

  await openHarness(harness);
  assert.equal(earlySessionId, "bridge-1");
  assert.equal(harness.host.isOpen(), true);
});

test("Demo surface is not reported open until the Runtime renders", async () => {
  const harness = createHarness({
    async onLoadUrl(host, contents) {
      await host.bootstrap(bridgeEvent(contents), {
        protocolVersion: "techcc.backend-demo.v1",
        backendProjectId: "ligu-manage",
        runtimeId: "ligu-vue2-element",
      });
      await host.reportEvent(bridgeEvent(contents), { type: "ready" });
    },
  });

  let opened = false;
  const opening = openHarness(harness).then((result) => {
    opened = true;
    return result;
  });
  while (harness.created.length === 0) await Promise.resolve();
  await Promise.resolve();

  assert.equal(opened, false);
  assert.deepEqual(harness.attached, []);

  const contents = harness.created[0]!.view.fakeWebContents;
  await harness.host.reportEvent(bridgeEvent(contents), { type: "rendered" });
  await opening;

  assert.equal(opened, true);
  assert.deepEqual(harness.attached, [harness.created[0]!.view]);
});

test("Demo surface rejects a Runtime error before rendering instead of attaching a blank view", async () => {
  const harness = createHarness({
    async onLoadUrl(host, contents) {
      await host.bootstrap(bridgeEvent(contents), {
        protocolVersion: "techcc.backend-demo.v1",
        backendProjectId: "ligu-manage",
        runtimeId: "ligu-vue2-element",
      });
      await host.reportEvent(bridgeEvent(contents), {
        type: "error",
        message: "PageSpec render failed",
      });
    },
  });

  await assert.rejects(openHarness(harness), /PageSpec render failed/);
  assert.deepEqual(harness.attached, []);
  assert.deepEqual(harness.destroyed, [harness.created[0]!.view]);
  assert.equal(harness.host.isOpen(), false);
});

test("a superseded load can never attach its stale View over the replacement Demo", async () => {
  const loadA = deferred<void>();
  const loadB = deferred<void>();
  let loadCount = 0;
  const harness = createHarness({
    onLoadUrl: async (host, contents) => {
      const index = loadCount++;
      await (index === 0 ? loadA.promise : loadB.promise);
      if (index === 0) return;
      await host.bootstrap(bridgeEvent(contents), {
        protocolVersion: "techcc.backend-demo.v1",
        backendProjectId: "ligu-manage",
        runtimeId: "ligu-vue2-element",
      });
      await host.reportEvent(bridgeEvent(contents), { type: "rendered" });
    },
  });

  const openingA = openHarness(harness, { techCcSessionId: "session-a" });
  while (harness.created.length < 1) await Promise.resolve();
  const viewA = harness.created[0].view;
  assert.equal(harness.host.close(), true);

  const openingB = openHarness(harness, { techCcSessionId: "session-b" });
  while (harness.created.length < 2) await Promise.resolve();
  const viewB = harness.created[1].view;
  loadB.resolve();
  await openingB;
  assert.deepEqual(harness.attached, [viewB]);

  loadA.resolve();
  await assert.rejects(openingA, /superseded/i);
  assert.deepEqual(harness.attached, [viewB]);
  assert.deepEqual(harness.destroyed, [viewA]);
  assert.equal(harness.host.isOpen(), true);
});

test("Bridge bootstrap snapshots the authorized frame before asynchronous authentication", async () => {
  let releaseAuthentication!: () => void;
  const authenticationPending = new Promise<void>((resolve) => {
    releaseAuthentication = resolve;
  });
  const harness = createHarness({
    createAuthentication: async () => {
      await authenticationPending;
      return {
        mode: "woo-sso-ticket",
        exchangePath: "/api/wooLogin",
        ticket: "ticket-1",
      };
    },
  });
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;
  const event = bridgeEvent(contents);
  const bootstrapping = harness.host.bootstrap(event, {
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });
  await Promise.resolve();
  event.senderFrame = null;
  releaseAuthentication();

  const result = await bootstrapping;

  assert.equal(result.sessionId, "bridge-1");
  assert.equal(result.authentication?.ticket, "ticket-1");
});

test("Bridge bootstrap requires the active main frame, exact Demo URL, project and runtime", async () => {
  const harness = createHarness();
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;
  const input = {
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  } as const;

  await assert.rejects(
    harness.host.bootstrap(bridgeEvent(contents, "https://evil.example.com/"), input),
    /url|origin/i,
  );
  await assert.rejects(
    harness.host.bootstrap(bridgeEvent(contents, manifestFixture().demoUrl, 999), input),
    /main frame/i,
  );
  await assert.rejects(
    harness.host.bootstrap(bridgeEvent(contents), { ...input, runtimeId: "wrong" }),
    /runtime/i,
  );
  await assert.rejects(
    harness.host.bootstrap(bridgeEvent(contents), { ...input, backendProjectId: "wrong" }),
    /project/i,
  );
  await assert.rejects(
    harness.host.bootstrap({
      sender: new FakeWebContents() as unknown as BackendDemoBridgeEventLike["sender"],
      senderFrame: { routingId: 91, url: manifestFixture().demoUrl },
    }, input),
    /sender/i,
  );
  await assert.rejects(
    harness.host.bootstrap({
      sender: contents as unknown as BackendDemoBridgeEventLike["sender"],
      senderFrame: null,
    }, input),
    /main frame/i,
  );
  await assert.rejects(
    harness.host.bootstrap(bridgeEvent(contents), {
      ...input,
      runtimeId: "x".repeat(20_000),
    }),
    /payload limit/i,
  );

  const bootstrapped = await harness.host.bootstrap(bridgeEvent(contents), input);
  assert.equal(bootstrapped.sessionId, "bridge-1");
  assert.equal(bootstrapped.pageSpec.id, "page-spec-1");
  bootstrapped.pageSpec.title = "mutated outside host";
  const next = await harness.host.bootstrap(bridgeEvent(contents), input);
  const invalidSessionHarness = createHarness({ bridgeSessionId: " " });
  await openHarness(invalidSessionHarness);
  const invalidSessionContents = invalidSessionHarness.created[0]!.view.fakeWebContents;
  await assert.rejects(
    invalidSessionHarness.host.bootstrap(bridgeEvent(invalidSessionContents), input),
    /bridge session id/i,
  );
  assert.equal(next.pageSpec.title, "用户管理");
});

test("Bridge bootstrap returns only the active runtime one-time Woo authentication contract", async () => {
  const authenticationInputs: unknown[] = [];
  const harness = createHarness({
    createAuthentication: async input => {
      authenticationInputs.push(input);
      return {
        mode: "woo-sso-ticket",
        exchangePath: "/api/wooLogin",
        ticket: "one-time-browser-ticket",
      };
    },
  });
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;
  const result = await harness.host.bootstrap(bridgeEvent(contents), {
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });
  assert.deepEqual(result.authentication, {
    mode: "woo-sso-ticket",
    exchangePath: "/api/wooLogin",
    ticket: "one-time-browser-ticket",
  });
  assert.equal(authenticationInputs.length, 1);

  const mismatch = createHarness({
    createAuthentication: async () => ({
      mode: "woo-sso-ticket",
      exchangePath: "/api/different-login",
      ticket: "ticket",
    }),
  });
  await openHarness(mismatch);
  await assert.rejects(
    mismatch.host.bootstrap(bridgeEvent(mismatch.created[0]!.view.fakeWebContents), {
      protocolVersion: "techcc.backend-demo.v1",
      backendProjectId: "ligu-manage",
      runtimeId: "ligu-vue2-element",
    }),
    /does not match the active runtime/i,
  );
});

test("Bridge reports only strict bounded events after handshake and enforces rate limits", async () => {
  const harness = createHarness({ maxEventsPerMinute: 2 });
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;
  const event = bridgeEvent(contents);

  await assert.rejects(
    harness.host.reportEvent(event, { type: "ready" }),
    /bootstrap|handshake/i,
  );
  await harness.host.bootstrap(event, {
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });
  await assert.rejects(
    harness.host.reportEvent(event, { type: "error", message: "x".repeat(20_000) }),
    /payload limit/i,
  );
  const circularEvent: Record<string, unknown> = { type: "ready" };
  circularEvent.self = circularEvent;
  await assert.rejects(
    harness.host.reportEvent(event, circularEvent),
    /json serializable/i,
  );
  await harness.host.reportEvent(event, { type: "ready" });
  await harness.host.reportEvent(event, {
    type: "local-create",
    componentId: "table-1",
    localMutationCount: 1,
  });
  await assert.rejects(
    harness.host.reportEvent(event, { type: "rendered" }),
    /rate limit/i,
  );
  assert.equal(harness.runtimeEvents.length, 2);
  await assert.rejects(
    harness.host.reportEvent(event, { type: "ready", rows: [{ secret: true }] }),
    /unrecognized|invalid|event/i,
  );

  harness.advance(60_001);
  await assert.doesNotReject(harness.host.reportEvent(event, { type: "rendered" }));
});

test("main-frame navigation and reload revoke the Bridge until a new bootstrap", async () => {
  const harness = createHarness();
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;
  const event = bridgeEvent(contents);
  await harness.host.bootstrap(event, {
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  });

  contents.emit("did-start-navigation", {}, manifestFixture().demoUrl, false, true);
  await assert.rejects(
    harness.host.reportEvent(event, { type: "ready" }),
    /bootstrap|handshake/i,
  );
  await assert.doesNotReject(harness.host.bootstrap(event, {
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  }));

  let malformedNavigationPrevented = 0;
  assert.doesNotThrow(() => contents.emit(
    "will-navigate",
    { preventDefault: () => { malformedNavigationPrevented += 1; } },
    "not a valid URL",
  ));
  assert.equal(malformedNavigationPrevented, 1);
});

test("Demo network policy allows only same-origin reads and exact queryPreview POST", async () => {
  const harness = createHarness();
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;
  const listener = contents.session.webRequest.listener;
  assert.ok(listener);

  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: 999,
    method: "DELETE",
    url: "https://unrelated.example.com/write",
  }), { cancel: false }, "ordinary Browser Workbench requests must remain untouched");
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "mainFrame",
    url: "https://ligumanagetest.example.com/",
  }), { cancel: false });
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "script",
    url: "https://ligumanagetest.example.com/assets/app.js",
  }), { cancel: false });
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "stylesheet",
    url: "https://ligumanagetest.example.com/static/app.css",
  }), { cancel: false });
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "script",
    url: "https://ligumanagetest.example.com/vendors~._node_modules_vue-.c661d77d9aa66c97fe2c.js",
  }), { cancel: false }, "Ligu root-level content-hashed bundles must be allowed");
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "POST",
    resourceType: "xhr",
    url: "https://ligumanagetest.example.com/api/config/datasourceSql/queryPreview",
  }), { cancel: false });
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "POST",
    resourceType: "xhr",
    url: "https://ligumanagetest.example.com/api/wooLogin",
  }), { cancel: false });
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "xhr",
    url: "not a valid URL",
  }), { cancel: true });

  for (const details of [{
    webContentsId: contents.id,
    method: "POST",
    resourceType: "xhr",
    url: "https://ligumanagetest.example.com/api/user/update",
  }, {
    webContentsId: contents.id,
    method: "POST",
    resourceType: "xhr",
    url: "https://ligumanagetest.example.com/api/wooLogin?ticket=leak",
  }, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "script",
    url: "https://ligumanagetest.example.com/runtime.js",
  }, {
    webContentsId: contents.id,
    method: "PUT",
    resourceType: "xhr",
    url: "https://ligumanagetest.example.com/api/config/datasourceSql/queryPreview",
  }, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "script",
    url: "https://evil.example.com/tracker.js",
  }, {
    webContentsId: contents.id,
    method: "POST",
    resourceType: "xhr",
    url: "https://ligumanagetest.example.com/api/config/datasourceSql/queryPreview?token=x",
  }, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "xhr",
    url: "https://ligumanagetest.example.com/api/user",
  }, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "mainFrame",
    url: "https://ligumanagetest.example.com/logout",
  }, {
    webContentsId: contents.id,
    method: "HEAD",
    resourceType: "xhr",
    url: "https://ligumanagetest.example.com/api/export.csv",
  }]) {
    assert.deepEqual(await authorizeRequest(listener, details), { cancel: true });
  }

  harness.host.close();
  assert.equal(contents.session.webRequest.listener, null);
});

test("Demo network policy permits static assets and exact endpoints below a local context path", async () => {
  const harness = createHarness();
  const manifest = {
    ...manifestFixture(),
    demoUrl: "http://localhost:8081/tha_dummy_manage_war_exploded/techcc-preview.html",
    queryPreviewPath: "/tha_dummy_manage_war_exploded/api/techcc/backend-demo/query",
    authentication: {
      mode: "woo-sso-ticket" as const,
      exchangePath: "/tha_dummy_manage_war_exploded/api/wooLogin",
    },
  };
  await openHarness(harness, { manifest });
  const contents = harness.created[0]!.view.fakeWebContents;
  const listener = contents.session.webRequest.listener;
  assert.ok(listener);

  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "script",
    url: "http://localhost:8081/tha_dummy_manage_war_exploded/js/app.js",
  }), { cancel: false });
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "GET",
    resourceType: "image",
    url: "http://localhost:8081/tha_dummy_manage_war_exploded/images/logo.png",
  }), { cancel: false });
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "POST",
    resourceType: "xhr",
    url: "http://localhost:8081/tha_dummy_manage_war_exploded/api/wooLogin",
  }), { cancel: false });
  assert.deepEqual(await authorizeRequest(listener, {
    webContentsId: contents.id,
    method: "POST",
    resourceType: "xhr",
    url: "http://localhost:8081/tha_dummy_manage_war_exploded/api/techcc/backend-demo/query",
  }), { cancel: false });

  harness.host.close();
});

test("shared partition dispatches per-webContents policies without replacing sibling rules", async () => {
  for (const registerWorkbenchFirst of [true, false]) {
    const sharedWebRequest = new FakeWebRequest();
    const harness = createHarness({ webRequest: sharedWebRequest });
    const registerWorkbench = () => registerWebContentsNetworkPolicy(
      sharedWebRequest as unknown as WebContentsNetworkPolicyPort,
      999,
      (details) => ({ cancel: details.url.endsWith("/blocked-by-workbench") }),
    );
    let disposeWorkbench!: () => void;

    if (registerWorkbenchFirst) disposeWorkbench = registerWorkbench();
    await openHarness(harness);
    if (!registerWorkbenchFirst) disposeWorkbench = registerWorkbench();
    const listener = sharedWebRequest.listener;
    assert.ok(listener);

    assert.deepEqual(await authorizeRequest(listener, {
      webContentsId: 999,
      method: "GET",
      resourceType: "xhr",
      url: "https://ordinary.example.com/blocked-by-workbench",
    }), { cancel: true });
    assert.deepEqual(await authorizeRequest(listener, {
      webContentsId: harness.created[0]!.view.fakeWebContents.id,
      method: "GET",
      resourceType: "xhr",
      url: "https://ligumanagetest.example.com/api/user",
    }), { cancel: true });

    harness.host.close();
    assert.equal(sharedWebRequest.listener, listener);
    assert.deepEqual(await authorizeRequest(listener, {
      webContentsId: 999,
      method: "GET",
      resourceType: "xhr",
      url: "https://ordinary.example.com/blocked-by-workbench",
    }), { cancel: true });
    disposeWorkbench();
    assert.equal(sharedWebRequest.listener, null);
  }
});

test("Demo surface hide/show retains the view while close revokes and destroys it", async () => {
  const harness = createHarness();
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;

  assert.equal(harness.host.hide(), true);
  assert.equal(harness.detached.length, 1);
  assert.equal(harness.destroyed.length, 0);
  assert.equal(harness.host.hide(), true);
  assert.equal(harness.detached.length, 1);
  assert.equal(harness.host.show(), true);
  assert.equal(harness.attached.length, 2);
  assert.equal(harness.host.show(), true);
  assert.equal(harness.attached.length, 2);
  assert.equal(harness.host.close(), true);
  assert.equal(harness.detached.length, 2);
  assert.equal(harness.destroyed.length, 1);
  assert.equal(contents.session.webRequest.listener, null);
  await assert.rejects(
    harness.host.bootstrap(bridgeEvent(contents), {
      protocolVersion: "techcc.backend-demo.v1",
      backendProjectId: "ligu-manage",
      runtimeId: "ligu-vue2-element",
    }),
    /active backend demo/i,
  );
});

test("Demo close still disposes and destroys the surface when detach fails", async () => {
  const harness = createHarness({ detachError: new Error("detach failed") });
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;

  assert.doesNotThrow(() => harness.host.close());
  assert.equal(harness.detached.length, 1);
  assert.equal(harness.destroyed.length, 1);
  assert.equal(contents.session.webRequest.listener, null);
  assert.equal(harness.host.isOpen(), false);
});

test("externally destroyed Demo contents revoke the active surface without double destroy", async () => {
  const harness = createHarness();
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;

  contents.close();
  assert.equal(harness.host.isOpen(), false);
  assert.equal(contents.session.webRequest.listener, null);
  assert.equal(harness.destroyed.length, 0);
  assert.equal(harness.host.show(), false);
});

test("Bridge IPC registration exposes only bootstrap, query and report-event handlers", async () => {
  const harness = createHarness();
  const handlers = new Map<string, (event: BackendDemoBridgeEventLike, input: unknown) => unknown>();
  const removed: string[] = [];
  const dispose = registerBackendDemoBridgeIpc({
    handle(channel, handler) {
      handlers.set(channel, handler);
    },
    removeHandler(channel) {
      handlers.delete(channel);
      removed.push(channel);
    },
  }, harness.host);

  assert.deepEqual([...handlers.keys()].sort(), [
    BACKEND_DEMO_BOOTSTRAP_CHANNEL,
    BACKEND_DEMO_QUERY_CHANNEL,
    BACKEND_DEMO_REPORT_EVENT_CHANNEL,
  ].sort());
  await openHarness(harness);
  const contents = harness.created[0]!.view.fakeWebContents;
  const input = {
    protocolVersion: "techcc.backend-demo.v1",
    backendProjectId: "ligu-manage",
    runtimeId: "ligu-vue2-element",
  };
  const bootstrapped = await handlers.get(BACKEND_DEMO_BOOTSTRAP_CHANNEL)?.(
    bridgeEvent(contents),
    input,
  ) as { sessionId: string };
  assert.equal(bootstrapped.sessionId, "bridge-1");
  await handlers.get(BACKEND_DEMO_REPORT_EVENT_CHANNEL)?.(
    bridgeEvent(contents),
    { type: "ready" },
  );
  assert.equal(harness.runtimeEvents.length, 1);
  dispose();
  assert.deepEqual(removed.sort(), [
    BACKEND_DEMO_BOOTSTRAP_CHANNEL,
    BACKEND_DEMO_QUERY_CHANNEL,
    BACKEND_DEMO_REPORT_EVENT_CHANNEL,
  ].sort());
  assert.equal(handlers.size, 0);
});

test("dedicated preload exposes a narrow bridge without generic IPC or Node capabilities", async () => {
  const source = await readFile("src/electron/backend-demo-preload.cts", "utf8");
  assert.match(source, /exposeInMainWorld\("techCcBackendDemo"/);
  assert.match(source, /bootstrap:/);
  assert.match(source, /reportEvent:/);
  assert.match(source, /query:/);
  assert.match(source, /backend-demo:bootstrap/);
  assert.match(source, /backend-demo:query/);
  assert.match(source, /backend-demo:report-event/);
  assert.doesNotMatch(source, /window\.electron|ipcRenderer\.send|sendSync|shell|fs|child_process|executeJavaScript/);
  assert.equal((source.match(/ipcRenderer\.invoke/g) ?? []).length, 3);
});
