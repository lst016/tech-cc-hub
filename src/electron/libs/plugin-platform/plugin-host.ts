import type { PluginInvokeResult } from "../../../shared/plugin-sdk/sdk.js";
import type { PluginRuntimeManager, PluginRuntimeSnapshot } from "./plugin-runtime-manager.js";

export type PluginHostOptions = {
  manager: PluginRuntimeManager;
  isPluginEnabled: (pluginId: string) => boolean;
};

/**
 * The single IPC boundary the renderer (and host code) uses to reach plugin
 * channels. The host enforces enable-state before delegating to the runtime
 * manager; it never exposes ipcMain or raw Electron handles to plugins.
 */
export class PluginHost {
  readonly #manager: PluginRuntimeManager;
  readonly #isPluginEnabled: PluginHostOptions["isPluginEnabled"];

  constructor(options: PluginHostOptions) {
    this.#manager = options.manager;
    this.#isPluginEnabled = options.isPluginEnabled;
  }

  snapshot(): PluginRuntimeSnapshot[] {
    return this.#manager.snapshot();
  }

  async invoke(pluginId: string, channel: string, payload: unknown): Promise<PluginInvokeResult> {
    if (!this.#isPluginEnabled(pluginId)) {
      return {
        ok: false,
        error: {
          code: "PLUGIN_DISABLED",
          message: `Plugin ${pluginId} is disabled.`,
        },
      };
    }
    return this.#manager.invoke(pluginId, channel, payload);
  }

  async reload(): Promise<void> {
    await this.#manager.reload();
  }
}
