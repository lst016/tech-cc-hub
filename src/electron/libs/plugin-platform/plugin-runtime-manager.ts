import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

import type { PluginInvokeResult, PluginRuntimeModule } from "../../../shared/plugin-sdk/sdk.js";
import type { CanonicalPluginManifest } from "../../../shared/plugin-platform/types.js";
import { discoverPluginPackages, type PluginPackageRegistryRecord } from "./plugin-package-registry.js";
import { PluginRuntimeState } from "./plugin-runtime-state.js";

export type PluginRuntimeManagerOptions = {
  pluginsRoot: string;
  userDataPath: string;
  disabledPluginIds: () => readonly string[];
  invokeHost: (pluginId: string, channel: string, payload: unknown) => Promise<unknown>;
  logger?: (level: "info" | "warn" | "error", message: string, error?: unknown) => void;
};

export type PluginRuntimeSnapshot = {
  pluginId: string;
  status: "loaded" | "error" | "unloaded";
  errorMessage?: string;
};

function defaultLogger(level: "info" | "warn" | "error", message: string, error?: unknown): void {
  const line = `[plugin-runtime] ${message}`;
  if (level === "error") console.error(line, error);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}

async function importRuntimeModule(entryPath: string): Promise<PluginRuntimeModule> {
  // Dynamic import of the plugin's built ESM main. Cache-busting the file URL
  // keeps successive reload() cycles honest in dev without fragile cache
  // invalidation of user modules in the packaged app.
  const url = pathToFileURL(entryPath);
  url.searchParams.set("t", String(Date.now()));
  return await import(url.href) as PluginRuntimeModule;
}

function runtimeEntryPath(record: PluginPackageRegistryRecord): string {
  // Guaranteed non-empty: canonical manifests that declare native-local must
  // carry contributions.runtimeMain; the manifest normalizer enforces this.
  const entry = record.manifest.contributions.runtimeMain;
  if (!entry) {
    throw new Error(`Plugin ${record.manifest.id} is missing contributions.runtimeMain.`);
  }
  return resolve(record.packageRoot, entry);
}

export class PluginRuntimeManager {
  readonly #options: PluginRuntimeManagerOptions;
  readonly #runtimes = new Map<string, PluginRuntimeState>();
  readonly #log: NonNullable<PluginRuntimeManagerOptions["logger"]>;

  constructor(options: PluginRuntimeManagerOptions) {
    this.#options = options;
    this.#log = options.logger ?? defaultLogger;
  }

  snapshot(): PluginRuntimeSnapshot[] {
    return [...this.#runtimes.values()].map((state) => ({
      pluginId: state.pluginId,
      status: state.status.kind,
      ...(state.status.kind === "error" ? { errorMessage: state.status.message } : {}),
    }));
  }

  async start(manifestFilter?: (manifest: CanonicalPluginManifest) => boolean): Promise<void> {
    const disabled = new Set(this.#options.disabledPluginIds().map((id) => id.trim()));
    const discovery = await discoverPluginPackages(this.#options.pluginsRoot);

    for (const failure of discovery.failures) {
      this.#log("warn", `Skipping broken plugin package at ${failure.packageRoot}: ${failure.errors.map((error) => error.message).join("; ")}`);
    }

    for (const record of discovery.records) {
      if (disabled.has(record.manifest.id)) continue;
      if (record.manifest.runtimeClass !== "native-local") continue;
      if (!record.manifest.contributions.runtimeMain) continue;
      if (manifestFilter && !manifestFilter(record.manifest)) continue;
      await this.#activate(record);
    }
  }

  async stop(): Promise<void> {
    const runtimes = [...this.#runtimes.values()].reverse();
    this.#runtimes.clear();
    for (const state of runtimes) {
      try {
        await state.deactivate();
      } catch (error) {
        this.#log("error", `Plugin ${state.pluginId} failed to deactivate.`, error);
      }
    }
  }

  async reload(): Promise<void> {
    await this.stop();
    await this.start();
  }

  async invoke(pluginId: string, channel: string, payload: unknown) {
    const state = this.#runtimes.get(pluginId);
    if (!state) {
      return {
        ok: false as const,
        error: { code: "PLUGIN_NOT_LOADED" as const, message: `Plugin ${pluginId} is not loaded.` },
      };
    }
    return state.invoke(channel, payload);
  }

  async #activate(record: PluginPackageRegistryRecord): Promise<void> {
    const pluginId = record.manifest.id;
    if (this.#runtimes.has(pluginId)) return;

    const state = new PluginRuntimeState({
      pluginId,
      userDataPath: this.#options.userDataPath,
      invokeHost: async <T = unknown>(channel: string, payload?: unknown): Promise<PluginInvokeResult<T>> => ({
        ok: true,
        value: await this.#options.invokeHost(pluginId, channel, payload) as T,
      }),
      logger: {
        info: (message) => this.#log("info", `[${pluginId}] ${message}`),
        warn: (message) => this.#log("warn", `[${pluginId}] ${message}`),
        error: (message, error) => this.#log("error", `[${pluginId}] ${message}`, error),
      },
    });
    this.#runtimes.set(pluginId, state);

    try {
      const entry = runtimeEntryPath(record);
      const module = await importRuntimeModule(entry);
      if (typeof module.activate !== "function") {
        throw new Error(`Plugin ${pluginId} runtime must export activate().`);
      }
      await module.activate(state.shell);

      // Run the optional module-level deactivate after shell onDeactivate
      // callbacks, so the narrowest cleanup happens first.
      if (typeof module.deactivate === "function") {
        state.shell.onDeactivate(() => module.deactivate?.());
      }

      state.markLoaded();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      state.markError(message);
      this.#log("error", `Plugin ${pluginId} failed to activate: ${message}`, error);
    }
  }
}
