import type { Rectangle } from "electron";

import {
  BackendDemoController,
  parseBackendDemoOpenInput,
  parseBackendDemoSessionInput,
  registerBackendDemoControlIpc,
  type BackendDemoControlEventLike,
  type BackendDemoPageSpecPersistence,
  type BackendDemoRuntimeResolver,
  type BackendDemoSurfacePort,
} from "./backend-demo-controller.js";
import type {
  BackendDemoFetchPort,
  ManagedSkillTrustSnapshot,
} from "./backend-demo-service.js";
import {
  registerBackendDemoBridgeIpc,
  type BackendDemoBridgeEventLike,
  type BackendDemoSurfaceHost,
} from "./backend-demo-surface.js";

export const BACKEND_DEMO_LIFECYCLE_CANCELLED = "Backend Demo open was cancelled by renderer lifecycle.";

type FetchResponseLike = {
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
};

export type AuthenticatedSessionFetchPort = {
  fetch(url: string, init?: RequestInit): Promise<FetchResponseLike>;
};

export function createAuthenticatedBackendDemoFetchPort(
  authenticatedSession: AuthenticatedSessionFetchPort,
): BackendDemoFetchPort {
  return {
    async fetch(url) {
      const response = await authenticatedSession.fetch(url, {
        method: "GET",
        credentials: "include",
        cache: "no-store",
      });
      return {
        status: response.status,
        contentType: response.headers.get("content-type") ?? undefined,
        body: await response.text(),
      };
    },
  };
}

export type ManagedSkillTrustRecord = {
  id: string;
  content_hash: string | null;
  enabled: boolean;
  status: string;
};

export function createManagedSkillTrustSnapshotLoader(
  loadSkills: () => ManagedSkillTrustRecord[],
  loadTagsBySkillId: () => Record<string, string[]>,
): () => Promise<ManagedSkillTrustSnapshot[]> {
  return async () => {
    const skills = loadSkills();
    const tagsBySkillId = loadTagsBySkillId();
    return skills.map((skill) => ({
      id: skill.id,
      contentHash: skill.content_hash,
      enabled: Boolean(skill.enabled),
      status: skill.status,
      tags: tagsBySkillId[skill.id] ?? [],
    }));
  };
}

type LifecycleOpenToken = {
  cancelled: boolean;
  techCcSessionId: string;
  controlSessionId: string;
  surfaceOpenStarted: boolean;
};

function lifecycleCancelled(): Error {
  return new Error(BACKEND_DEMO_LIFECYCLE_CANCELLED);
}

class LifecycleAwareBackendDemoController extends BackendDemoController {
  readonly #surface: BackendDemoSurfacePort;
  readonly #runtimeResolver: BackendDemoRuntimeResolver;
  readonly #beforePresent: () => void | Promise<void>;
  readonly #persistPageSpec?: BackendDemoPageSpecPersistence;
  #pendingOpen: LifecycleOpenToken | null = null;
  #activeToken: LifecycleOpenToken | null = null;
  #activeController: BackendDemoController | null = null;

  constructor(options: {
    surface: BackendDemoSurfacePort;
    runtimeResolver: BackendDemoRuntimeResolver;
    beforePresent: () => void | Promise<void>;
    persistPageSpec?: BackendDemoPageSpecPersistence;
  }) {
    super(options);
    this.#surface = options.surface;
    this.#runtimeResolver = options.runtimeResolver;
    this.#beforePresent = options.beforePresent;
    this.#persistPageSpec = options.persistPageSpec;
  }

  override async open(input: unknown) {
    if (this.#pendingOpen) {
      throw new Error("A Backend Demo open request is already in progress.");
    }
    const { techCcSessionId, controlSessionId } = parseBackendDemoOpenInput(input);
    const token: LifecycleOpenToken = {
      cancelled: false,
      techCcSessionId,
      controlSessionId,
      surfaceOpenStarted: false,
    };
    const assertCurrent = (): void => {
      if (
        token.cancelled
        || (this.#pendingOpen !== token && this.#activeToken !== token)
      ) {
        throw lifecycleCancelled();
      }
    };
    const requestSurface: BackendDemoSurfacePort = {
      open: async (surfaceInput) => {
        assertCurrent();
        token.surfaceOpenStarted = true;
        return await this.#surface.open(surfaceInput);
      },
      setBounds: (bounds) => this.#surface.setBounds(bounds),
      hide: () => this.#surface.hide(),
      show: () => this.#surface.show(),
      close: () => this.#surface.close(),
      isOpen: () => this.#surface.isOpen(),
    };
    const requestController = new BackendDemoController({
      surface: requestSurface,
      runtimeResolver: this.#runtimeResolver,
      persistPageSpec: this.#persistPageSpec,
      beforePresent: async () => {
        assertCurrent();
        this.#surface.hide();
        assertCurrent();
        await this.#beforePresent();
        assertCurrent();
      },
    });
    this.#pendingOpen = token;
    try {
      const result = await requestController.open(input);
      assertCurrent();
      this.#activeToken = token;
      this.#activeController = requestController;
      return result;
    } catch (error) {
      if (token.cancelled || this.#pendingOpen !== token) {
        throw lifecycleCancelled();
      }
      if (token.surfaceOpenStarted && !this.#surface.isOpen()) {
        this.#activeToken = null;
        this.#activeController = null;
      }
      throw error;
    } finally {
      if (this.#pendingOpen === token) this.#pendingOpen = null;
    }
  }

  override setBounds(input: unknown): boolean {
    return this.#requireActiveController().setBounds(input);
  }

  override hide(input: unknown): boolean {
    return this.#requireActiveController().hide(input);
  }

  override async show(input: unknown): Promise<boolean> {
    return await this.#requireActiveController().show(input);
  }

  override close(input: unknown): boolean {
    const parsed = parseBackendDemoSessionInput(input);
    if (this.#pendingOpen) {
      if (this.#pendingOpen.techCcSessionId !== parsed.techCcSessionId) {
        throw new Error("Backend Demo replacement open belongs to another Tech CC session.");
      }
      if (this.#pendingOpen.controlSessionId !== parsed.controlSessionId) {
        throw new Error("Backend Demo replacement open belongs to another control owner.");
      }
      const surfaceOpenStarted = this.#pendingOpen.surfaceOpenStarted;
      this.#cancelPendingOpen();
      if (surfaceOpenStarted) {
        this.#activeToken = null;
        this.#activeController = null;
        this.#surface.close();
      } else if (this.#activeController && this.#surface.isOpen()) {
        this.#surface.show();
      }
      return true;
    }
    const controller = this.#requireActiveController();
    const closed = controller.close(parsed);
    if (closed && this.#activeController === controller) {
      this.#activeToken = null;
      this.#activeController = null;
    }
    return closed;
  }

  override hideForOtherSurface(): boolean {
    const cancelledPending = this.#cancelPendingOpen();
    if (!cancelledPending) {
      return this.#activeController?.hideForOtherSurface() ?? false;
    }
    this.#closeActiveController();
    this.#surface.close();
    return true;
  }

  override closeForWindowLifecycle(): boolean {
    const cancelledPending = this.#cancelPendingOpen();
    const controllerClosed = this.#closeActiveController();
    const surfaceClosed = this.#surface.close();
    return cancelledPending || controllerClosed || surfaceClosed;
  }

  #cancelPendingOpen(): boolean {
    const token = this.#pendingOpen;
    if (!token) return false;
    token.cancelled = true;
    this.#pendingOpen = null;
    return true;
  }

  #closeActiveController(): boolean {
    const controller = this.#activeController;
    this.#activeToken = null;
    this.#activeController = null;
    return controller?.closeForWindowLifecycle() ?? false;
  }

  #requireActiveController(): BackendDemoController {
    if (this.#pendingOpen) {
      throw new Error("Backend Demo controls are unavailable while a replacement open is in progress.");
    }
    if (!this.#activeController) {
      throw new Error("Backend Demo is not active for this Tech CC session.");
    }
    return this.#activeController;
  }
}

export type BackendDemoMainIpcEventLike = {
  sender: unknown;
  senderFrame?: { processId?: unknown; routingId?: unknown } | null;
};

export type BackendDemoMainIpcPort = {
  handle: (
    channel: string,
    handler: (event: BackendDemoMainIpcEventLike, input: unknown) => unknown,
  ) => void;
  removeHandler: (channel: string) => void;
};

export type BackendDemoRendererWebContents = {
  mainFrame: { processId: number; routingId: number };
};

export type BackendDemoBridgeHost = Pick<
  BackendDemoSurfaceHost,
  "bootstrap" | "reportEvent"
> & Partial<Pick<BackendDemoSurfaceHost, "ownsBrowserNavigation">>;

export type BackendDemoMainRuntime = {
  hideForOtherSurface(): boolean;
  closeForWindowLifecycle(): boolean;
  setActiveBounds(bounds: Rectangle): boolean;
  ownsBrowserNavigation(techCcSessionId: string, url: string): boolean;
  dispose(): void;
};

export function createBackendDemoMainRuntime(options: {
  ipcMain: BackendDemoMainIpcPort;
  rendererWebContents: BackendDemoRendererWebContents;
  surface: BackendDemoSurfacePort;
  bridgeHost: BackendDemoBridgeHost;
  runtimeResolver: BackendDemoRuntimeResolver;
  beforePresent: () => void | Promise<void>;
  persistPageSpec?: BackendDemoPageSpecPersistence;
  listProjects: () => Promise<unknown>;
  saveProject: (input: unknown) => Promise<unknown>;
  installSkill?: (input: unknown) => Promise<unknown>;
}): BackendDemoMainRuntime {
  let latestPresentationBounds: Rectangle | null = null;
  const presentationSurface: BackendDemoSurfacePort = {
    open: async (input) => await options.surface.open({
      ...input,
      bounds: latestPresentationBounds ?? input.bounds,
    }),
    setBounds: (bounds) => options.surface.setBounds(bounds),
    hide: () => options.surface.hide(),
    show: () => options.surface.show(),
    close: () => options.surface.close(),
    isOpen: () => options.surface.isOpen(),
  };
  const controller = new LifecycleAwareBackendDemoController({
    surface: presentationSurface,
    runtimeResolver: options.runtimeResolver,
    beforePresent: options.beforePresent,
    persistPageSpec: options.persistPageSpec,
  });
  const isAuthorizedRenderer = (event: BackendDemoMainIpcEventLike): boolean => {
    const senderFrame = event.senderFrame;
    return event.sender === options.rendererWebContents
      && typeof senderFrame?.processId === "number"
      && typeof senderFrame?.routingId === "number"
      && senderFrame.processId === options.rendererWebContents.mainFrame.processId
      && senderFrame.routingId === options.rendererWebContents.mainFrame.routingId;
  };
  const authorize = (event: BackendDemoMainIpcEventLike): void => {
    if (!isAuthorizedRenderer(event)) {
      throw new Error("Backend Demo request did not come from the authorized renderer main frame.");
    }
  };
  const disposers: Array<() => void> = [];
  let disposed = false;
  const handle = (
    channel: string,
    handler: (event: BackendDemoMainIpcEventLike, input: unknown) => unknown,
  ): void => {
    options.ipcMain.handle(channel, handler);
    disposers.push(() => options.ipcMain.removeHandler(channel));
  };

  try {
    registerBackendDemoBridgeIpc({
      handle: (channel, handler) => handle(
        channel,
        (event, input) => handler(event as BackendDemoBridgeEventLike, input),
      ),
      removeHandler: (channel) => options.ipcMain.removeHandler(channel),
    }, options.bridgeHost as BackendDemoSurfaceHost);
    registerBackendDemoControlIpc({
      handle: (channel, handler) => handle(
        channel,
        (event, input) => handler(event as BackendDemoControlEventLike, input),
      ),
      removeHandler: (channel) => options.ipcMain.removeHandler(channel),
    }, controller, (event) => isAuthorizedRenderer(event as BackendDemoMainIpcEventLike));
    handle("backend-demo-project:list", async (event) => {
      authorize(event);
      return await options.listProjects();
    });
    handle("backend-demo-project:save", async (event, input) => {
      authorize(event);
      return await options.saveProject(input);
    });
    if (options.installSkill) {
      handle("backend-demo-skill:install", async (event, input) => {
        authorize(event);
        return await options.installSkill!(input);
      });
    }
  } catch (error) {
    for (const dispose of disposers.reverse()) dispose();
    controller.closeForWindowLifecycle();
    throw error;
  }

  return {
    hideForOtherSurface: () => controller.hideForOtherSurface(),
    closeForWindowLifecycle: () => controller.closeForWindowLifecycle(),
    setActiveBounds: (bounds) => {
      if (bounds.width <= 0 || bounds.height <= 0) {
        return presentationSurface.isOpen() ? presentationSurface.hide() : false;
      }
      latestPresentationBounds = { ...bounds };
      if (!presentationSurface.isOpen()) return false;
      const updated = presentationSurface.setBounds(bounds);
      if (updated) presentationSurface.show();
      return updated;
    },
    ownsBrowserNavigation: (techCcSessionId, url) => (
      options.bridgeHost.ownsBrowserNavigation?.(techCcSessionId, url) ?? false
    ),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      controller.closeForWindowLifecycle();
      for (const dispose of disposers.reverse()) dispose();
    },
  };
}
