/**
 * Deterministic, side-effect-free state model for one plugin runtime instance.
 * The manager below owns all side effects; this module keeps load/unload
 * transitions explicit so tests can verify the contract without mocks.
 */

import type {
  PluginInvokeError,
  PluginInvokeHandler,
  PluginInvokeResult,
  PluginShell,
} from "../../../shared/plugin-sdk/sdk.js";

export type PluginRuntimeStatus =
  | { kind: "unloaded" }
  | { kind: "loaded" }
  | { kind: "error"; message: string };

export type PluginRuntimeStateInput = {
  pluginId: string;
  userDataPath: string;
  logger: PluginShell["logger"];
  invokeHost: PluginShell["invokeHost"];
};

type ChannelRegistry = Map<string, PluginInvokeHandler>;

function notFound(channel: string): PluginInvokeError {
  return {
    code: "PLUGIN_CHANNEL_NOT_FOUND",
    message: `Plugin channel is not registered: ${channel}`,
  };
}

function handlerError(channel: string, error: unknown): PluginInvokeError {
  const message = error instanceof Error ? error.message : String(error);
  return {
    code: "PLUGIN_HANDLER_ERROR",
    message: `Plugin channel handler failed: ${channel}: ${message}`,
  };
}

export class PluginRuntimeState {
  readonly pluginId: string;
  readonly #channels: ChannelRegistry = new Map();
  readonly #deactivateCallbacks: Array<() => void | Promise<void>> = [];
  readonly #shell: PluginShell;
  #status: PluginRuntimeStatus = { kind: "unloaded" };

  constructor(input: PluginRuntimeStateInput) {
    this.pluginId = input.pluginId;
    this.#shell = {
      pluginId: input.pluginId,
      userDataPath: input.userDataPath,
      registerChannel: (channel, handler) => this.#channels.set(channel, handler),
      unregisterChannel: (channel) => void this.#channels.delete(channel),
      invokeHost: input.invokeHost,
      onDeactivate: (callback) => { this.#deactivateCallbacks.push(callback); },
      logger: input.logger,
    };
  }

  get status(): PluginRuntimeStatus {
    return this.#status;
  }

  get shell(): PluginShell {
    return this.#shell;
  }

  markLoaded(): void {
    this.#status = { kind: "loaded" };
  }

  markError(message: string): void {
    this.#status = { kind: "error", message };
  }

  async invoke(channel: string, payload: unknown): Promise<PluginInvokeResult> {
    if (this.#status.kind !== "loaded") {
      return {
        ok: false,
        error: this.#status.kind === "error"
          ? { code: "PLUGIN_HANDLER_ERROR", message: `Plugin ${this.pluginId} is in error state: ${this.#status.message}` }
          : { code: "PLUGIN_NOT_LOADED", message: `Plugin ${this.pluginId} is not loaded.` },
      };
    }
    const handler = this.#channels.get(channel);
    if (!handler) return { ok: false, error: notFound(channel) };
    try {
      const value = await handler(payload);
      return { ok: true, value };
    } catch (error) {
      return { ok: false, error: handlerError(channel, error) };
    }
  }

  async deactivate(): Promise<void> {
    if (this.#status.kind !== "loaded") return;
    this.#status = { kind: "unloaded" };
    const callbacks = [...this.#deactivateCallbacks].reverse();
    this.#deactivateCallbacks.length = 0;
    this.#channels.clear();
    for (const callback of callbacks) {
      try {
        await callback();
      } catch (error) {
        this.#shell.logger.error(
          `Plugin ${this.pluginId} deactivate callback failed.`,
          error,
        );
      }
    }
  }
}
