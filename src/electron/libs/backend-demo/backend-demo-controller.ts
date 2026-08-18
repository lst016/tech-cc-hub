import type { Rectangle } from "electron";
import { z } from "zod";

import {
  assertBackendPageSpecCompatibleWithRuntime,
  backendPageSpecSchema,
  type BackendPageSpec,
} from "../../../shared/backend-demo.js";
import type { BackendDemoRuntimeResolution } from "./backend-demo-service.js";
import type {
  OpenBackendDemoSurfaceInput,
  OpenBackendDemoSurfaceResult,
} from "./backend-demo-surface.js";

const idSchema = z.string().trim().min(1).max(160);
const boundsSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
}).strict();
const sessionIdentityShape = {
  techCcSessionId: idSchema,
  controlSessionId: idSchema.optional(),
};
const withNormalizedControlSessionId = <T extends { techCcSessionId: string; controlSessionId?: string }>(
  input: T,
): T & { controlSessionId: string } => ({
  ...input,
  controlSessionId: input.controlSessionId ?? input.techCcSessionId,
});
const sessionInputSchema = z.object(sessionIdentityShape).strict().transform(withNormalizedControlSessionId);
const boundsInputSchema = z.object({
  ...sessionIdentityShape,
  bounds: boundsSchema,
}).strict().transform(withNormalizedControlSessionId);
const openInputSchema = z.object({
  ...sessionIdentityShape,
  bounds: boundsSchema,
  backendProjectId: idSchema,
  pageSpec: backendPageSpecSchema,
}).strict().transform(withNormalizedControlSessionId);

export type BackendDemoOpenInput = z.input<typeof openInputSchema>;
export type BackendDemoSessionInput = z.input<typeof sessionInputSchema>;
export type BackendDemoBoundsInput = z.input<typeof boundsInputSchema>;
export type ParsedBackendDemoOpenInput = z.output<typeof openInputSchema>;
export type ParsedBackendDemoSessionInput = z.output<typeof sessionInputSchema>;

export function parseBackendDemoSessionInput(input: unknown): ParsedBackendDemoSessionInput {
  return sessionInputSchema.parse(input);
}

export function parseBackendDemoOpenInput(input: unknown): ParsedBackendDemoOpenInput {
  return openInputSchema.parse(input);
}

export interface BackendDemoRuntimeResolver {
  refreshRuntime(backendProjectId: string): Promise<BackendDemoRuntimeResolution>;
}

const OPTIONAL_TEMPLATE_COMPONENT_KINDS = new Set(["search-form", "pagination"]);

function bindPageSpecToRuntime(
  pageSpec: BackendPageSpec,
  runtime: BackendDemoRuntimeResolution["manifest"],
): BackendPageSpec {
  const supportedComponents = new Set(runtime.capabilities.components);
  const removedComponentIds = new Set(
    pageSpec.components
      .filter((component) => (
        OPTIONAL_TEMPLATE_COMPONENT_KINDS.has(component.kind)
        && !supportedComponents.has(component.kind)
      ))
      .map((component) => component.id),
  );
  const useConfigurationTemplate = supportedComponents.has("configuration-template")
    && !supportedComponents.has("table");
  return backendPageSpecSchema.parse({
    ...pageSpec,
    project: {
      ...pageSpec.project,
      runtimeId: runtime.runtimeId,
      runtimeProtocol: runtime.protocolVersion,
    },
    components: pageSpec.components
      .filter((component) => !removedComponentIds.has(component.id))
      .map((component) => (
        useConfigurationTemplate && component.kind === "table"
          ? { ...component, kind: "configuration-template" as const }
          : component
      )),
    layout: {
      ...pageSpec.layout,
      sections: pageSpec.layout.sections.map((section) => ({
        ...section,
        componentIds: section.componentIds.filter((id) => !removedComponentIds.has(id)),
      })),
    },
    actions: pageSpec.actions.filter((action) => (
      !action.targetComponentId || !removedComponentIds.has(action.targetComponentId)
    )),
  });
}

export interface BackendDemoSurfacePort {
  open(input: OpenBackendDemoSurfaceInput): Promise<OpenBackendDemoSurfaceResult>;
  setBounds(bounds: Rectangle): boolean;
  hide(): boolean;
  show(): boolean;
  close(): boolean;
  isOpen(): boolean;
}

export type BackendDemoPageSpecPersistence = (input: {
  techCcSessionId: string;
  pageSpec: BackendPageSpec;
}) => void | Promise<void>;

export type BackendDemoControllerOptions = {
  surface: BackendDemoSurfacePort;
  runtimeResolver: BackendDemoRuntimeResolver;
  beforePresent: () => void | Promise<void>;
  persistPageSpec?: BackendDemoPageSpecPersistence;
};

export class BackendDemoController {
  readonly #surface: BackendDemoSurfacePort;
  readonly #runtimeResolver: BackendDemoRuntimeResolver;
  readonly #beforePresent: () => void | Promise<void>;
  readonly #persistPageSpec?: BackendDemoControllerOptions["persistPageSpec"];
  #activeOwner: ParsedBackendDemoSessionInput | null = null;

  constructor(options: BackendDemoControllerOptions) {
    this.#surface = options.surface;
    this.#runtimeResolver = options.runtimeResolver;
    this.#beforePresent = options.beforePresent;
    this.#persistPageSpec = options.persistPageSpec;
  }

  async open(input: unknown): Promise<OpenBackendDemoSurfaceResult> {
    const parsed = openInputSchema.parse(input);
    if (parsed.pageSpec.project.backendProjectId !== parsed.backendProjectId) {
      throw new Error("Backend Demo PageSpec project does not match the requested project.");
    }

    const runtime = await this.#runtimeResolver.refreshRuntime(parsed.backendProjectId);
    if (runtime.skill.status !== "trusted") {
      throw new Error("Backend Demo requires a trusted project Skill; the current Skill is a candidate.");
    }
    const pageSpec = bindPageSpecToRuntime(parsed.pageSpec, runtime.manifest);
    assertBackendPageSpecCompatibleWithRuntime(pageSpec, runtime.manifest);
    await this.#persistPageSpec?.({
      techCcSessionId: parsed.techCcSessionId,
      pageSpec,
    });
    await this.#beforePresent();

    try {
      const result = await this.#surface.open({
        techCcSessionId: parsed.techCcSessionId,
        manifest: runtime.manifest,
        pageSpec,
        bounds: parsed.bounds,
      });
      this.#activeOwner = {
        techCcSessionId: parsed.techCcSessionId,
        controlSessionId: parsed.controlSessionId,
      };
      return result;
    } catch (error) {
      this.#activeOwner = null;
      throw error;
    }
  }

  setBounds(input: unknown): boolean {
    const parsed = boundsInputSchema.parse(input);
    this.#assertActiveSession(parsed);
    return this.#surface.setBounds(parsed.bounds);
  }

  hide(input: unknown): boolean {
    const parsed = sessionInputSchema.parse(input);
    this.#assertActiveSession(parsed);
    return this.#surface.hide();
  }

  async show(input: unknown): Promise<boolean> {
    const parsed = sessionInputSchema.parse(input);
    this.#assertActiveSession(parsed);
    await this.#beforePresent();
    return this.#surface.show();
  }

  close(input: unknown): boolean {
    const parsed = sessionInputSchema.parse(input);
    this.#assertActiveSession(parsed);
    const closed = this.#surface.close();
    if (closed) this.#activeOwner = null;
    return closed;
  }

  hideForOtherSurface(): boolean {
    if (!this.#activeOwner || !this.#surface.isOpen()) return false;
    return this.#surface.hide();
  }

  closeForWindowLifecycle(): boolean {
    if (!this.#activeOwner || !this.#surface.isOpen()) return false;
    this.#activeOwner = null;
    return this.#surface.close();
  }

  #assertActiveSession(input: ParsedBackendDemoSessionInput): void {
    if (
      !this.#activeOwner
      || this.#activeOwner.techCcSessionId !== input.techCcSessionId
      || this.#activeOwner.controlSessionId !== input.controlSessionId
      || !this.#surface.isOpen()
    ) {
      throw new Error("Backend Demo is not active for this Tech CC session.");
    }
  }
}

export const BACKEND_DEMO_CONTROL_CHANNELS = [
  "backend-demo-control:open",
  "backend-demo-control:set-bounds",
  "backend-demo-control:hide",
  "backend-demo-control:show",
  "backend-demo-control:close",
] as const;

export type BackendDemoControlChannel = typeof BACKEND_DEMO_CONTROL_CHANNELS[number];

export type BackendDemoControlEventLike = {
  sender: unknown;
};

export type BackendDemoControlIpcPort = {
  handle: (
    channel: string,
    handler: (event: BackendDemoControlEventLike, input: unknown) => unknown,
  ) => void;
  removeHandler: (channel: string) => void;
};

export function registerBackendDemoControlIpc(
  ipcMain: BackendDemoControlIpcPort,
  controller: BackendDemoController,
  isAuthorizedRenderer: (event: BackendDemoControlEventLike) => boolean,
): () => void {
  const authorize = (event: BackendDemoControlEventLike): void => {
    if (!isAuthorizedRenderer(event)) {
      throw new Error("Backend Demo control request did not come from the authorized renderer.");
    }
  };
  const handle = (
    channel: BackendDemoControlChannel,
    handler: (input: unknown) => unknown,
  ): void => {
    ipcMain.handle(channel, async (event, input) => {
      authorize(event);
      return await handler(input);
    });
  };

  handle("backend-demo-control:open", async (input) => await controller.open(input));
  handle("backend-demo-control:set-bounds", (input) => controller.setBounds(input));
  handle("backend-demo-control:hide", (input) => controller.hide(input));
  handle("backend-demo-control:show", async (input) => await controller.show(input));
  handle("backend-demo-control:close", (input) => controller.close(input));

  return () => {
    for (const channel of BACKEND_DEMO_CONTROL_CHANNELS) {
      ipcMain.removeHandler(channel);
    }
  };
}
