/**
 * tech-cc-hub plugin SDK — shared contract between the host and plugin packages.
 *
 * Scope: types only. The host supplies the concrete PluginShell at activate()
 * time; plugin main bundles must mark this module as external and treat the
 * shell as their ONLY channel into host capabilities.
 */

export const PLUGIN_SDK_VERSION = 1 as const;

export type PluginLogger = {
  info(message: string): void;
  warn(message: string): void;
  error(message: string, error?: unknown): void;
};

export type PluginInvokeError = {
  code:
    | "PLUGIN_CHANNEL_NOT_FOUND"
    | "PLUGIN_DISABLED"
    | "PLUGIN_NOT_LOADED"
    | "PLUGIN_HANDLER_ERROR"
    | "PLUGIN_PAYLOAD_INVALID";
  message: string;
};

export type PluginInvokeResult<T = unknown> =
  | { ok: true; value: T }
  | { ok: false; error: PluginInvokeError };

export type PluginInvokeHandler = (payload: unknown) => Promise<unknown> | unknown;

/**
 * The capability surface handed to a native-local plugin at activate() time.
 * Deliberately narrow: no ipcMain, no Electron handles, no host internals.
 */
export type PluginShell = {
  /** Runtime identifier of this plugin instance. */
  readonly pluginId: string;
  /** Absolute path Electron may freely use as a working area for this plugin. */
  readonly userDataPath: string;

  /**
   * Handle channels this plugin OWNS. The host keeps a registry per plugin so
   * the renderer and other plugins can reach it via `pluginHost.invoke`.
   */
  registerChannel(channel: string, handler: PluginInvokeHandler): void;
  unregisterChannel(channel: string): void;

  /**
   * Call host-approved capability channels (e.g. session.* system calls).
   * The whitelist is enforced by the host, not by the plugin.
   */
  invokeHost<T = unknown>(channel: string, payload?: unknown): Promise<PluginInvokeResult<T>>;

  /** Register cleanup to run when the plugin is disabled or reloaded. */
  onDeactivate(callback: () => void | Promise<void>): void;

  logger: PluginLogger;
};

export type PluginActivate = (shell: PluginShell) => Promise<void> | void;

export type PluginRuntimeModule = {
  activate: PluginActivate;
  deactivate?: () => Promise<void> | void;
};
