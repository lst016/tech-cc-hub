import type {
  CallbackResponse,
  OnBeforeRequestListenerDetails,
  Rectangle,
  WebContents,
  WebPreferences,
  WebRequest,
} from "electron";
import { z } from "zod";

import {
  BACKEND_DEMO_PROTOCOL,
  assertBackendPageSpecCompatibleWithRuntime,
  assertPreviewQueryResultMatchesQuery,
  backendPageSpecSchema,
  previewQueryRequestSchema,
  previewQueryResultSchema,
  runtimeManifestSchema,
  type BackendPageSpec,
  type BackendRuntimeManifest,
  type PreviewQueryRequest,
  type PreviewQueryResult,
} from "../../../shared/backend-demo.js";
import { BROWSER_WORKBENCH_PARTITION } from "../browser-workbench/browser-workbench-session.js";

export const BACKEND_DEMO_BOOTSTRAP_CHANNEL = "backend-demo:bootstrap";
export const BACKEND_DEMO_REPORT_EVENT_CHANNEL = "backend-demo:report-event";
export const BACKEND_DEMO_QUERY_CHANNEL = "backend-demo:query";
export const BACKEND_DEMO_MAX_PAGE_SPEC_BYTES = 512 * 1024;
export const BACKEND_DEMO_MAX_EVENT_BYTES = 16 * 1024;
export const BACKEND_DEMO_DEFAULT_EVENTS_PER_MINUTE = 60;
export const BACKEND_DEMO_DEFAULT_READY_TIMEOUT_MS = 20_000;

const bootstrapInputSchema = z.object({
  protocolVersion: z.literal(BACKEND_DEMO_PROTOCOL),
  backendProjectId: z.string().trim().min(1).max(160),
  runtimeId: z.string().trim().min(1).max(160),
}).strict();

const browserAuthenticationSchema = z.object({
  mode: z.literal("woo-sso-ticket"),
  // Local Java applications are commonly deployed under a context path, such
  // as /tha_dummy_manage_war_exploded/api/wooLogin.
  exchangePath: z.string().regex(/^\/(?!\/)[A-Za-z0-9/_-]+$/).max(300),
  ticket: z.string().trim().min(1).max(4_096),
}).strict();

export const demoRuntimeEventSchema = z.object({
  type: z.enum([
    "ready",
    "rendered",
    "local-create",
    "local-edit",
    "local-delete",
    "reset",
    "error",
  ]),
  componentId: z.string().trim().min(1).max(160).optional(),
  message: z.string().trim().min(1).max(1_000).optional(),
  localMutationCount: z.number().int().min(0).max(100_000).optional(),
}).strict();

export type DemoRuntimeEvent = z.infer<typeof demoRuntimeEventSchema>;

export type BackendDemoBrowserAuthentication = {
  mode: "woo-sso-ticket";
  exchangePath: string;
  ticket: string;
};

export type BackendDemoWebPreferences = {
  contextIsolation: true;
  nodeIntegration: false;
  nodeIntegrationInWorker: false;
  nodeIntegrationInSubFrames: false;
  sandbox: true;
  webSecurity: true;
  allowRunningInsecureContent: false;
  webviewTag: false;
  navigateOnDragDrop: false;
  safeDialogs: true;
  partition: string;
  preload: string;
};

export function buildBackendDemoWebPreferences(
  preloadPath: string,
): BackendDemoWebPreferences {
  if (!preloadPath.trim()) throw new Error("Backend Demo preload path is required.");
  return {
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
    preload: preloadPath,
  };
}

export type BackendDemoSurfaceViewLike = {
  webContents: WebContents;
  getBounds?: () => Rectangle;
  setBounds: (bounds: Rectangle) => void;
};

export type BackendDemoBridgeEventLike = {
  sender: WebContents;
  senderFrame: {
    routingId: number;
    url: string;
  } | null;
};

export type OpenBackendDemoSurfaceInput = {
  techCcSessionId: string;
  manifest: BackendRuntimeManifest;
  pageSpec: BackendPageSpec;
  bounds: Rectangle;
};

export type OpenBackendDemoSurfaceResult = {
  ok: true;
  techCcSessionId: string;
  backendProjectId: string;
  runtimeId: string;
};

export type BackendDemoSurfaceHostOptions = {
  preloadPath: string;
  createView: (
    preferences: WebPreferences,
    context: { techCcSessionId: string; manifest: BackendRuntimeManifest },
  ) => BackendDemoSurfaceViewLike;
  loadView?: (
    view: BackendDemoSurfaceViewLike,
    url: string,
    context: { techCcSessionId: string; manifest: BackendRuntimeManifest },
  ) => Promise<void>;
  attachView: (view: BackendDemoSurfaceViewLike) => void;
  detachView: (view: BackendDemoSurfaceViewLike) => void;
  destroyView: (view: BackendDemoSurfaceViewLike) => void;
  createBridgeSessionId: () => string;
  now?: () => number;
  onRuntimeEvent?: (input: {
    techCcSessionId: string;
    bridgeSessionId: string;
    event: DemoRuntimeEvent;
  }) => void | Promise<void>;
  queryPreview?: (input: {
    techCcSessionId: string;
    bridgeSessionId: string;
    manifest: BackendRuntimeManifest;
    pageSpec: BackendPageSpec;
    request: PreviewQueryRequest;
  }) => Promise<unknown>;
  createAuthentication?: (input: {
    techCcSessionId: string;
    manifest: BackendRuntimeManifest;
    pageSpec: BackendPageSpec;
  }) => Promise<BackendDemoBrowserAuthentication>;
  maxEventsPerMinute?: number;
  surfaceReadyTimeoutMs?: number;
};

export type WebContentsNetworkPolicyPort = Pick<WebRequest, "onBeforeRequest">;

export type WebContentsNetworkPolicy = (
  details: OnBeforeRequestListenerDetails,
) => CallbackResponse;

type NetworkPolicyDispatcher = {
  policies: Map<number, WebContentsNetworkPolicy>;
  listener: (
    details: OnBeforeRequestListenerDetails,
    callback: (response: CallbackResponse) => void,
  ) => void;
};

const networkPolicyDispatchers = new WeakMap<
  WebContentsNetworkPolicyPort,
  NetworkPolicyDispatcher
>();

export function registerWebContentsNetworkPolicy(
  webRequest: WebContentsNetworkPolicyPort,
  webContentsId: number,
  policy: WebContentsNetworkPolicy,
): () => void {
  if (!Number.isInteger(webContentsId) || webContentsId < 1) {
    throw new Error("A valid webContents ID is required for a network policy.");
  }

  let dispatcher = networkPolicyDispatchers.get(webRequest);
  if (!dispatcher) {
    const policies = new Map<number, WebContentsNetworkPolicy>();
    const listener: NetworkPolicyDispatcher["listener"] = (details, callback) => {
      const activePolicy = typeof details.webContentsId === "number"
        ? policies.get(details.webContentsId)
        : undefined;
      if (!activePolicy) {
        callback({ cancel: false });
        return;
      }
      try {
        callback(activePolicy(details));
      } catch {
        callback({ cancel: true });
      }
    };
    dispatcher = { policies, listener };
    webRequest.onBeforeRequest({ urls: ["<all_urls>"] }, listener);
    networkPolicyDispatchers.set(webRequest, dispatcher);
  }
  if (dispatcher.policies.has(webContentsId)) {
    throw new Error(`A network policy already exists for webContents ${webContentsId}.`);
  }
  dispatcher.policies.set(webContentsId, policy);

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const currentDispatcher = networkPolicyDispatchers.get(webRequest);
    if (!currentDispatcher || currentDispatcher !== dispatcher) return;
    currentDispatcher.policies.delete(webContentsId);
    if (currentDispatcher.policies.size > 0) return;
    webRequest.onBeforeRequest(null);
    networkPolicyDispatchers.delete(webRequest);
  };
}

type BridgeHandshake = {
  id: string;
  frameRoutingId: number;
  frameUrl: string;
  eventTimestamps: number[];
};

type RuntimeReadiness = {
  promise: Promise<void>;
  rendered: () => void;
  failed: (error: Error) => void;
};

function createRuntimeReadiness(timeoutMs: number): RuntimeReadiness {
  let resolvePromise!: () => void;
  let rejectPromise!: (error: Error) => void;
  let settled = false;
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const promise = new Promise<void>((resolve, reject) => {
    resolvePromise = resolve;
    rejectPromise = reject;
  });
  // A surface may be closed while loadURL is still pending. Register a rejection
  // observer immediately so the eventual await in open() never creates a transient
  // unhandled rejection.
  void promise.catch(() => undefined);

  const settle = (error?: Error) => {
    if (settled) return;
    settled = true;
    if (timeout) clearTimeout(timeout);
    timeout = null;
    if (error) rejectPromise(error);
    else resolvePromise();
  };
  timeout = setTimeout(() => {
    settle(new Error(`Backend Demo Runtime did not render within ${timeoutMs}ms.`));
  }, timeoutMs);

  return {
    promise,
    rendered: () => settle(),
    failed: (error) => settle(error),
  };
}

type ActiveDemoSurface = {
  techCcSessionId: string;
  manifest: BackendRuntimeManifest;
  pageSpec: BackendPageSpec;
  view: BackendDemoSurfaceViewLike;
  attached: boolean;
  handshake: BridgeHandshake | null;
  readiness: RuntimeReadiness;
  disposeGuard: () => void;
};

function normalizeBounds(bounds: Rectangle): Rectangle | null {
  const values = [bounds.x, bounds.y, bounds.width, bounds.height];
  if (!values.every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) {
    return null;
  }
  return {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.round(bounds.width),
    height: Math.round(bounds.height),
  };
}

function canonicalUrl(value: string): string {
  return new URL(value).toString();
}

function jsonBytes(input: unknown, label: string): number {
  try {
    return Buffer.byteLength(JSON.stringify(input), "utf8");
  } catch {
    throw new Error(`${label} must be JSON serializable.`);
  }
}

function clonePageSpec(pageSpec: BackendPageSpec): BackendPageSpec {
  return backendPageSpecSchema.parse(JSON.parse(JSON.stringify(pageSpec)) as unknown);
}

function contractsEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function preventDefault(...args: unknown[]): void {
  const event = args[0];
  if (
    typeof event === "object"
    && event !== null
    && "preventDefault" in event
    && typeof event.preventDefault === "function"
  ) {
    event.preventDefault();
  }
}

const staticResourceExtensions = {
  script: [".js", ".mjs"],
  stylesheet: [".css"],
  image: [".avif", ".gif", ".ico", ".jpeg", ".jpg", ".png", ".svg", ".webp"],
  font: [".otf", ".ttf", ".woff", ".woff2"],
  media: [".mp3", ".mp4", ".ogg", ".wav", ".webm"],
} as const;

const staticPathPrefixPattern = /^\/(?:assets|css|fonts|images|img|js|media|static)\//i;
const rootHashedBundlePattern = /^\/[^/]+\.[a-f0-9]{8,}\.(?:css|js)$/i;

function isAllowedStaticRequest(
  details: OnBeforeRequestListenerDetails,
  requestUrl: URL,
  demoUrl: URL,
): boolean {
  const resourceType = details.resourceType as keyof typeof staticResourceExtensions;
  const extensions = staticResourceExtensions[resourceType];
  if (!extensions) return false;
  const pathname = requestUrl.pathname.toLowerCase();
  const demoDirectory = demoUrl.pathname.slice(0, demoUrl.pathname.lastIndexOf("/") + 1)
    .toLowerCase();
  const appRelativePath = demoDirectory !== "/" && pathname.startsWith(demoDirectory)
    ? `/${pathname.slice(demoDirectory.length)}`
    : pathname;
  const hasAllowedPath = staticPathPrefixPattern.test(appRelativePath)
    || appRelativePath === "/favicon.ico"
    || rootHashedBundlePattern.test(appRelativePath);
  return hasAllowedPath && extensions.some((extension) => pathname.endsWith(extension));
}

function installBackendDemoGuard(input: {
  webContents: WebContents;
  demoUrl: string;
  queryPreviewPath: string;
  authenticationExchangePath?: string;
  revokeHandshake: () => void;
  handleDestroyed: () => void;
}): () => void {
  let disposed = false;
  const demoUrl = new URL(input.demoUrl);
  const queryPreviewUrl = new URL(input.queryPreviewPath, demoUrl.origin);
  const authenticationExchangeUrl = input.authenticationExchangePath
    ? new URL(input.authenticationExchangePath, demoUrl.origin)
    : null;

  const requestPolicy = (
    details: OnBeforeRequestListenerDetails,
  ): CallbackResponse => {
    if (disposed) {
      return { cancel: true };
    }

    let requestUrl: URL;
    try {
      requestUrl = new URL(details.url);
    } catch {
      return { cancel: true };
    }
    const method = details.method.toUpperCase();
    const sameOrigin = requestUrl.origin === demoUrl.origin;
    const isRead = method === "GET" || method === "HEAD";
    const isDemoDocument = sameOrigin
      && isRead
      && details.resourceType === "mainFrame"
      && requestUrl.pathname === demoUrl.pathname
      && requestUrl.search === demoUrl.search;
    const isStaticRead = sameOrigin
      && isRead
      && isAllowedStaticRequest(details, requestUrl, demoUrl);
    const isBootstrapRead = sameOrigin
      && method === "GET"
      && details.resourceType === "xhr"
      && requestUrl.search === ""
      && requestUrl.hash === ""
      && (
        requestUrl.pathname === "/api/menu"
        || requestUrl.pathname === "/api/platformComponent/getAllDocs"
      );
    const isExactPreviewQuery = sameOrigin
      && method === "POST"
      && details.resourceType === "xhr"
      && requestUrl.pathname === queryPreviewUrl.pathname
      && requestUrl.search === ""
      && requestUrl.hash === "";
    const isExactAuthenticationExchange = Boolean(authenticationExchangeUrl)
      && sameOrigin
      && method === "POST"
      && details.resourceType === "xhr"
      && requestUrl.pathname === authenticationExchangeUrl!.pathname
      && requestUrl.search === ""
      && requestUrl.hash === "";
    return {
      cancel: !isDemoDocument
        && !isStaticRead
        && !isBootstrapRead
        && !isExactPreviewQuery
        && !isExactAuthenticationExchange,
    };
  };

  const handleWillNavigate = (...args: unknown[]) => {
    input.revokeHandshake();
    const nextUrl = typeof args[1] === "string" ? args[1] : "";
    let isAllowedDemoUrl = false;
    try {
      isAllowedDemoUrl = canonicalUrl(nextUrl) === canonicalUrl(input.demoUrl);
    } catch {
      // Malformed navigation targets are untrusted and must be blocked.
    }
    if (!isAllowedDemoUrl) {
      preventDefault(...args);
    }
  };
  const handleDidStartNavigation = (...args: unknown[]) => {
    const isMainFrame = args[3] === true;
    if (isMainFrame) input.revokeHandshake();
  };

  const disposeNetworkPolicy = registerWebContentsNetworkPolicy(
    input.webContents.session.webRequest,
    input.webContents.id,
    requestPolicy,
  );
  input.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  input.webContents.on("will-attach-webview", preventDefault);
  input.webContents.on("will-navigate", handleWillNavigate);
  input.webContents.on("did-start-navigation", handleDidStartNavigation);
  input.webContents.on("destroyed", input.handleDestroyed);

  return () => {
    if (disposed) return;
    disposed = true;
    disposeNetworkPolicy();
    input.webContents.removeListener("will-attach-webview", preventDefault);
    input.webContents.removeListener("will-navigate", handleWillNavigate);
    input.webContents.removeListener("did-start-navigation", handleDidStartNavigation);
    input.webContents.removeListener("destroyed", input.handleDestroyed);
  };
}

export class BackendDemoSurfaceHost {
  readonly #options: BackendDemoSurfaceHostOptions;
  readonly #now: () => number;
  readonly #maxEventsPerMinute: number;
  readonly #surfaceReadyTimeoutMs: number;
  #active: ActiveDemoSurface | null = null;

  constructor(options: BackendDemoSurfaceHostOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#maxEventsPerMinute = options.maxEventsPerMinute
      ?? BACKEND_DEMO_DEFAULT_EVENTS_PER_MINUTE;
    this.#surfaceReadyTimeoutMs = options.surfaceReadyTimeoutMs
      ?? BACKEND_DEMO_DEFAULT_READY_TIMEOUT_MS;
    if (!Number.isInteger(this.#maxEventsPerMinute) || this.#maxEventsPerMinute < 1) {
      throw new Error("Backend Demo event rate limit must be a positive integer.");
    }
    if (!Number.isInteger(this.#surfaceReadyTimeoutMs) || this.#surfaceReadyTimeoutMs < 1) {
      throw new Error("Backend Demo render timeout must be a positive integer.");
    }
  }

  async open(input: OpenBackendDemoSurfaceInput): Promise<OpenBackendDemoSurfaceResult> {
    const techCcSessionId = input.techCcSessionId.trim();
    if (!techCcSessionId || techCcSessionId.length > 160) {
      throw new Error("A valid Tech CC Hub session ID is required.");
    }
    const bounds = normalizeBounds(input.bounds);
    if (!bounds) throw new Error("Backend Demo bounds are invalid.");
    const manifest = runtimeManifestSchema.parse(input.manifest);
    const pageSpec = backendPageSpecSchema.parse(input.pageSpec);
    assertBackendPageSpecCompatibleWithRuntime(pageSpec, manifest);
    if (jsonBytes(pageSpec, "Backend PageSpec") > BACKEND_DEMO_MAX_PAGE_SPEC_BYTES) {
      throw new Error("Backend PageSpec exceeds the Bridge payload limit.");
    }

    const current = this.#active;
    if (
      current
      && !current.view.webContents.isDestroyed()
      && current.techCcSessionId === techCcSessionId
      && contractsEqual(current.manifest, manifest)
      && contractsEqual(current.pageSpec, pageSpec)
    ) {
      current.view.setBounds(bounds);
      await current.readiness.promise;
      if (this.#active !== current || current.view.webContents.isDestroyed()) {
        throw new Error("Backend Demo surface render was superseded before attachment.");
      }
      // The shared Browser Workbench host can be temporarily claimed by its
      // normal view during a resize. Reassert the Demo view even when our
      // logical attached flag is already true.
      this.#options.attachView(current.view);
      current.attached = true;
      return {
        ok: true,
        techCcSessionId,
        backendProjectId: manifest.backendProjectId,
        runtimeId: manifest.runtimeId,
      };
    }

    this.close();
    const runtimeContext = { techCcSessionId, manifest };
    const view = this.#options.createView(
      buildBackendDemoWebPreferences(this.#options.preloadPath),
      runtimeContext,
    );
    let active: ActiveDemoSurface | null = null;
    const disposeGuard = installBackendDemoGuard({
      webContents: view.webContents,
      demoUrl: manifest.demoUrl,
      queryPreviewPath: manifest.queryPreviewPath,
      authenticationExchangePath: manifest.authentication?.exchangePath,
      revokeHandshake: () => {
        if (active) active.handshake = null;
      },
      handleDestroyed: () => {
        if (active && this.#active === active) {
          this.#teardown(active, false);
        }
      },
    });
    active = {
      techCcSessionId,
      manifest,
      pageSpec,
      view,
      attached: false,
      handshake: null,
      readiness: createRuntimeReadiness(this.#surfaceReadyTimeoutMs),
      disposeGuard,
    };
    this.#active = active;

    let attachAttempted = false;
    try {
      view.setBounds(bounds);
      if (this.#options.loadView) {
        await this.#options.loadView(view, manifest.demoUrl, runtimeContext);
      } else {
        await view.webContents.loadURL(manifest.demoUrl);
      }
      if (this.#active !== active || view.webContents.isDestroyed()) {
        throw new Error("Backend Demo surface load was superseded before attachment.");
      }
      await active.readiness.promise;
      if (this.#active !== active || view.webContents.isDestroyed()) {
        throw new Error("Backend Demo surface render was superseded before attachment.");
      }
      attachAttempted = true;
      this.#options.attachView(view);
      active.attached = true;
    } catch (error) {
      this.#teardown(active, false);
      if (attachAttempted) {
        try {
          this.#options.detachView(view);
        } catch {
          // Destroying the failed surface remains the final cleanup path.
        }
      }
      if (!view.webContents.isDestroyed()) this.#options.destroyView(view);
      throw error;
    }

    return {
      ok: true,
      techCcSessionId,
      backendProjectId: manifest.backendProjectId,
      runtimeId: manifest.runtimeId,
    };
  }

  ownsBrowserNavigation(techCcSessionId: string, url: string): boolean {
    const active = this.#active;
    if (!active || active.techCcSessionId !== techCcSessionId.trim()) return false;
    try {
      return canonicalUrl(url) === canonicalUrl(active.manifest.demoUrl);
    } catch {
      return false;
    }
  }

  async bootstrap(
    event: BackendDemoBridgeEventLike,
    input: unknown,
  ): Promise<{
    sessionId: string;
    pageSpec: BackendPageSpec;
    authentication?: BackendDemoBrowserAuthentication;
  }> {
    if (jsonBytes(input, "Backend Demo bootstrap input") > BACKEND_DEMO_MAX_EVENT_BYTES) {
      throw new Error("Backend Demo bootstrap input exceeds the payload limit.");
    }
    const active = this.#authorizeFrame(event);
    const frameRoutingId = event.senderFrame!.routingId;
    const frameUrl = canonicalUrl(event.senderFrame!.url);
    const request = bootstrapInputSchema.parse(input);
    if (request.backendProjectId !== active.manifest.backendProjectId) {
      throw new Error("Backend Demo project does not match the active surface.");
    }
    if (request.runtimeId !== active.manifest.runtimeId) {
      throw new Error("Backend Demo runtime does not match the active surface.");
    }
    const pageSpec = backendPageSpecSchema.parse(active.pageSpec);
    assertBackendPageSpecCompatibleWithRuntime(pageSpec, active.manifest);
    const bridgeSessionId = this.#options.createBridgeSessionId().trim();
    if (!bridgeSessionId || bridgeSessionId.length > 160) {
      throw new Error("Backend Demo bridge session ID is invalid.");
    }
    const authentication = this.#options.createAuthentication
      ? browserAuthenticationSchema.parse(await this.#options.createAuthentication({
        techCcSessionId: active.techCcSessionId,
        manifest: active.manifest,
        pageSpec,
      }))
      : undefined;
    if (
      authentication
      && (
        !active.manifest.authentication
        || authentication.mode !== active.manifest.authentication.mode
        || authentication.exchangePath !== active.manifest.authentication.exchangePath
      )
    ) {
      throw new Error("Backend Demo browser authentication does not match the active runtime.");
    }
    active.handshake = {
      id: bridgeSessionId,
      frameRoutingId,
      frameUrl,
      eventTimestamps: [],
    };
    return {
      sessionId: bridgeSessionId,
      pageSpec: clonePageSpec(pageSpec),
      ...(authentication ? { authentication } : {}),
    };
  }

  async reportEvent(event: BackendDemoBridgeEventLike, input: unknown): Promise<void> {
    if (jsonBytes(input, "Backend Demo runtime event") > BACKEND_DEMO_MAX_EVENT_BYTES) {
      throw new Error("Backend Demo runtime event exceeds the payload limit.");
    }
    const active = this.#authorizeFrame(event);
    const handshake = active.handshake;
    if (
      !handshake
      || handshake.frameRoutingId !== event.senderFrame!.routingId
      || handshake.frameUrl !== canonicalUrl(event.senderFrame!.url)
    ) {
      throw new Error("Backend Demo bootstrap handshake is required.");
    }
    const runtimeEvent = demoRuntimeEventSchema.parse(input);
    const now = this.#now();
    handshake.eventTimestamps = handshake.eventTimestamps.filter(
      (timestamp) => now - timestamp < 60_000,
    );
    if (handshake.eventTimestamps.length >= this.#maxEventsPerMinute) {
      throw new Error("Backend Demo runtime event rate limit exceeded.");
    }
    handshake.eventTimestamps.push(now);
    await this.#options.onRuntimeEvent?.({
      techCcSessionId: active.techCcSessionId,
      bridgeSessionId: handshake.id,
      event: runtimeEvent,
    });
    if (runtimeEvent.type === "rendered") {
      active.readiness.rendered();
    } else if (runtimeEvent.type === "error") {
      active.readiness.failed(new Error(
        runtimeEvent.message ?? "Backend Demo Runtime failed before rendering.",
      ));
    }
  }

  async queryPreview(
    event: BackendDemoBridgeEventLike,
    input: unknown,
  ): Promise<PreviewQueryResult> {
    if (jsonBytes(input, "Backend Demo query input") > BACKEND_DEMO_MAX_PAGE_SPEC_BYTES) {
      throw new Error("Backend Demo query input exceeds the payload limit.");
    }
    const active = this.#authorizeFrame(event);
    const handshake = this.#requireHandshake(active, event);
    const request = previewQueryRequestSchema.parse(input);
    const pageSpec = active.pageSpec;
    if (
      request.pageSpecId !== pageSpec.id
      || request.revision !== pageSpec.revision
      || request.wooMetadataProjectId !== pageSpec.project.wooMetadataProjectId
      || !contractsEqual(request.dataset, pageSpec.dataset)
    ) {
      throw new Error("Backend Demo query does not match the active PageSpec.");
    }
    const query = pageSpec.queries.find((candidate) => candidate.id === request.query.id);
    if (!query || !contractsEqual(request.query, query)) {
      throw new Error("Backend Demo query contract does not match the active PageSpec.");
    }
    if (request.pageSize > pageSpec.safety.maxRowsPerQuery) {
      throw new Error("Backend Demo query exceeds the active PageSpec row limit.");
    }
    if (!this.#options.queryPreview) {
      throw new Error("Backend Demo query transport is unavailable.");
    }
    const result = previewQueryResultSchema.parse(await this.#options.queryPreview({
      techCcSessionId: active.techCcSessionId,
      bridgeSessionId: handshake.id,
      manifest: active.manifest,
      pageSpec,
      request,
    }));
    assertPreviewQueryResultMatchesQuery(result, query);
    if (
      result.queryRevision !== `${pageSpec.id}:${pageSpec.revision}:${query.id}`
      || result.page !== request.page
      || result.pageSize !== request.pageSize
      || result.rows.length > pageSpec.safety.maxRowsPerQuery
    ) {
      throw new Error("Backend Demo query result does not match the active request.");
    }
    return previewQueryResultSchema.parse(JSON.parse(JSON.stringify(result)) as unknown);
  }

  setBounds(nextBounds: Rectangle): boolean {
    const bounds = normalizeBounds(nextBounds);
    if (!bounds || !this.#active) return false;
    const active = this.#active;
    const currentBounds = active.view.getBounds?.();
    if (
      active.attached
      && currentBounds
      && currentBounds.x === bounds.x
      && currentBounds.y === bounds.y
      && currentBounds.width === bounds.width
      && currentBounds.height === bounds.height
    ) {
      return false;
    }
    if (active.attached) {
      this.#options.attachView(active.view);
    }
    active.view.setBounds(bounds);
    return true;
  }

  hide(): boolean {
    if (!this.#active) return false;
    if (this.#active.attached) {
      this.#options.detachView(this.#active.view);
      this.#active.attached = false;
    }
    return true;
  }

  show(): boolean {
    if (!this.#active || this.#active.view.webContents.isDestroyed()) return false;
    if (!this.#active.attached) {
      this.#options.attachView(this.#active.view);
      this.#active.attached = true;
    }
    return true;
  }

  close(): boolean {
    if (!this.#active) return false;
    this.#teardown(this.#active, true);
    return true;
  }

  isOpen(): boolean {
    return this.#active !== null;
  }

  #authorizeFrame(event: BackendDemoBridgeEventLike): ActiveDemoSurface {
    const active = this.#active;
    if (!active || active.view.webContents.isDestroyed()) {
      throw new Error("No active Backend Demo surface.");
    }
    if (
      event.sender !== active.view.webContents
      || event.sender.id !== active.view.webContents.id
    ) {
      throw new Error("Backend Demo IPC sender is not authorized.");
    }
    const frame = event.senderFrame;
    if (
      !frame
      || frame.routingId !== event.sender.mainFrame.routingId
    ) {
      throw new Error("Backend Demo requests must come from the active main frame.");
    }
    if (canonicalUrl(frame.url) !== canonicalUrl(active.manifest.demoUrl)) {
      throw new Error("Backend Demo frame URL does not match the active Demo URL.");
    }
    return active;
  }

  #requireHandshake(
    active: ActiveDemoSurface,
    event: BackendDemoBridgeEventLike,
  ): BridgeHandshake {
    const handshake = active.handshake;
    if (
      !handshake
      || handshake.frameRoutingId !== event.senderFrame!.routingId
      || handshake.frameUrl !== canonicalUrl(event.senderFrame!.url)
    ) {
      throw new Error("Backend Demo bootstrap handshake is required.");
    }
    return handshake;
  }

  #teardown(active: ActiveDemoSurface, destroy: boolean): void {
    if (this.#active === active) this.#active = null;
    active.readiness.failed(new Error("Backend Demo surface render was superseded."));
    active.handshake = null;
    if (active.attached) {
      try {
        this.#options.detachView(active.view);
      } catch {
        // Continue revoking the guard and destroying the isolated surface.
      } finally {
        active.attached = false;
      }
    }
    active.disposeGuard();
    if (destroy && !active.view.webContents.isDestroyed()) {
      this.#options.destroyView(active.view);
    }
  }
}

export type BackendDemoIpcMainPort = {
  handle: (
    channel: string,
    handler: (event: BackendDemoBridgeEventLike, input: unknown) => unknown,
  ) => void;
  removeHandler: (channel: string) => void;
};

export function registerBackendDemoBridgeIpc(
  ipcMain: BackendDemoIpcMainPort,
  host: BackendDemoSurfaceHost,
): () => void {
  ipcMain.handle(BACKEND_DEMO_BOOTSTRAP_CHANNEL, async (event, input) => (
    await host.bootstrap(event, input)
  ));
  ipcMain.handle(BACKEND_DEMO_REPORT_EVENT_CHANNEL, async (event, input) => {
    await host.reportEvent(event, input);
  });
  ipcMain.handle(BACKEND_DEMO_QUERY_CHANNEL, async (event, input) => (
    await host.queryPreview(event, input)
  ));
  return () => {
    ipcMain.removeHandler(BACKEND_DEMO_BOOTSTRAP_CHANNEL);
    ipcMain.removeHandler(BACKEND_DEMO_REPORT_EVENT_CHANNEL);
    ipcMain.removeHandler(BACKEND_DEMO_QUERY_CHANNEL);
  };
}
