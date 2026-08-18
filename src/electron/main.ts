import {
    app,
    BrowserWindow,
    WebContentsView,
    clipboard,
    dialog,
    globalShortcut,
    IpcMainEvent,
    IpcMainInvokeEvent,
    ipcMain,
    Menu,
    nativeImage,
    safeStorage,
    shell,
    session as electronSession,
    systemPreferences,
    desktopCapturer,
    type MessageBoxOptions,
} from "electron"
import log from "electron-log";
import { execSync, spawn } from "child_process";
import type { ChildProcessWithoutNullStreams } from "child_process";
import { randomUUID } from "crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "fs";
import { createServer, type Server } from "http";
import { homedir } from "os";
import { extname, join } from "path";
import { RELEASE_DEFAULT_PERMISSION_MODE } from "../shared/runtime-permissions.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { UnauthorizedError, type OAuthClientProvider, type OAuthDiscoveryState } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import { ipcMainHandle, isDev, DEV_PORT } from "./util.js";
import { registerEmulatorInstallerIpc } from "./libs/emulator-installer/ipc.js";
import { registerEmulatorRemoteIpc } from "./libs/emulator-remote/index.js";
import { getBackendDemoPreloadPath, getPreloadPath, getUIPath, getIconPath } from "./pathResolver.js";
import { getStaticData, pollResources, stopPolling } from "./test.js";
import { handleClientEvent, handleLarkCardAction, sessions, cleanupAllSessions, setChannelReplySender, listStoredSessionsForRenderer, initializeTaskExecutor, initializeNoteRepository, initializeAnnotationStore, registerAnnotationIpcHandlers } from "./ipc-handlers.js";
import { generateSessionTitle } from "./libs/util.js";
import {
  loadApiConfigSettings,
  mergeRendererApiConfigSettings,
  redactApiConfigSettingsForRenderer,
  type ApiConfigSettings,
  saveApiConfigSettings,
  loadGlobalRuntimeConfig,
  onGlobalRuntimeConfigSaved,
  saveGlobalRuntimeConfig,
} from "./libs/config-store.js";
import { setBrowserToolHost } from "./libs/mcp-tools/browser.js";
import { setDbmanageBrowserHost } from "./libs/mcp-tools/dbmanage.js";
import { setDesignToolHost } from "./libs/mcp-tools/design.js";
import { configureDesktopNotifications, focusDesktopWindow } from "./libs/desktop-notifications.js";
import { appAutoUpdater, type AppUpdateStatus } from "./libs/auto-updater/auto-updater.js";
import { startChannelBridge, type ChannelBridgeController } from "./libs/channel/channel-bridge.js";
import { getChannelsRoot } from "./libs/channel/channel-workspace.js";
import { resolveChannelWorkspaceDisplayNames } from "./libs/channel/lark-workspace-label.js";
import { ensureSystemWorkspace } from "./libs/system-workspace.js";
import { getCurrentApiConfig, getEnabledUsableApiConfigs, getGlobalRuntimeEnvConfig, resolveApiConfigForModel, resolveImagePreprocessApiConfig } from "./libs/claude/claude-settings.js";
import { preprocessImageAttachments } from "./libs/image/image-preprocessor.js";
import { generateImages } from "./libs/image/image-generation-client.js";
import { readNativeClipboardImagePayload } from "./libs/clipboard-image.js";
import { toImageGenerationRouteConfig } from "./libs/mcp-tools/image-generation.js";
import {
    CODEX_OAUTH_BASE_URL,
    CODEX_OAUTH_STORED_CREDENTIAL,
    buildCodexRequestHeaders,
    buildCodexResponsesRequest,
    extractCodexModelIdsFromCache,
    getCodexResponsesPath,
    mergeCodexModelIds,
    parseCodexResponsesStream,
    parseCodexOAuthCredential,
    toAnthropicMessageResponse,
} from "./libs/codex/codex-oauth.js";
import {
  CodexRuntimeLoginManager,
  type CodexRuntimeLoginEvent,
  type CodexRuntimeLoginStartInput,
} from "./libs/codex/codex-runtime-login.js";
import {
  CODEX_OAUTH_DEEP_LINK_SCHEME,
  buildCodexOAuthDeepLink,
  findCodexOAuthDeepLink,
} from "./libs/codex/codex-deep-link.js";
import { findWooAuthDeepLink } from "./libs/woo/woo-deep-link.js";
import { setDefaultWooAuthManager, WooAuthManager } from "./libs/woo/woo-auth-manager.js";
import { configureWooAuthAccess, getWooAuthCredentials } from "./libs/woo/woo-auth-accessor.js";
import { BackendDatasetService } from "./libs/backend-dataset/backend-dataset-service.js";
import { loadAgentRuleDocuments, saveUserAgentRuleDocument } from "./libs/agent-rule-docs.js";
import { addKnowledgeDirectory, addKnowledgeFiles, addKnowledgeNote, addKnowledgeUrl, createKnowledgeBase, deleteKnowledgeBase, deleteKnowledgeItems, getKnowledgeItemPreview, getKnowledgeWorkspaceBinding, listKnowledgeBases, listKnowledgeDirectoryEntries, listKnowledgeItemChunks, listKnowledgeItems, reindexFailedKnowledgeItems, reindexKnowledgeDirectory, reindexKnowledgeItem, searchKnowledge, setKnowledgeWorkspaceBinding, startKnowledgeDirectoryWatchers, stopKnowledgeDirectoryWatchers, updateKnowledgeBase } from "./libs/knowledge-base/service.js";
import { handleSkillManagerInvoke, initSkillManager, registerSkillManagerHandlers } from "./libs/skill-manager/ipc-handlers.js";
import { getAllSkills, getTagsMap } from "./libs/skill-manager/db.js";
import { initializeProjectWorkspaceMapStore, getProjectWorkspaceMapStore } from "./libs/teambtion-task/project-workspace-map-store.js";
import { resolveFeishuProjectMcpConfig } from "./libs/teambtion-task/fp-mcp-client.js";
import { registerCronIpcHandlers, IpcCronEventEmitter } from "./libs/cron/cron-ipc-handlers.js";
import { handleGitWorkbenchInvoke, registerGitWorkbenchIpcHandlers } from "./libs/git/index.js";
import {
  getManagedCodeGraphRuntimeInfo,
  getManagedCodeGraphStatus,
  indexManagedCodeGraph,
  isManagedCodeGraphInitialized,
  syncManagedCodeGraph,
} from "./libs/codegraph/managed-codegraph.js";
import {
  getPreviewFileMetadataForRenderer,
  listPreviewDirectoryForRenderer,
  listPreviewFilesForRenderer,
  readPreviewFileForRenderer,
  removePreviewEntryForRenderer,
  renamePreviewEntryForRenderer,
  writePreviewFileForRenderer,
} from "./libs/preview-fs.js";
import { CronService } from "./libs/cron/cron-service.js";
import { CronRepository } from "./libs/cron/cron-repository.js";
import { CronJobExecutor, CronBusyGuard } from "./libs/cron/cron-executor.js";
import { createDedicatedCronTaskSession } from "./libs/cron/cron-task-session.js";
import { setCronService } from "./libs/mcp-tools/cron.js";
import type { ClientEvent, PromptAttachment, ServerEvent } from "./types.js";
import { BrowserWorkbenchManager, type BrowserWorkbenchBounds, type BrowserWorkbenchDialogPolicyMode, type BrowserWorkbenchEvent, type BrowserWorkbenchNetworkLogInput, type BrowserWorkbenchRecordedAction, type BrowserWorkbenchState } from "./browser-manager.js";
import { registerBrowserWorkbenchIpcHandlers } from "./ipc/browser-workbench-ipc.js";
import { selectBrowserWorkbenchEvictionIds } from "./libs/browser-workbench/browser-workbench-retention.js";
import {
  BROWSER_WORKBENCH_PARTITION,
  BrowserWorkbenchViewHost,
} from "./libs/browser-workbench/browser-workbench-session.js";
import {
  createAuthenticatedBackendDemoFetchPort,
  createBackendDemoMainRuntime,
  createManagedSkillTrustSnapshotLoader,
  type BackendDemoMainRuntime,
} from "./libs/backend-demo/backend-demo-main-runtime.js";
import { BackendDemoProjectService, createManagedSkillTrustPort } from "./libs/backend-demo/backend-demo-service.js";
import { BackendDemoStore } from "./libs/backend-demo/backend-demo-store.js";
import { BackendDemoSurfaceHost } from "./libs/backend-demo/backend-demo-surface.js";
import { BackendDemoSkillInstaller } from "./libs/backend-demo/backend-demo-skill-installer.js";
import { createSkillManagerBackendDemoInstallPort } from "./libs/backend-demo/backend-demo-managed-skill-port.js";
import { BackendDemoQueryClient } from "./libs/backend-demo/backend-demo-query-client.js";
import { buildBackendDemoAgentPrompt } from "../shared/backend-demo-agent-prompt.js";
import {
  createBackendPageSpecTemplate,
  createProtocolOnlyBackendRuntimeManifest,
} from "../shared/backend-demo.js";
import { WorkspacePluginManager } from "./libs/workspace-plugins/workspace-plugin-manager.js";
import {
  startWorkspacePluginBridge,
  type WorkspacePluginImageGenerationRequest,
  type WorkspacePluginImageGenerationResult,
} from "./libs/workspace-plugins/workspace-plugin-bridge.js";
import { listPluginPackageCatalog } from "./libs/plugin-platform/plugin-package-registry.js";
import { PluginEnablementStore } from "./libs/plugin-platform/plugin-enablement-store.js";
import { PluginHost } from "./libs/plugin-platform/plugin-host.js";
import { PluginRuntimeManager } from "./libs/plugin-platform/plugin-runtime-manager.js";
import { getGeneratedImagesRoot } from "./libs/image/image-generation-artifacts.js";
import { startDevBackendBridge, DEV_BACKEND_BRIDGE_PORT } from "./dev-backend-bridge.js";
import { buildSessionSlashCommandItems } from "./libs/slash-command-catalog.js";
import { prepareExternalCliCommand, runExternalCli } from "./libs/external-cli.js";
import { searchLarkContacts } from "./libs/lark-contact-search.js";
import {
  searchLarkShareChats,
  searchLarkShareRecipients,
  sendLarkShareMessage,
} from "./libs/lark-message-share.js";
import {
  buildFigmaOfficialActionResult,
  buildNextFigmaOfficialCodexAuthRuntimeConfig,
  buildNextFigmaOfficialDesktopRuntimeConfig,
  buildNextFigmaOfficialAuthStateRuntimeConfig,
  buildNextFigmaOfficialPatRuntimeConfig,
  buildNextFigmaOfficialRuntimeConfig,
  FIGMA_DESKTOP_MCP_URL,
  FIGMA_MCP_URL,
  FIGMA_REST_API_URL,
  FIGMA_REST_TOOL_NAMES,
  type FigmaOfficialOAuthTokens,
  getFigmaOfficialPluginStatusFromConfig,
  parseFigmaCodexOAuthCredentialStore,
  shouldPreserveReadyFigmaOfficialConfigAfterCodexError,
} from "./libs/figma-official-plugin.js";
import { normalizePluginVersion, summarizePluginUpdate, type PluginUpdateSummary } from "./libs/plugin-updates.js";
import { submitFeedbackIssue, type FeedbackSubmitPayload } from "./libs/feedback.js";
import "./libs/claude/claude-settings.js";
import { resolveClaudeCodePluginDetails } from "./libs/claude/claude-code-plugins.js";
import {
  OpenConnectorRuntimeManager,
  type OpenConnectorStatus,
  type OpenConnectorSummary,
  type OpenConnectorTestResult,
} from "./libs/openconnector/openconnector-runtime.js";
import { setOpenConnectorRuntimeManager } from "./libs/openconnector/openconnector-accessor.js";
import { LoginStateBridge } from "./libs/login-bridge/login-bridge.js";
import { registerLoginBridgeIpc } from "./libs/login-bridge/login-bridge-ipc.js";
import { setLoginStateBridge } from "./libs/login-bridge/login-bridge-accessor.js";
import { getWantaCloudSessionState } from "./libs/wanta-cloud/wanta-session.js";
import { WantaCloudAuthManager } from "./libs/wanta-cloud/auth-manager.js";
import { AuthStore as WantaCloudAuthStore } from "./libs/wanta-cloud/auth-store.js";
import { parseSigninCallback } from "./libs/wanta-cloud/browser-login.js";
import { parseConnectionOAuthCallback } from "./libs/wanta-cloud/connection-domain.js";
import { oomolCallbackScheme } from "./libs/wanta-cloud/domain.js";
import { installOomolCorsShim } from "./libs/wanta-cloud/oomol-cors.js";
import { registerProtocolClient as registerWantaCloudProtocolClient } from "./libs/wanta-cloud/protocol.js";
import { clearWantaCloudActiveTeam, setWantaCloudActiveTeam } from "./libs/wanta-cloud/agent-context.js";
import { addServerEventListener, broadcastServerEvent } from "./ipc-handlers.js";
import {
    extractApiModelsFromListPayload,
    extractMiniMaxTextModelsFromListPayload,
    toImportedApiModels,
    type ImportedApiModel,
} from "../shared/models/api-model-metadata.js";
import {
    MINIMAX_ANTHROPIC_BASE_URL,
    MINIMAX_DEFAULT_MODEL,
    MINIMAX_M2_CONTEXT_WINDOW,
    MINIMAX_M3_CONTEXT_WINDOW,
} from "../shared/models/minimax.js";
import {
    BOKE_GATEWAY_BASE_URL,
    resolveSharedApiProviderMode,
    type SharedApiProviderMode,
} from "../shared/models/model-provider-routing.js";
import { fetchBokeEnableGroups } from "../shared/models/model-deployment-kind.js";
import {
  createTechccVisualizationLaunch,
  installTechccVisualizationProtocol,
  registerTechccVisualizationScheme,
} from "./libs/techcc-visualization-protocol.js";
import {
  startModelCatalogSyncScheduler,
  syncManagedModelCatalog,
  type ModelCatalogSyncScheduler,
} from "./libs/model-catalog-sync.js";

let cleanupComplete = false;
let cleanupRunning = false;
let mainWindow: BrowserWindow | null = null;
const DEFAULT_BROWSER_WORKBENCH_SESSION_ID = "global";
const browserWorkbenches = new Map<string, BrowserWorkbenchManager>();
const browserWorkbenchEventListeners = new Set<(event: BrowserWorkbenchEvent) => void>();
const browserWorkbenchViewHost = new BrowserWorkbenchViewHost(() => {
  const window = mainWindow;
  if (!window || window.isDestroyed()) return null;
  return {
    addChildView: (view) => window.contentView.addChildView(view),
    removeChildView: (view) => window.contentView.removeChildView(view),
  };
});
let stopDevBackendBridge: (() => void) | null = null;
let channelBridgeController: ChannelBridgeController | null = null;
let unsubscribeChannelConfig: (() => void) | null = null;
let workspacePluginManager: WorkspacePluginManager | null = null;
let codexRuntimeLoginManager: CodexRuntimeLoginManager | null = null;
let modelCatalogSyncScheduler: ModelCatalogSyncScheduler | null = null;
let wooAuthManager: WooAuthManager | null = null;
let backendDatasetService: BackendDatasetService | null = null;
let backendDemoStore: BackendDemoStore | null = null;
let backendDemoReady: Promise<void> | null = null;
let backendDemoSkillInstaller: BackendDemoSkillInstaller | null = null;
let backendDemoRuntime: BackendDemoMainRuntime | null = null;
let backendDemoBrowserWorkbench: BrowserWorkbenchManager | null = null;
const disabledRuntimePluginIds = new Set<string>();
let pluginRuntimeManager: PluginRuntimeManager | null = null;
let pluginHost: PluginHost | null = null;
let openConnectorRuntimeManager: OpenConnectorRuntimeManager | null = null;
let loginStateBridge: LoginStateBridge | null = null;
let wantaCloudAuthManager: WantaCloudAuthManager | null = null;
let pendingCodexOAuthDeepLinkActivation = false;
let pendingWooAuthDeepLinkActivation = false;
let pendingWantaCloudDeepLinkActivation = false;
const wantaCloudProtocolScheme = oomolCallbackScheme;

registerTechccVisualizationScheme();

function activateCodexOAuthDeepLink(args: readonly string[]): boolean {
  if (!findCodexOAuthDeepLink(args)) return false;
  if (mainWindow && !mainWindow.isDestroyed()) {
    pendingCodexOAuthDeepLinkActivation = false;
    focusDesktopWindow(mainWindow);
  } else {
    pendingCodexOAuthDeepLinkActivation = true;
  }
  return true;
}

function flushPendingCodexOAuthDeepLinkActivation(): void {
  if (!pendingCodexOAuthDeepLinkActivation || !mainWindow || mainWindow.isDestroyed()) return;
  pendingCodexOAuthDeepLinkActivation = false;
  focusDesktopWindow(mainWindow);
}

function activateWooAuthDeepLink(args: readonly string[]): boolean {
  if (!findWooAuthDeepLink(args)) return false;
  if (mainWindow && !mainWindow.isDestroyed()) {
    pendingWooAuthDeepLinkActivation = false;
    focusDesktopWindow(mainWindow);
  } else {
    pendingWooAuthDeepLinkActivation = true;
  }
  return true;
}

function flushPendingWooAuthDeepLinkActivation(): void {
  if (!pendingWooAuthDeepLinkActivation || !mainWindow || mainWindow.isDestroyed()) return;
  pendingWooAuthDeepLinkActivation = false;
  focusDesktopWindow(mainWindow);
}

function findWantaCloudDeepLink(args: readonly string[]): string | undefined {
  for (const value of args) {
    if (
      parseSigninCallback(value, wantaCloudProtocolScheme)
      || parseConnectionOAuthCallback(value, wantaCloudProtocolScheme)
    ) {
      return value;
    }
  }
  return undefined;
}

function activateWantaCloudDeepLink(args: readonly string[]): boolean {
  const deepLink = findWantaCloudDeepLink(args);
  if (!deepLink) return false;

  if (mainWindow && !mainWindow.isDestroyed()) {
    pendingWantaCloudDeepLinkActivation = false;
    focusDesktopWindow(mainWindow);
  } else {
    pendingWantaCloudDeepLinkActivation = true;
  }

  const connectionCallback = parseConnectionOAuthCallback(deepLink, wantaCloudProtocolScheme);
  if (connectionCallback) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("wanta-cloud:connector-oauth-complete", connectionCallback);
    }
    return true;
  }

  void wantaCloudAuthManager?.completeBrowserLoginCallback(deepLink).then(() => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      focusDesktopWindow(mainWindow);
      mainWindow.webContents.send("wanta-cloud:auth-state-changed");
    }
  }).catch((error) => {
    log.error("[openconnector] failed to complete browser login", error instanceof Error ? error.message : String(error));
  });
  return true;
}

function flushPendingWantaCloudDeepLinkActivation(): void {
  if (!pendingWantaCloudDeepLinkActivation || !mainWindow || mainWindow.isDestroyed()) return;
  pendingWantaCloudDeepLinkActivation = false;
  focusDesktopWindow(mainWindow);
}

function registerWooAuthIpcHandlers(): void {
    ipcMain.handle("woo-auth:get-state", async () => wooAuthManager ? await wooAuthManager.getRestoredState() : {
        status: "anonymous",
        user: null,
        hasStoredSession: false,
        challenges: [],
        loginMethods: null,
    });
    ipcMain.handle("woo-auth:restore", async () => {
        if (!wooAuthManager) throw new Error("Woo 登录尚未初始化。");
        return await wooAuthManager.restore();
    });
    ipcMain.handle("woo-auth:get-login-methods", async () => {
        if (!wooAuthManager) throw new Error("Woo 登录尚未初始化。");
        return await wooAuthManager.getLoginMethods();
    });
    ipcMain.handle("woo-auth:login-password", async (_event: IpcMainInvokeEvent, input: { userName?: string; password?: string }) => {
        if (!wooAuthManager) throw new Error("Woo 登录尚未初始化。");
        return await wooAuthManager.loginWithPassword({
            userName: input?.userName?.trim() ?? "",
            password: input?.password ?? "",
        });
    });
    ipcMain.handle("woo-auth:send-email-code", async (_event: IpcMainInvokeEvent, input: { mail?: string }) => {
        if (!wooAuthManager) throw new Error("Woo 登录尚未初始化。");
        await wooAuthManager.sendEmailCode({ mail: input?.mail?.trim() ?? "" });
        return { success: true };
    });
    ipcMain.handle("woo-auth:login-email", async (_event: IpcMainInvokeEvent, input: { mail?: string; code?: string }) => {
        if (!wooAuthManager) throw new Error("Woo 登录尚未初始化。");
        return await wooAuthManager.loginWithEmail({
            mail: input?.mail?.trim() ?? "",
            code: input?.code?.trim() ?? "",
        });
    });
    ipcMain.handle("woo-auth:login-third-party", async () => {
        if (!wooAuthManager) throw new Error("Woo 登录尚未初始化。");
        return await wooAuthManager.loginWithThirdParty(async (url) => {
            await shell.openExternal(url);
        });
    });
    ipcMain.handle("woo-auth:logout", async () => {
        if (!wooAuthManager) throw new Error("Woo 登录尚未初始化。");
        return await wooAuthManager.logout();
    });
}

function registerCodexOAuthProtocolClient(): void {
  if (!app.isPackaged || process.platform !== "darwin") return;
  if (!app.setAsDefaultProtocolClient(CODEX_OAUTH_DEEP_LINK_SCHEME)) {
    log.warn("[codex-runtime-login] Failed to register tech-cc-hub protocol client");
  }
}

function openCodexOAuthDeepLink(event: CodexRuntimeLoginEvent): void {
  if (!app.isPackaged || event.type !== "completed") return;
  const deepLink = buildCodexOAuthDeepLink({
    attemptId: event.attemptId,
    profileId: event.profileId,
  });
  void shell.openExternal(deepLink).catch((error) => {
    log.warn("[codex-runtime-login] Failed to open tech-cc-hub callback:", error instanceof Error ? error.message : String(error));
  });
}

type CodeGraphUiPayload = {
  workspaceRoot?: unknown;
  mode?: unknown;
};

async function getOpenComputerUseVersion(): Promise<string | null> {
  try {
    const result = await runExternalCli("open-computer-use", ["--version"], { timeout: 15_000 });
    const rawVersion = result.stdout.trim() || result.stderr.trim();
    return normalizePluginVersion(rawVersion) ?? (rawVersion ? "installed" : null);
  } catch {
    return null;
  }
}

function getNpmCommand(): string {
  return process.platform === "win32" ? "npm.cmd" : "npm";
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function resolveCodeGraphWorkspaceRoot(payload: unknown): string {
  const request = payload && typeof payload === "object" ? payload as CodeGraphUiPayload : {};
  const workspaceRoot = typeof request.workspaceRoot === "string" ? request.workspaceRoot.trim() : "";
  if (!workspaceRoot) {
    throw new Error("workspaceRoot is required.");
  }
  if (!existsSync(workspaceRoot)) {
    throw new Error(`workspaceRoot does not exist: ${workspaceRoot}`);
  }
  return workspaceRoot;
}

async function handleCodeGraphUiInvoke(channel: string, payload: unknown): Promise<unknown> {
  if (channel === "codegraph:status") {
    const workspaceRoot = resolveCodeGraphWorkspaceRoot(payload);
    return { success: true, status: await getManagedCodeGraphStatus(workspaceRoot) };
  }
  if (channel === "codegraph:sync") {
    const workspaceRoot = resolveCodeGraphWorkspaceRoot(payload);
    const request = payload && typeof payload === "object" ? payload as CodeGraphUiPayload : {};
    const initialized = isManagedCodeGraphInitialized(workspaceRoot);
    const mode = request.mode === "index" || !initialized ? "index" : "sync";
    const result = mode === "index"
      ? await indexManagedCodeGraph(workspaceRoot)
      : await syncManagedCodeGraph(workspaceRoot);
    return {
      success: true,
      mode,
      result,
      status: await getManagedCodeGraphStatus(workspaceRoot),
    };
  }
  throw new Error(`Unsupported CodeGraph UI channel: ${channel}`);
}

async function getOpenComputerUseLatestVersion(): Promise<string> {
  const result = await runExternalCli(getNpmCommand(), ["view", "open-computer-use", "version"], { timeout: 60_000 });
  const latestVersion = normalizePluginVersion(result.stdout.trim() || result.stderr.trim());
  if (!latestVersion) {
    throw new Error("npm registry did not return an open-computer-use version.");
  }
  return latestVersion;
}

type OpenComputerUsePermissionStatus = {
  platform: NodeJS.Platform;
  required: boolean;
  accessibility: "granted" | "missing" | "not-required" | "unknown";
  screenRecording: "granted" | "missing" | "not-required" | "unknown";
  needsUserAction: boolean;
  openedSystemSettings: boolean;
};

type OpenComputerUsePluginStatus = PluginUpdateSummary & {
  installed: boolean;
  connected: boolean;
  version?: string;
  permissions: OpenComputerUsePermissionStatus;
};

type OpenComputerUsePluginActionResult = OpenComputerUsePluginStatus & {
  success: boolean;
  message: string;
  error?: string;
};

function macPrivacyPaneUrl(kind: "accessibility" | "screen-recording"): string {
  return kind === "accessibility"
    ? "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
    : "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";
}

async function prepareOpenComputerUsePermissions(options: { prompt?: boolean; openSettings?: boolean } = {}): Promise<OpenComputerUsePermissionStatus> {
  if (process.platform !== "darwin") {
    return {
      platform: process.platform,
      required: false,
      accessibility: "not-required",
      screenRecording: "not-required",
      needsUserAction: false,
      openedSystemSettings: false,
    };
  }

  let accessibility: OpenComputerUsePermissionStatus["accessibility"] = "unknown";
  let screenRecording: OpenComputerUsePermissionStatus["screenRecording"] = "unknown";
  let openedSystemSettings = false;

  try {
    accessibility = systemPreferences.isTrustedAccessibilityClient(Boolean(options.prompt)) ? "granted" : "missing";
  } catch {
    accessibility = "unknown";
  }

  try {
    const screenStatus = systemPreferences.getMediaAccessStatus("screen");
    screenRecording = screenStatus === "granted" ? "granted" : "missing";
  } catch {
    screenRecording = "unknown";
  }

  if (options.prompt && screenRecording !== "granted") {
    try {
      await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 1, height: 1 },
      });
      const refreshedScreenStatus = systemPreferences.getMediaAccessStatus("screen");
      screenRecording = refreshedScreenStatus === "granted" ? "granted" : "missing";
    } catch {
      screenRecording = "missing";
    }
  }

  if (options.openSettings) {
    if (accessibility !== "granted") {
      await shell.openExternal(macPrivacyPaneUrl("accessibility"));
      openedSystemSettings = true;
    }
    if (screenRecording !== "granted") {
      setTimeout(() => {
        void shell.openExternal(macPrivacyPaneUrl("screen-recording"));
      }, accessibility !== "granted" ? 900 : 0);
      openedSystemSettings = true;
    }
  }

  return {
    platform: process.platform,
    required: true,
    accessibility,
    screenRecording,
    needsUserAction: accessibility !== "granted" || screenRecording !== "granted",
    openedSystemSettings,
  };
}

async function installOpenComputerUsePlugin(): Promise<{ success: boolean; installed: boolean; connected: boolean; version?: string; message: string; error?: string; permissions: OpenComputerUsePermissionStatus }> {
  const existingVersion = await getOpenComputerUseVersion();
  if (existingVersion) {
    const permissions = await prepareOpenComputerUsePermissions({ prompt: true, openSettings: true });
    connectOpenComputerUsePlugin(existingVersion, permissions);
    return {
      success: true,
      installed: true,
      connected: !permissions.needsUserAction,
      version: existingVersion,
      permissions,
      message: permissions.needsUserAction
        ? "Open Computer Use 已安装，已写入 MCP；macOS 还需要授权 Accessibility 和 Screen Recording。"
        : "Open Computer Use 已安装并接入。",
    };
  }

  const npmCommand = process.platform === "win32" ? "npm.cmd" : "npm";
  try {
    await runExternalCli(npmCommand, ["install", "-g", "open-computer-use"], { timeout: 300_000 });
    const version = await getOpenComputerUseVersion();
    const permissions = await prepareOpenComputerUsePermissions({ prompt: true, openSettings: true });
    connectOpenComputerUsePlugin(version ?? "installed", permissions);
    return {
      success: true,
      installed: true,
      connected: !permissions.needsUserAction,
      version: version ?? undefined,
      permissions,
      message: permissions.needsUserAction
        ? "Open Computer Use 安装完成，已写入 MCP；macOS 还需要授权 Accessibility 和 Screen Recording。"
        : "Open Computer Use 安装完成并接入。",
    };
  } catch (error) {
    const permissions = await prepareOpenComputerUsePermissions();
    return {
      success: false,
      installed: false,
      connected: false,
      message: "Open Computer Use 安装或接入失败。",
      permissions,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function getOpenComputerUsePluginStatus(): Promise<OpenComputerUsePluginStatus> {
  const version = await getOpenComputerUseVersion();
  const permissions = await prepareOpenComputerUsePermissions();
  const config = loadGlobalRuntimeConfig();
  const plugins = isPlainObject(config.plugins) ? config.plugins : {};
  const mcpServers = isPlainObject(config.mcpServers) ? config.mcpServers : {};
  const pluginConfig = isPlainObject(plugins["open-computer-use"]) ? plugins["open-computer-use"] : {};
  const mcpConfig = isPlainObject(mcpServers["open-computer-use"]) ? mcpServers["open-computer-use"] : {};
  const hasMcpConfig = pluginConfig.enabled === true && mcpConfig.command === "open-computer-use";
  return {
    installed: Boolean(version),
    connected: Boolean(version) && hasMcpConfig && !permissions.needsUserAction,
    version: version ?? undefined,
    permissions,
    ...summarizePluginUpdate({ currentVersion: version }),
  };
}

async function checkOpenComputerUsePluginUpdate(): Promise<OpenComputerUsePluginStatus> {
  const status = await getOpenComputerUsePluginStatus();
  const updateCheckedAt = Date.now();
  try {
    const latestVersion = await getOpenComputerUseLatestVersion();
    return {
      ...status,
      ...summarizePluginUpdate({
        currentVersion: status.version,
        latestVersion,
        updateCheckedAt,
      }),
    };
  } catch (error) {
    return {
      ...status,
      ...summarizePluginUpdate({
        currentVersion: status.version,
        updateError: getErrorMessage(error),
        updateCheckedAt,
      }),
    };
  }
}

async function updateOpenComputerUsePlugin(): Promise<OpenComputerUsePluginActionResult> {
  const beforeVersion = await getOpenComputerUseVersion();
  if (!beforeVersion) {
    const installResult = await installOpenComputerUsePlugin();
    const updateCheckedAt = Date.now();
    try {
      const latestVersion = await getOpenComputerUseLatestVersion();
      return {
        ...installResult,
        ...summarizePluginUpdate({
          currentVersion: installResult.version,
          latestVersion,
          updateCheckedAt,
        }),
      };
    } catch (error) {
      return {
        ...installResult,
        ...summarizePluginUpdate({
          currentVersion: installResult.version,
          updateError: getErrorMessage(error),
          updateCheckedAt,
        }),
      };
    }
  }

  try {
    await runExternalCli(getNpmCommand(), ["install", "-g", "open-computer-use@latest"], { timeout: 300_000 });
    const version = await getOpenComputerUseVersion();
    const permissions = await prepareOpenComputerUsePermissions({ prompt: true, openSettings: true });
    connectOpenComputerUsePlugin(version ?? "installed", permissions);
    const updateCheckedAt = Date.now();
    const latestVersion = await getOpenComputerUseLatestVersion().catch(() => version ?? undefined);
    return {
      success: true,
      installed: true,
      connected: !permissions.needsUserAction,
      version: version ?? undefined,
      permissions,
      ...summarizePluginUpdate({
        currentVersion: version,
        latestVersion,
        updateCheckedAt,
      }),
      message: permissions.needsUserAction
        ? "Open Computer Use 已更新并写入 MCP，macOS 还需要授权 Accessibility 和 Screen Recording。"
        : "Open Computer Use 已更新到最新版本并接入。",
    };
  } catch (error) {
    const permissions = await prepareOpenComputerUsePermissions();
    return {
      success: false,
      installed: true,
      connected: false,
      version: beforeVersion,
      permissions,
      ...summarizePluginUpdate({
        currentVersion: beforeVersion,
        updateError: getErrorMessage(error),
        updateCheckedAt: Date.now(),
      }),
      message: "Open Computer Use 更新失败。",
      error: getErrorMessage(error),
    };
  }
}

function connectOpenComputerUsePlugin(version: string, permissions: OpenComputerUsePermissionStatus): void {
  const current = loadGlobalRuntimeConfig();
  const currentPlugins = isPlainObject(current.plugins) ? current.plugins : {};
  const currentMcpServers = isPlainObject(current.mcpServers) ? current.mcpServers : {};
  const permissionsReady = !permissions.needsUserAction;
  saveGlobalRuntimeConfig({
    ...current,
    plugins: {
      ...currentPlugins,
      "open-computer-use": {
        id: "open-computer-use",
        name: "Open Computer Use",
        kind: "mcp-plugin",
        source: {
          type: "github",
          repo: "iFurySt/open-codex-computer-use",
          path: "plugins/open-computer-use",
        },
        enabled: true,
        installed: true,
        connected: permissionsReady,
        permissionStatus: permissions,
        version,
        updatedAt: Date.now(),
      },
    },
    mcpServers: {
      ...currentMcpServers,
      "open-computer-use": {
        type: "stdio",
        command: "open-computer-use",
        args: ["mcp"],
      },
    },
  });
}

async function getFigmaOfficialPluginStatus() {
  const config = loadGlobalRuntimeConfig();
  const status = getFigmaOfficialPluginStatusFromConfig(config);
  if (status.mode !== "desktop") {
    return status;
  }

  const available = await isFigmaDesktopMcpAvailable();
  if (available === status.connected) {
    return status;
  }

  const nextConfig = buildNextFigmaOfficialDesktopRuntimeConfig(config, {
    available,
    error: available ? null : buildFigmaDesktopUnavailableMessage(),
  });
  saveGlobalRuntimeConfig(nextConfig);
  return getFigmaOfficialPluginStatusFromConfig(nextConfig);
}

function installFigmaOfficialPlugin() {
  const nextConfig = buildNextFigmaOfficialRuntimeConfig(loadGlobalRuntimeConfig());
  saveGlobalRuntimeConfig(nextConfig);
  return buildFigmaOfficialActionResult(nextConfig);
}

async function connectFigmaDesktopOfficialPlugin() {
  const available = await isFigmaDesktopMcpAvailable();
  const error = available ? null : buildFigmaDesktopUnavailableMessage();
  const nextConfig = buildNextFigmaOfficialDesktopRuntimeConfig(loadGlobalRuntimeConfig(), { available, error });
  saveGlobalRuntimeConfig(nextConfig);
  return {
    ...getFigmaOfficialPluginStatusFromConfig(nextConfig),
    success: available,
    message: available
      ? "已切换到 Figma Desktop MCP。也可以随时改用 Figma Token / REST API。"
      : error,
  };
}

type FigmaPatProfile = {
  id?: string;
  email?: string;
  handle?: string;
};

async function connectFigmaPatOfficialPlugin(tokenInput: unknown) {
  const token = typeof tokenInput === "string" ? tokenInput.trim() : "";
  if (!token) {
    const currentConfig = loadGlobalRuntimeConfig();
    return {
      ...getFigmaOfficialPluginStatusFromConfig(currentConfig),
      success: false,
      message: "请先输入 Figma Personal Access Token。",
      error: "empty-figma-token",
    };
  }

  try {
    const profile = await fetchFigmaPatProfile(token);
    const accountLabel = [profile.handle, profile.email, profile.id].find((item) => typeof item === "string" && item.trim())?.trim();
    const nextConfig = buildNextFigmaOfficialPatRuntimeConfig(loadGlobalRuntimeConfig(), token, {
      accountLabel,
      tools: [...FIGMA_REST_TOOL_NAMES],
    });
    saveGlobalRuntimeConfig(nextConfig);
    return {
      ...getFigmaOfficialPluginStatusFromConfig(nextConfig),
      success: true,
      message: accountLabel
        ? `Figma Token 校验通过，已接入 ${accountLabel}。`
        : "Figma Token 校验通过，已接入 Figma REST API。",
    };
  } catch (error) {
    const message = getErrorMessage(error);
    return {
      ...getFigmaOfficialPluginStatusFromConfig(loadGlobalRuntimeConfig()),
      success: false,
      message,
      error: message,
    };
  }
}

async function fetchFigmaPatProfile(token: string): Promise<FigmaPatProfile> {
  const response = await fetch(`${FIGMA_REST_API_URL}/me`, {
    method: "GET",
    headers: {
      Accept: "application/json",
      "X-Figma-Token": token,
    },
  });
  const bodyText = await response.text();
  const body = parseJsonResponse(bodyText);
  if (!response.ok) {
    const detail = getFigmaRestErrorDetail(body, bodyText);
    throw new Error(`Figma Token 校验失败（${response.status}）：${detail}`);
  }
  if (!isPlainObject(body)) {
    return {};
  }
  return {
    id: typeof body.id === "string" ? body.id : undefined,
    email: typeof body.email === "string" ? body.email : undefined,
    handle: typeof body.handle === "string" ? body.handle : undefined,
  };
}

function parseJsonResponse(text: string): unknown {
  if (!text.trim()) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function getFigmaRestErrorDetail(body: unknown, fallback: string): string {
  if (isPlainObject(body)) {
    if (typeof body.err === "string") return body.err;
    if (typeof body.message === "string") return body.message;
    if (typeof body.status === "string") return body.status;
  }
  return fallback.trim() || "Token 无效或没有权限";
}

async function isFigmaDesktopMcpAvailable(timeoutMs = 900): Promise<boolean> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(FIGMA_DESKTOP_MCP_URL, {
      method: "GET",
      signal: controller.signal,
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function buildFigmaDesktopUnavailableMessage() {
  return [
    "未检测到 Figma Desktop MCP。",
    "请安装/打开 Figma 桌面版，打开一个设计文件，切到 Dev Mode，然后启用 Desktop MCP Server。",
    `启用后本地服务应监听 ${FIGMA_DESKTOP_MCP_URL}。`,
  ].join(" ");
}

const CODEX_MCP_FILE_CREDENTIAL_STORE_CONFIG = "mcp_oauth_credentials_store=\"file\"";
const CODEX_FIGMA_LOGIN_TIMEOUT_MS = 5 * 60_000;

function getCodexCommand(): string {
  const explicit = process.env.CODEX_CLI_PATH?.trim();
  if (explicit) {
    return explicit;
  }

  const candidates = [
    join(homedir(), "bin", "codex"),
    "/Applications/Codex.app/Contents/Resources/codex",
  ];
  return candidates.find((candidate) => existsSync(candidate)) ?? "codex";
}

function getCodexHomePath(): string {
  return process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
}

function getCodexMcpCredentialsPath(): string {
  return join(getCodexHomePath(), ".credentials.json");
}

function readCodexFigmaOAuthCredentials(): FigmaOfficialOAuthTokens | null {
  const credentialsPath = getCodexMcpCredentialsPath();
  if (!existsSync(credentialsPath)) {
    return null;
  }

  try {
    const parsed = JSON.parse(readFileSync(credentialsPath, "utf8")) as unknown;
    return parseFigmaCodexOAuthCredentialStore(parsed);
  } catch (error) {
    console.error("[figma-official] failed to read Codex MCP credentials:", error);
    return null;
  }
}

function isUsableFigmaOAuth(oauth: FigmaOfficialOAuthTokens | null): oauth is FigmaOfficialOAuthTokens {
  if (!oauth?.access_token) {
    return false;
  }
  return typeof oauth.expiresAt !== "number" || oauth.expiresAt > Date.now() + 60_000;
}

async function hasCodexFigmaMcpServer(): Promise<boolean> {
  try {
    await runExternalCli(getCodexCommand(), ["mcp", "get", "figma"], { timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

async function listFigmaRemoteToolsWithAccessToken(accessToken: string) {
  const client = new Client({ name: "tech-cc-hub", version: app.getVersion() }, { capabilities: {} });
  const transport = new StreamableHTTPClientTransport(new URL(FIGMA_MCP_URL), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
  try {
    await client.connect(transport);
    const tools = await client.listTools();
    return tools.tools;
  } finally {
    await transport.close().catch(() => undefined);
  }
}

function extractFigmaMcpToolNames(tools: unknown): string[] {
  if (!Array.isArray(tools)) {
    return [];
  }

  return Array.from(new Set(
    tools
      .map((tool) => isPlainObject(tool) && typeof tool.name === "string" ? tool.name.trim() : "")
      .filter(Boolean),
  ));
}

function extractFigmaMcpAuthorizationUrl(text: string): string | null {
  const match = text.match(/https:\/\/www\.figma\.com\/oauth\/mcp\?[^\s"'<>]+/i);
  return match?.[0] ?? null;
}

async function openFigmaAuthorizationUrlInChrome(authUrl: string): Promise<void> {
  clipboard.writeText(authUrl);
  if (process.platform === "darwin") {
    try {
      await runExternalCli("open", ["-a", "Google Chrome", authUrl], { timeout: 5_000 });
      return;
    } catch (error) {
      console.warn("[figma-official] failed to open Google Chrome, falling back to default browser:", error);
    }
  }
  await shell.openExternal(authUrl);
}

function presentCodexFigmaAuthorizationUrl(authUrl: string): void {
  void openFigmaAuthorizationUrlInChrome(authUrl);
  const messageBoxOptions: MessageBoxOptions = {
    type: "info",
    buttons: ["知道了"],
    defaultId: 0,
    title: "Figma Codex 授权链接已打开",
    message: "已用 Chrome 打开 Figma 官方 OAuth 授权链接",
    detail: [
      "链接也已复制到剪贴板。",
      "请在 Chrome 中点击 Agree & Allow Access；授权完成后 tech-cc-hub 会继续接入远程 MCP。",
      "",
      authUrl,
    ].join("\n"),
  };
  void (mainWindow
    ? dialog.showMessageBox(mainWindow, messageBoxOptions)
    : dialog.showMessageBox(messageBoxOptions));
}

function runCodexFigmaOAuthLoginWithFileCredentials(needsAdd: boolean): Promise<string> {
  const args = needsAdd
    ? ["mcp", "add", "-c", CODEX_MCP_FILE_CREDENTIAL_STORE_CONFIG, "figma", "--url", FIGMA_MCP_URL]
    : ["mcp", "login", "figma", "-c", CODEX_MCP_FILE_CREDENTIAL_STORE_CONFIG];
  const prepared = prepareExternalCliCommand(getCodexCommand(), args);

  return new Promise((resolve, reject) => {
    let output = "";
    let openedAuthUrl = false;
    let settled = false;
    const child = spawn(prepared.command, prepared.args, {
      cwd: homedir(),
      env: prepared.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      windowsVerbatimArguments: prepared.windowsVerbatimArguments,
    });

    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error("Codex Figma OAuth timed out. 请重新点击 Codex 授权接入。"));
    }, CODEX_FIGMA_LOGIN_TIMEOUT_MS);

    const onData = (data: Buffer) => {
      const chunk = data.toString("utf8");
      output += chunk;
      const authUrl = openedAuthUrl ? null : extractFigmaMcpAuthorizationUrl(output);
      if (authUrl) {
        openedAuthUrl = true;
        presentCodexFigmaAuthorizationUrl(authUrl);
      }
    };

    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (code === 0) {
        resolve(output);
        return;
      }
      reject(new Error(`Codex Figma OAuth failed with exit code ${code ?? "unknown"}: ${output.trim()}`));
    });
  });
}

async function connectFigmaCodexOfficialPlugin() {
  try {
    const initialConfig = loadGlobalRuntimeConfig();
    const initialStatus = getFigmaOfficialPluginStatusFromConfig(initialConfig);
    if (initialStatus.status !== "ready" || initialStatus.mode !== "remote") {
      const baseConfig = buildNextFigmaOfficialRuntimeConfig(initialConfig);
      saveGlobalRuntimeConfig(baseConfig);
    }

    let oauth = readCodexFigmaOAuthCredentials();
    if (!isUsableFigmaOAuth(oauth)) {
      const hasServer = await hasCodexFigmaMcpServer();
      await runCodexFigmaOAuthLoginWithFileCredentials(!hasServer);
      oauth = readCodexFigmaOAuthCredentials();
    }

    if (!isUsableFigmaOAuth(oauth)) {
      throw new Error("未找到可用的 Codex file-store Figma OAuth 凭据，请重新完成 Figma 授权。");
    }

    const tools = await listFigmaRemoteToolsWithAccessToken(oauth.access_token);
    const toolNames = extractFigmaMcpToolNames(tools);
    const nextConfig = buildNextFigmaOfficialCodexAuthRuntimeConfig(loadGlobalRuntimeConfig(), oauth, Date.now(), toolNames);
    saveGlobalRuntimeConfig(nextConfig);
    return {
      ...getFigmaOfficialPluginStatusFromConfig(nextConfig),
      success: true,
      message: `已通过 Codex 官方 OAuth 接入 Figma 远程 MCP，并检测到 ${toolNames.length} 个工具。`,
    };
  } catch (error) {
    const message = getErrorMessage(error);
    const currentConfig = loadGlobalRuntimeConfig();
    const currentStatus = getFigmaOfficialPluginStatusFromConfig(currentConfig);
    if (shouldPreserveReadyFigmaOfficialConfigAfterCodexError(currentConfig, message)) {
      return {
        ...currentStatus,
        success: false,
        message,
        error: message,
      };
    }

    const state = /expired|过期/i.test(message) ? "auth-expired" : "needs-auth";
    const nextConfig = buildNextFigmaOfficialAuthStateRuntimeConfig(currentConfig, state, {
      error: message,
      oauth: null,
    });
    saveGlobalRuntimeConfig(nextConfig);
    return {
      ...getFigmaOfficialPluginStatusFromConfig(nextConfig),
      success: false,
      message,
      error: message,
    };
  }
}

type FigmaOAuthCallbackWaiter = {
  redirectUrl: string;
  waitForCode: Promise<string>;
  close: () => Promise<void>;
};

class FigmaRuntimeOAuthProvider implements OAuthClientProvider {
  private clientInfo?: OAuthClientInformationMixed;
  private currentTokens?: OAuthTokens;
  private codeVerifierValue?: string;
  private discovery?: OAuthDiscoveryState;
  private tokensSavedAt = Date.now();

  constructor(
    private readonly callbackUrl: string,
    private readonly oauthState: string,
    private readonly openAuthorizationUrl: (url: URL) => Promise<void>,
  ) {}

  get redirectUrl() {
    return this.callbackUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "tech-cc-hub",
      redirect_uris: [this.callbackUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
    };
  }

  state() {
    return this.oauthState;
  }

  clientInformation() {
    return this.clientInfo;
  }

  saveClientInformation(clientInformation: OAuthClientInformationMixed) {
    this.clientInfo = clientInformation;
  }

  tokens() {
    return this.currentTokens;
  }

  saveTokens(tokens: OAuthTokens) {
    this.currentTokens = tokens;
    this.tokensSavedAt = Date.now();
  }

  async redirectToAuthorization(authorizationUrl: URL) {
    await this.openAuthorizationUrl(authorizationUrl);
  }

  saveCodeVerifier(codeVerifier: string) {
    this.codeVerifierValue = codeVerifier;
  }

  codeVerifier() {
    if (!this.codeVerifierValue) {
      throw new Error("Figma OAuth code verifier is missing.");
    }
    return this.codeVerifierValue;
  }

  saveDiscoveryState(state: OAuthDiscoveryState) {
    this.discovery = state;
  }

  discoveryState() {
    return this.discovery;
  }

  toRuntimeTokens(): FigmaOfficialOAuthTokens | null {
    if (!this.currentTokens?.access_token) {
      return null;
    }
    const expiresAt = typeof this.currentTokens.expires_in === "number"
      ? this.tokensSavedAt + (this.currentTokens.expires_in * 1000)
      : undefined;
    return {
      access_token: this.currentTokens.access_token,
      token_type: this.currentTokens.token_type,
      expires_in: this.currentTokens.expires_in,
      refresh_token: this.currentTokens.refresh_token,
      scope: this.currentTokens.scope,
      id_token: this.currentTokens.id_token,
      expiresAt,
    };
  }
}

async function createFigmaOAuthCallbackWaiter(expectedState: string, timeoutMs = 5 * 60_000): Promise<FigmaOAuthCallbackWaiter> {
  let server: Server | null = null;
  let settled = false;
  let timeout: NodeJS.Timeout | null = null;

  const waitForCode = new Promise<string>((resolve, reject) => {
    server = createServer((request, response) => {
      const requestUrl = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
      if (requestUrl.pathname !== "/callback") {
        response.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        response.end("Not found");
        return;
      }

      const error = requestUrl.searchParams.get("error");
      const code = requestUrl.searchParams.get("code");
      const state = requestUrl.searchParams.get("state");
      if (error) {
        settled = true;
        response.writeHead(400, { "content-type": "text/html; charset=utf-8" });
        response.end("<h1>Figma 授权失败</h1><p>可以关闭这个窗口，回到 tech-cc-hub 重新授权。</p>");
        reject(new Error(`Figma OAuth failed: ${error}`));
        return;
      }
      if (!code || state !== expectedState) {
        settled = true;
        response.writeHead(400, { "content-type": "text/html; charset=utf-8" });
        response.end("<h1>Figma 授权回调无效</h1><p>可以关闭这个窗口，回到 tech-cc-hub 重新授权。</p>");
        reject(new Error("Figma OAuth callback is missing code or has mismatched state."));
        return;
      }

      settled = true;
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end("<h1>Figma 授权完成</h1><p>可以关闭这个窗口，回到 tech-cc-hub 继续使用。</p>");
      resolve(code);
    });

    timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("Figma OAuth timed out; please try authorizing again."));
    }, timeoutMs);
  });

  await new Promise<void>((resolve, reject) => {
    server!.once("error", reject);
    server!.listen(0, "localhost", () => resolve());
  });

  const callbackServer = server!;
  const address = callbackServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Failed to start Figma OAuth callback server.");
  }

  return {
    redirectUrl: `http://localhost:${address.port}/callback`,
    waitForCode,
    close: () => new Promise<void>((resolve) => {
      if (timeout) {
        clearTimeout(timeout);
      }
      if (!callbackServer.listening) {
        resolve();
        return;
      }
      callbackServer.close(() => resolve());
    }),
  };
}

async function connectFigmaOfficialPlugin() {
  let callbackWaiter: FigmaOAuthCallbackWaiter | null = null;
  try {
    const baseConfig = buildNextFigmaOfficialRuntimeConfig(loadGlobalRuntimeConfig());
    saveGlobalRuntimeConfig(baseConfig);

    const expectedState = randomUUID();
    callbackWaiter = await createFigmaOAuthCallbackWaiter(expectedState);
    const provider = new FigmaRuntimeOAuthProvider(callbackWaiter.redirectUrl, expectedState, async (url) => {
      const authorizationUrl = url.toString();
      clipboard.writeText(authorizationUrl);
      shell.openExternal(authorizationUrl).catch((error) => {
        console.error("[figma-official] failed to open external browser:", error);
      });
      const messageBoxOptions: MessageBoxOptions = {
        type: "info",
        buttons: ["知道了"],
        defaultId: 0,
        title: "Figma 授权链接已复制",
        message: "Figma 授权链接已复制到剪贴板",
        detail: [
          "如果外部浏览器没有自动打开，请直接到你已登录 Figma 的外部浏览器粘贴打开。",
          "",
          authorizationUrl,
        ].join("\n"),
      };
      void (mainWindow
        ? dialog.showMessageBox(mainWindow, messageBoxOptions)
        : dialog.showMessageBox(messageBoxOptions));
    });

    const client = new Client({ name: "tech-cc-hub", version: app.getVersion() }, { capabilities: {} });
    const connectWithOAuth = async (): Promise<StreamableHTTPClientTransport> => {
      const transport = new StreamableHTTPClientTransport(new URL(FIGMA_MCP_URL), { authProvider: provider });
      try {
        await client.connect(transport);
        return transport;
      } catch (error) {
        if (!(error instanceof UnauthorizedError)) {
          throw error;
        }
        const authorizationCode = await callbackWaiter!.waitForCode;
        await transport.finishAuth(authorizationCode);
        return await connectWithOAuth();
      }
    };

    const transport = await connectWithOAuth();
    const tools = await client.listTools().catch(() => ({ tools: [] }));
    const toolNames = extractFigmaMcpToolNames(tools.tools);
    await transport.close().catch(() => undefined);

    const oauth = provider.toRuntimeTokens();
    if (!oauth?.access_token) {
      throw new Error("Figma OAuth did not return an access token.");
    }

    const nextConfig = buildNextFigmaOfficialAuthStateRuntimeConfig(loadGlobalRuntimeConfig(), "ready", {
      oauth,
      tools: toolNames,
      toolCount: toolNames.length,
      lastToolCheckedAt: Date.now(),
    });
    saveGlobalRuntimeConfig(nextConfig);
    return {
      ...getFigmaOfficialPluginStatusFromConfig(nextConfig),
      success: true,
      message: `Figma 授权完成，已写入官方 MCP 配置。已检测到 ${toolNames.length} 个工具。`,
    };
  } catch (error) {
    const rawMessage = getErrorMessage(error);
    const message = isLikelyFigmaRemoteClientRestriction(rawMessage)
      ? [
        "Figma 远程 MCP 拒绝了当前客户端的 OAuth 初始化。",
        "官方远程 MCP 目前只允许 MCP Catalog 中的受支持客户端直接连接；请使用 Codex 官方授权，或切换到 Figma Desktop MCP。",
        `原始错误：${rawMessage}`,
      ].join(" ")
      : rawMessage;
    const nextConfig = buildNextFigmaOfficialAuthStateRuntimeConfig(loadGlobalRuntimeConfig(), "needs-auth", { error: message, oauth: null });
    saveGlobalRuntimeConfig(nextConfig);
    return {
      ...getFigmaOfficialPluginStatusFromConfig(nextConfig),
      success: false,
      message,
      error: message,
    };
  } finally {
    await callbackWaiter?.close();
  }
}

function isLikelyFigmaRemoteClientRestriction(message: string) {
  return /403|forbidden|mcp:connect|invalid oauth error response/i.test(message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function broadcastAppUpdateStatus(status: AppUpdateStatus): void {
  const payload = JSON.stringify(status);
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send("app-update-status", payload);
  }
}

const TERMINAL_DEFAULT_TIMEOUT_MS = 120_000;
const TERMINAL_MAX_TIMEOUT_MS = 10 * 60_000;
const TERMINAL_MAX_OUTPUT_CHARS = 200_000;
const TERMINAL_PROCESS_TAIL_CHARS = 60_000;
const TERMINAL_PROCESS_HISTORY_LIMIT = 30;

type TerminalProcessStatus = "running" | "exited" | "killed" | "error";

type TerminalProcessRecord = {
  id: string;
  command: string;
  cwd: string;
  shell: string;
  pid?: number;
  startedAt: number;
  endedAt?: number;
  exitCode?: number | null;
  signal?: string | null;
  stdoutTail: string;
  stderrTail: string;
  status: TerminalProcessStatus;
  error?: string;
  stopRequested?: boolean;
  child?: ChildProcessWithoutNullStreams;
};

type TerminalProcessInfo = Omit<TerminalProcessRecord, "child" | "stopRequested"> & {
  running: boolean;
};

const terminalProcesses = new Map<string, TerminalProcessRecord>();

function clampTerminalTimeoutMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return TERMINAL_DEFAULT_TIMEOUT_MS;
  }
  return Math.max(1_000, Math.min(TERMINAL_MAX_TIMEOUT_MS, Math.floor(value)));
}

function appendTerminalOutput(current: string, chunk: Buffer): string {
  if (current.length >= TERMINAL_MAX_OUTPUT_CHARS) {
    return current;
  }
  const text = chunk.toString("utf8");
  const remaining = TERMINAL_MAX_OUTPUT_CHARS - current.length;
  if (text.length <= remaining) {
    return `${current}${text}`;
  }
  const marker = "\n...[output truncated]";
  const available = Math.max(0, remaining - marker.length);
  return `${current}${text.slice(0, available)}${marker}`;
}

function appendTerminalTail(current: string, chunk: Buffer): string {
  const next = `${current}${chunk.toString("utf8")}`;
  return next.length > TERMINAL_PROCESS_TAIL_CHARS
    ? next.slice(next.length - TERMINAL_PROCESS_TAIL_CHARS)
    : next;
}

function resolveTerminalCwd(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    return process.cwd();
  }
  try {
    const realPath = realpathSync(value.trim());
    if (statSync(realPath).isDirectory()) {
      return realPath;
    }
  } catch {
    // Fall back to the app working directory if the session cwd disappeared.
  }
  return process.cwd();
}

function buildTerminalShell(command: string): { command: string; args: string[]; label: string } {
  if (process.platform === "win32") {
    const shellCommand = "powershell.exe";
    return {
      command: shellCommand,
      args: ["-NoLogo", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command],
      label: shellCommand,
    };
  }
  const shellCommand = process.env.SHELL || "bash";
  return {
    command: shellCommand,
    args: ["-lc", command],
    label: shellCommand.split(/[\\/]/).pop() || "bash",
  };
}

function toTerminalProcessInfo(record: TerminalProcessRecord): TerminalProcessInfo {
  return {
    id: record.id,
    command: record.command,
    cwd: record.cwd,
    shell: record.shell,
    pid: record.pid,
    startedAt: record.startedAt,
    endedAt: record.endedAt,
    exitCode: record.exitCode,
    signal: record.signal,
    stdoutTail: record.stdoutTail,
    stderrTail: record.stderrTail,
    status: record.status,
    error: record.error,
    running: record.status === "running",
  };
}

function pruneTerminalProcessHistory(): void {
  const completed = [...terminalProcesses.values()]
    .filter((record) => record.status !== "running")
    .sort((left, right) => (right.endedAt ?? right.startedAt) - (left.endedAt ?? left.startedAt));

  for (const record of completed.slice(TERMINAL_PROCESS_HISTORY_LIMIT)) {
    terminalProcesses.delete(record.id);
  }
}

function finishTerminalProcess(
  record: TerminalProcessRecord,
  result: { exitCode?: number | null; signal?: string | null; error?: string },
): void {
  if (record.status !== "running") return;
  record.endedAt = Date.now();
  record.exitCode = result.exitCode ?? null;
  record.signal = result.signal ?? null;
  record.error = result.error;
  record.status = result.error ? "error" : record.stopRequested ? "killed" : "exited";
  record.child = undefined;
  pruneTerminalProcessHistory();
}

function readTerminalProcessId(request: unknown): string {
  const payload = request && typeof request === "object" ? request as { id?: unknown; processId?: unknown } : {};
  const id = typeof payload.id === "string" ? payload.id.trim() : "";
  const processId = typeof payload.processId === "string" ? payload.processId.trim() : "";
  return id || processId;
}

function runTaskkill(pid: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const killer = spawn("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
      windowsHide: true,
    });
    let stderr = "";
    killer.stderr?.on("data", (chunk: Buffer) => {
      stderr = appendTerminalTail(stderr, chunk);
    });
    killer.on("error", reject);
    killer.on("close", (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(stderr.trim() || `taskkill exited with code ${code ?? "unknown"}`));
    });
  });
}

async function stopProcessTree(record: TerminalProcessRecord): Promise<void> {
  if (!record.pid) {
    record.child?.kill();
    return;
  }

  if (process.platform === "win32") {
    await runTaskkill(record.pid);
    return;
  }

  try {
    process.kill(-record.pid, "SIGTERM");
  } catch {
    record.child?.kill("SIGTERM");
  }
}

function stopProcessTreeSync(record: TerminalProcessRecord): void {
  if (!record.pid) {
    record.child?.kill();
    return;
  }

  try {
    if (process.platform === "win32") {
      execSync(`taskkill /PID ${record.pid} /T /F`, { stdio: "ignore" });
      return;
    }
    process.kill(-record.pid, "SIGTERM");
  } catch {
    try {
      record.child?.kill();
    } catch {
      // Process is already gone.
    }
  }
}

function startTerminalProcessForRenderer(request: unknown): {
  success: boolean;
  process?: TerminalProcessInfo;
  error?: string;
} {
  const payload = request && typeof request === "object" ? request as { command?: unknown; cwd?: unknown } : {};
  const command = typeof payload.command === "string" ? payload.command.trim() : "";
  const cwd = resolveTerminalCwd(payload.cwd);
  const shellInfo = buildTerminalShell(command);

  if (!command) {
    return { success: false, error: "请输入命令。" };
  }

  try {
    const child = spawn(shellInfo.command, shellInfo.args, {
      cwd,
      env: process.env,
      windowsHide: true,
      detached: process.platform !== "win32",
    });
    const record: TerminalProcessRecord = {
      id: randomUUID(),
      command,
      cwd,
      shell: shellInfo.label,
      pid: child.pid,
      startedAt: Date.now(),
      stdoutTail: "",
      stderrTail: "",
      status: "running",
      child,
    };

    terminalProcesses.set(record.id, record);

    child.stdout?.on("data", (chunk: Buffer) => {
      record.stdoutTail = appendTerminalTail(record.stdoutTail, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      record.stderrTail = appendTerminalTail(record.stderrTail, chunk);
    });
    child.on("error", (error) => {
      finishTerminalProcess(record, { exitCode: null, error: error.message });
    });
    child.on("close", (code, signal) => {
      finishTerminalProcess(record, { exitCode: code, signal });
    });

    return { success: true, process: toTerminalProcessInfo(record) };
  } catch (error) {
    return { success: false, error: getErrorMessage(error) };
  }
}

function listTerminalProcessesForRenderer(): {
  success: boolean;
  processes: TerminalProcessInfo[];
} {
  const processes = [...terminalProcesses.values()]
    .sort((left, right) => {
      if (left.status === "running" && right.status !== "running") return -1;
      if (left.status !== "running" && right.status === "running") return 1;
      return right.startedAt - left.startedAt;
    })
    .map(toTerminalProcessInfo);
  return { success: true, processes };
}

async function stopTerminalProcessForRenderer(request: unknown): Promise<{
  success: boolean;
  process?: TerminalProcessInfo;
  error?: string;
}> {
  const id = readTerminalProcessId(request);
  const record = id ? terminalProcesses.get(id) : undefined;
  if (!record) {
    return { success: false, error: "后台进程不存在或已清理。" };
  }
  if (record.status !== "running") {
    return { success: true, process: toTerminalProcessInfo(record) };
  }

  record.stopRequested = true;
  try {
    await stopProcessTree(record);
    return { success: true, process: toTerminalProcessInfo(record) };
  } catch (error) {
    record.error = getErrorMessage(error);
    return { success: false, process: toTerminalProcessInfo(record), error: record.error };
  }
}

function cleanupTerminalProcesses(): void {
  for (const record of terminalProcesses.values()) {
    if (record.status !== "running") continue;
    record.stopRequested = true;
    stopProcessTreeSync(record);
  }
}

function runTerminalCommandForRenderer(request: unknown): Promise<{
  success: boolean;
  command: string;
  cwd: string;
  shell: string;
  exitCode: number | null;
  signal?: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  elapsedMs: number;
  error?: string;
}> {
  const payload = request && typeof request === "object" ? request as { command?: unknown; cwd?: unknown; timeoutMs?: unknown } : {};
  const command = typeof payload.command === "string" ? payload.command.trim() : "";
  const cwd = resolveTerminalCwd(payload.cwd);
  const timeoutMs = clampTerminalTimeoutMs(payload.timeoutMs);
  const shellInfo = buildTerminalShell(command);
  const startedAt = Date.now();

  if (!command) {
    return Promise.resolve({
      success: false,
      command,
      cwd,
      shell: shellInfo.label,
      exitCode: null,
      stdout: "",
      stderr: "",
      timedOut: false,
      elapsedMs: 0,
      error: "请输入命令。",
    });
  }

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    const child = spawn(shellInfo.command, shellInfo.args, {
      cwd,
      env: process.env,
      windowsHide: true,
    });
    const finish = (result: {
      exitCode: number | null;
      signal?: string | null;
      error?: string;
    }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({
        success: !timedOut && !result.error && result.exitCode === 0,
        command,
        cwd,
        shell: shellInfo.label,
        exitCode: result.exitCode,
        signal: result.signal,
        stdout,
        stderr,
        timedOut,
        elapsedMs: Date.now() - startedAt,
        error: result.error,
      });
    };
    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout = appendTerminalOutput(stdout, chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = appendTerminalOutput(stderr, chunk);
    });
    child.on("error", (error) => {
      finish({ exitCode: null, error: error.message });
    });
    child.on("close", (code, signal) => {
      finish({ exitCode: code, signal });
    });
  });
}

ipcMain.handle("preview-list-directory", (_event, request: unknown) => listPreviewDirectoryForRenderer(request));
ipcMain.handle("preview-list-files", (_event, request: unknown) => listPreviewFilesForRenderer(request));
ipcMain.handle("lark:search-contacts", async (_event, query: unknown) => searchLarkContacts(query));
ipcMain.handle("lark:search-share-chats", async (_event, query: unknown) => searchLarkShareChats(query));
ipcMain.handle("lark:search-share-recipients", async (_event, query: unknown) => searchLarkShareRecipients(query));
ipcMain.handle("lark:send-shared-message", async (_event, input: unknown) => sendLarkShareMessage(input));
ipcMain.handle("channel:resolve-workspace-labels", async (_event, input: unknown) => (
  resolveChannelWorkspaceDisplayNames(input, getChannelsRoot())
));
ipcMain.handle("sessions:list", (_event, payload?: { archived?: boolean; limit?: number }) => (
  listRendererSessionPayload(payload)
));
ipcMain.handle("slash-commands:list", (_event, payload?: { cwd?: string }) => ({
  commands: buildSessionSlashCommandItems({ cwd: payload?.cwd }) ?? [],
}));
ipcMain.handle("codegraph:status", async (_event, payload: unknown) => {
  try {
    return await handleCodeGraphUiInvoke("codegraph:status", payload);
  } catch (error) {
    return { success: false, error: getErrorMessage(error) };
  }
});
ipcMain.handle("codegraph:sync", async (_event, payload: unknown) => {
  try {
    return await handleCodeGraphUiInvoke("codegraph:sync", payload);
  } catch (error) {
    return { success: false, error: getErrorMessage(error) };
  }
});
ipcMain.handle("plugins:getOpenComputerUseStatus", () => getOpenComputerUsePluginStatus());
ipcMain.handle("plugins:checkOpenComputerUseUpdate", () => checkOpenComputerUsePluginUpdate());
ipcMain.handle("plugins:installOpenComputerUse", () => installOpenComputerUsePlugin());
ipcMain.handle("plugins:updateOpenComputerUse", () => updateOpenComputerUsePlugin());
ipcMain.handle("plugins:getClaudeCodePluginDetails", () => resolveClaudeCodePluginDetails());
ipcMain.handle("plugins:getFigmaOfficialStatus", () => getFigmaOfficialPluginStatus());
ipcMain.handle("plugins:installFigmaOfficial", () => installFigmaOfficialPlugin());
ipcMain.handle("plugins:connectFigmaOfficial", () => connectFigmaOfficialPlugin());
ipcMain.handle("plugins:connectFigmaCodexOfficial", () => connectFigmaCodexOfficialPlugin());
ipcMain.handle("plugins:connectFigmaPatOfficial", (_event, token: unknown) => connectFigmaPatOfficialPlugin(token));
ipcMain.handle("plugins:connectFigmaDesktopOfficial", () => connectFigmaDesktopOfficialPlugin());
// Phase 8: device-emulator-plugin install + status IPC. Registers channels
// plugins:installEmulator / plugins:getEmulatorStatus / plugins:checkEmulatorUpdate.
registerEmulatorInstallerIpc();
// Phase 8: iOS remote macOS agent bridge. Registers channels
// plugins:getRemoteAgentUrl / plugins:setRemoteAgentUrl / plugins:probeEmulatorAgent.
registerEmulatorRemoteIpc();
ipcMain.handle("terminal:run", (_event, request: unknown) => runTerminalCommandForRenderer(request));
ipcMain.handle("terminal:start", (_event, request: unknown) => startTerminalProcessForRenderer(request));
ipcMain.handle("terminal:list", () => listTerminalProcessesForRenderer());
ipcMain.handle("terminal:stop", (_event, request: unknown) => stopTerminalProcessForRenderer(request));
ipcMain.handle("shell:openExternal", async (_event, url: unknown) => {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
    return { success: false, error: "Invalid external URL." };
  }
  await shell.openExternal(url);
  return { success: true };
});
ipcMain.handle("wanta-cloud:session-state", async () => await getWantaCloudSessionState());
ipcMain.handle("wanta-cloud:set-active-team", (_event, teamName: unknown) => ({
  teamName: setWantaCloudActiveTeam(teamName),
}));
ipcMain.handle("wanta-cloud:auth-state", async () => {
  if (!wantaCloudAuthManager) throw new Error("OpenConnector 云端登录尚未初始化。");
  return await wantaCloudAuthManager.getAuthState();
});
ipcMain.handle("wanta-cloud:login", async () => {
  if (!wantaCloudAuthManager) throw new Error("OpenConnector 云端登录尚未初始化。");
  return await wantaCloudAuthManager.login();
});
ipcMain.handle("wanta-cloud:logout", async () => {
  if (!wantaCloudAuthManager) throw new Error("OpenConnector 云端登录尚未初始化。");
  clearWantaCloudActiveTeam();
  return await wantaCloudAuthManager.logout();
});
ipcMain.handle("wanta-cloud:protocol-scheme", () => wantaCloudProtocolScheme);
ipcMain.handle("preview-read-file", (_event, request: unknown) => readPreviewFileForRenderer(request));
ipcMain.handle("preview-get-image-base64", (_event, request: unknown) => readPreviewFileForRenderer(request));
ipcMain.handle("preview-get-file-metadata", (_event, request: unknown) => getPreviewFileMetadataForRenderer(request));
ipcMain.handle("preview-write-file", (_event, request: unknown) => writePreviewFileForRenderer(request));
ipcMain.handle("preview-remove-entry", (_event, request: unknown) => removePreviewEntryForRenderer(request));
ipcMain.handle("preview-rename-entry", (_event, request: unknown) => renamePreviewEntryForRenderer(request));
ipcMain.handle("preview-open-file", async (_event, request: unknown) => {
  const path = request && typeof request === "object" && typeof (request as { path?: unknown }).path === "string"
    ? (request as { path: string }).path
    : "";
  if (!path) return { success: false, error: "缺少文件路径。" };
  const { shell } = await import("electron");
  const error = await shell.openPath(path);
  return error ? { success: false, error } : { success: true };
});
ipcMain.handle("preview-show-item-in-folder", async (_event, request: unknown) => {
  const path = request && typeof request === "object" && typeof (request as { path?: unknown }).path === "string"
    ? (request as { path: string }).path
    : "";
  if (!path) return { success: false, error: "缺少文件路径。" };
  const { shell } = await import("electron");
  shell.showItemInFolder(path);
  return { success: true };
});
ipcMain.handle("preview-open-dialog", async (_event, options: unknown) => {
  const properties: Electron.OpenDialogOptions["properties"] = options && typeof options === "object" && Array.isArray((options as { properties?: unknown }).properties)
    ? (options as { properties: Electron.OpenDialogOptions["properties"] }).properties
    : ["openDirectory"];
  const focusedWindow = BrowserWindow.getFocusedWindow();
  const result = focusedWindow
    ? await dialog.showOpenDialog(focusedWindow, { properties })
    : await dialog.showOpenDialog({ properties });
  return result.canceled ? [] : result.filePaths;
});

function buildBrowserWorkbenchFallbackState(): {
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  annotationMode: boolean;
} {
  return {
    url: "",
    title: "浏览器预览",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    annotationMode: false,
  };
}

function resolveBrowserWorkbenchSessionId(sessionId?: unknown): string {
  return typeof sessionId === "string" && sessionId.trim()
    ? sessionId.trim()
    : DEFAULT_BROWSER_WORKBENCH_SESSION_ID;
}

function getBrowserWorkbench(sessionId?: unknown): BrowserWorkbenchManager | null {
  if (!mainWindow) return null;

  const resolvedSessionId = resolveBrowserWorkbenchSessionId(sessionId);
  const existing = browserWorkbenches.get(resolvedSessionId);
  if (existing) return existing;

  const manager = new BrowserWorkbenchManager(mainWindow, resolvedSessionId, {
    resolveWorkspaceRoot: () => sessions.getSession(resolvedSessionId)?.cwd ?? process.cwd(),
    attachView: (view) => browserWorkbenchViewHost.attach(view),
    detachView: (view) => browserWorkbenchViewHost.detach(view),
    onRenderProcessGone: (details) => {
      log.error("[browser-workbench] render-process-gone", {
        sessionId: resolvedSessionId,
        ...details,
      });
    },
  });
  manager.addEventListener((event) => {
    for (const listener of browserWorkbenchEventListeners) {
      listener(event);
    }
  });
  browserWorkbenches.set(resolvedSessionId, manager);
  return manager;
}

function touchBrowserWorkbench(sessionId: string, manager: BrowserWorkbenchManager): void {
  browserWorkbenches.delete(sessionId);
  browserWorkbenches.set(sessionId, manager);
}

function enforceBrowserWorkbenchRetention(activeSessionId: string): void {
  const evictionIds = selectBrowserWorkbenchEvictionIds(
    Array.from(browserWorkbenches, ([sessionId, manager]) => ({
      sessionId,
      hasLiveView: manager.hasLiveView(),
    })),
    activeSessionId,
  );

  for (const sessionId of evictionIds) {
    const manager = browserWorkbenches.get(sessionId);
    if (!manager) continue;
    manager.close();
    browserWorkbenches.delete(sessionId);
    log.info("[browser-retention] evicted inactive BrowserView", {
      sessionId,
      retained: browserWorkbenches.size,
    });
  }
}

function closeBrowserWorkbench(sessionId?: unknown): BrowserWorkbenchState {
  const resolvedSessionId = resolveBrowserWorkbenchSessionId(sessionId);
  const manager = browserWorkbenches.get(resolvedSessionId);
  if (!manager) return buildBrowserWorkbenchFallbackState();
  const state = manager.close();
  browserWorkbenches.delete(resolvedSessionId);
  return state;
}

function workspacePluginsRoot(): string {
  return app.isPackaged ? join(process.resourcesPath, "plugins") : join(app.getAppPath(), "plugins");
}

let pluginEnablementStore: PluginEnablementStore | null = null;

function getPluginEnablementStore(): PluginEnablementStore {
  if (!pluginEnablementStore) {
    pluginEnablementStore = new PluginEnablementStore({
      filePath: join(app.getPath("userData"), "plugin-enablement.json"),
    });
  }
  return pluginEnablementStore;
}

async function listPluginPlatformCatalog() {
  const enablement = await getPluginEnablementStore().list();
  return await listPluginPackageCatalog(workspacePluginsRoot(), {
    disabledPluginIds: enablement.disabledPluginIds,
  });
}

function getPluginHost(): PluginHost {
  if (!pluginHost) throw new Error("插件运行时尚未初始化。");
  return pluginHost;
}

async function invokePluginHostCapability(pluginId: string, channel: string, payload: unknown): Promise<unknown> {
  if (pluginId !== "techcc-backend-dataset") {
    throw new Error(`Plugin ${pluginId} is not authorized to invoke host channel ${channel}.`);
  }
  if (!backendDatasetService) throw new Error("后台数据集服务尚未初始化。");

  if (channel === "backend-dataset:overview") return await backendDatasetService.overview();
  if (channel === "backend-dataset:list-repositories") {
    const projectId = typeof (payload as { projectId?: unknown })?.projectId === "string"
      ? (payload as { projectId: string }).projectId.trim()
      : "";
    if (!projectId) throw new Error("后台数据集参数 projectId 不能为空。");
    return await backendDatasetService.listRepositories(projectId);
  }
  if (channel === "backend-dataset:list-entities") {
    const input = payload as { projectId?: unknown; folderId?: unknown } | null;
    const projectId = typeof input?.projectId === "string" ? input.projectId.trim() : "";
    const folderId = typeof input?.folderId === "string" ? input.folderId.trim() : "";
    if (!projectId || !folderId) throw new Error("后台数据集参数 projectId 和 folderId 不能为空。");
    return await backendDatasetService.listEntities(projectId, folderId);
  }
  if (channel === "backend-dataset:entity-detail") {
    const input = payload as { projectId?: unknown; entityId?: unknown } | null;
    const projectId = typeof input?.projectId === "string" ? input.projectId.trim() : "";
    const entityId = typeof input?.entityId === "string" ? input.entityId.trim() : "";
    if (!projectId || !entityId) throw new Error("后台数据集参数 projectId 和 entityId 不能为空。");
    return await backendDatasetService.getEntityDetail(projectId, entityId);
  }
  if (channel === "backend-dataset:save") {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("后台数据集保存参数无效。");
    }
    return await backendDatasetService.saveDataset(payload as Parameters<NonNullable<typeof backendDatasetService>["saveDataset"]>[0]);
  }
  if (channel === "backend-demo-project:list") {
    if (!backendDemoStore) throw new Error("Backend Demo store is not initialized.");
    if (backendDemoReady) await backendDemoReady;
    return await backendDemoStore.listProjects();
  }
  if (channel === "backend-demo-agent-prompt:resolve") {
    if (!backendDemoStore || !backendDemoSkillInstaller) {
      throw new Error("Backend Demo runtime is not initialized.");
    }
    if (backendDemoReady) await backendDemoReady;
    const backendProjectId = typeof (payload as { backendProjectId?: unknown })?.backendProjectId === "string"
      ? (payload as { backendProjectId: string }).backendProjectId.trim()
      : "";
    if (!backendProjectId) throw new Error("Backend project ID is required.");
    const dataset = (payload as { dataset?: unknown })?.dataset;
    const project = await backendDemoStore.getProject(backendProjectId);
    const manifestRecord = project
      ? await backendDemoStore.getManifest(backendProjectId, undefined, project.testEndpoint)
      : null;
    const templateManifest = manifestRecord?.manifest
      ?? createProtocolOnlyBackendRuntimeManifest(backendProjectId);
    const pageSpecTemplate = dataset
      ? await createBackendPageSpecTemplate(
          dataset as Parameters<typeof createBackendPageSpecTemplate>[0],
          templateManifest,
        )
      : undefined;
    const trustedSkill = await backendDemoStore.getTrustedSkill(backendProjectId);
    if (trustedSkill) {
      return {
        backendProjectId,
        status: "trusted" as const,
        source: "cache" as const,
        agentPrompt: buildBackendDemoAgentPrompt({
          backendProjectId,
          projectSkillContent: trustedSkill.content,
        }),
        pageSpecTemplate,
      };
    }
    try {
      const installed = await backendDemoSkillInstaller.installCandidate(backendProjectId);
      return { ...installed, source: "remote" as const, pageSpecTemplate };
    } catch (error) {
      return {
        backendProjectId,
        status: "protocol-only" as const,
        source: "fallback" as const,
        warning: error instanceof Error ? error.message : String(error),
        agentPrompt: buildBackendDemoAgentPrompt({ backendProjectId }),
        pageSpecTemplate,
      };
    }
  }
  if (channel === "backend-demo-skill:install") {
    if (!backendDemoSkillInstaller) throw new Error("Backend Demo skill installer is not initialized.");
    const backendProjectId = typeof (payload as { backendProjectId?: unknown })?.backendProjectId === "string"
      ? (payload as { backendProjectId: string }).backendProjectId.trim()
      : "";
    if (!backendProjectId) throw new Error("Backend project ID is required.");
    return await backendDemoSkillInstaller.installCandidate(backendProjectId);
  }
  throw new Error(`Plugin ${pluginId} is not authorized to invoke host channel ${channel}.`);
}

async function generateWorkspacePluginImage(
  request: WorkspacePluginImageGenerationRequest,
): Promise<WorkspacePluginImageGenerationResult> {
  const session = sessions.getSession(request.sessionId);
  if (!session?.cwd) return { success: false, error: "Bound session has no workspace." };

  const selectedConfig = resolveApiConfigForModel(session.model, session.configProfileId)?.config ?? getCurrentApiConfig();
  const enabledConfigs = getEnabledUsableApiConfigs()
    .map((config) => toImageGenerationRouteConfig(config))
    .filter((config): config is NonNullable<ReturnType<typeof toImageGenerationRouteConfig>> => Boolean(config));
  const result = await generateImages({
    sessionId: request.sessionId,
    cwd: session.cwd,
    request: {
      prompt: request.prompt,
      action: request.action,
      referenceImagePaths: request.referenceImagePaths,
      count: 1,
      outputFormat: "png",
    },
    context: {
      selectedConfig: toImageGenerationRouteConfig(selectedConfig),
      enabledConfigs,
    },
  });
  if (!result.success) return { success: false, error: result.message };
  const resultDir = join(getGeneratedImagesRoot(), "canvas-bridge-results", request.sessionId);
  mkdirSync(resultDir, { recursive: true });
  return {
    success: true,
    model: result.model,
    artifacts: result.artifacts.map((artifact) => {
      const extension = extname(artifact.path) || ".png";
      const path = join(resultDir, `${Date.now()}-${randomUUID()}${extension}`);
      renameSync(artifact.path, path);
      return { path };
    }),
  };
}

function getWorkspacePluginManager(): WorkspacePluginManager {
  if (!workspacePluginManager) {
    workspacePluginManager = new WorkspacePluginManager({
      pluginsRoot: workspacePluginsRoot(),
      sessionStore: sessions,
      dispatch: handleClientEvent,
      generateImage: generateWorkspacePluginImage,
      generatedImagesRoot: getGeneratedImagesRoot(),
      createBridge: async (input) => startWorkspacePluginBridge({
        ...input,
        getWooCredentials: () => {
          const credentials = getWooAuthCredentials();
          if (!credentials) return null;
          return {
            universalUserId: credentials.universalUserId,
            accessToken: credentials.accessToken,
          };
        },
        getFeishuProjectMcpConfig: () => resolveFeishuProjectMcpConfig(),
        selectDirectory: async () => {
          if (!mainWindow || mainWindow.isDestroyed()) return null;
          const result = await dialog.showOpenDialog(mainWindow, {
            properties: ["openDirectory"],
          });
          if (result.canceled || !result.filePaths[0]) return null;
          try {
            return realpathSync(result.filePaths[0]);
          } catch {
            return result.filePaths[0];
          }
        },
        exportProjectBindings: async () => {
          try {
            return getProjectWorkspaceMapStore().listBindings();
          } catch {
            return [];
          }
        },
      }),
    });
  }
  return workspacePluginManager;
}

function openBrowserWorkbenchForIpc(url: string, sessionId?: unknown): BrowserWorkbenchState {
  const resolvedSessionId = resolveBrowserWorkbenchSessionId(sessionId);
  const browserWorkbench = getBrowserWorkbench(resolvedSessionId);
  if (!browserWorkbench) {
    const error = new Error("Browser workbench is not ready yet.");
    log.error("[browser-open] main window unavailable", {
      sessionId: resolvedSessionId,
      url,
    });
    throw error;
  }

  try {
    if (backendDemoRuntime?.ownsBrowserNavigation(resolvedSessionId, url)) {
      backendDemoBrowserWorkbench?.showManagedView();
      return backendDemoBrowserWorkbench?.getState() ?? browserWorkbench.getState();
    }
    backendDemoRuntime?.closeForWindowLifecycle();
    const state = browserWorkbench.open(url);
    touchBrowserWorkbench(resolvedSessionId, browserWorkbench);
    enforceBrowserWorkbenchRetention(resolvedSessionId);
    return state;
  } catch (error) {
    log.error("[browser-open] failed", {
      sessionId: resolvedSessionId,
      url,
      error: error instanceof Error ? { message: error.message, stack: error.stack } : String(error),
    });
    throw error;
  }
}

function closeAllBrowserWorkbenches(): void {
  for (const manager of browserWorkbenches.values()) {
    manager.close();
  }
  browserWorkbenches.clear();
  browserWorkbenchEventListeners.clear();
  browserWorkbenchViewHost.clear();
}

function hideAllBrowserWorkbenches(): BrowserWorkbenchState[] {
  const hiddenStates: BrowserWorkbenchState[] = [];
  const hiddenBounds: BrowserWorkbenchBounds = { x: 0, y: 0, width: 0, height: 0 };
  for (const manager of browserWorkbenches.values()) {
    hiddenStates.push(manager.setBounds(hiddenBounds));
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    for (const view of mainWindow.getBrowserViews()) {
      mainWindow.removeBrowserView(view);
    }
  }
  return hiddenStates;
}

function closeBackendDemoForWindowLifecycle(): void {
  backendDemoRuntime?.closeForWindowLifecycle();
}

function initializeBackendDemoRuntime(): void {
  const window = mainWindow;
  if (!window || window.isDestroyed()) {
    throw new Error("Backend Demo requires an active main window.");
  }
  if (!wooAuthManager) {
    throw new Error("Woo authentication is not initialized.");
  }

  const backendDemoSession = electronSession.fromPartition(BROWSER_WORKBENCH_PARTITION);
  const backendDemoQueryClient = new BackendDemoQueryClient({
    fetcher: backendDemoSession,
    wooAuth: wooAuthManager,
  });
  const demoStore = new BackendDemoStore(join(app.getPath("userData"), "backend-demo.json"));
  backendDemoStore = demoStore;
  const backendDemoProjectService = new BackendDemoProjectService({
    store: demoStore,
    fetcher: createAuthenticatedBackendDemoFetchPort(backendDemoSession),
    skillTrust: createManagedSkillTrustPort(createManagedSkillTrustSnapshotLoader(
      () => {
        initSkillManager();
        return getAllSkills();
      },
      getTagsMap,
    )),
  });
  const defaultEndpoints = [
    {
      backendProjectId: "ligu-manage",
      wooMetadataProjectId: "942177d5ad0a41cea83f53095818655b",
      testEndpoint: isDev()
        ? "http://localhost:8009/api"
        : "https://ligumanagetest.ligumahjong1.com/api",
    },
    {
      backendProjectId: "bossdomino-manage",
      wooMetadataProjectId: "7bc3b6d7bab847c79e06d440326e055e",
      testEndpoint: isDev()
        ? "http://localhost:8081/tha_dummy_manage_war_exploded/api"
        : "https://bossdominomanagetest.123ht.net/api",
    },
  ] as const;
  const migratedWooMetadataProjectIds: Readonly<Record<string, readonly string[]>> = {
    "bossdomino-manage": ["6fbf0b1901c2442bb37e2bb72fc98a77"],
  };
  backendDemoReady = (async () => {
    for (const defaultEndpoint of defaultEndpoints) {
      const configuredProject = await demoStore.getProject(defaultEndpoint.backendProjectId);
      const shouldMigrateWooProjectId = configuredProject
        && migratedWooMetadataProjectIds[defaultEndpoint.backendProjectId]?.includes(
          configuredProject.wooMetadataProjectId,
        );
      const shouldUseLocalBossEndpoint = isDev()
        && defaultEndpoint.backendProjectId === "bossdomino-manage"
        && configuredProject?.testEndpoint !== defaultEndpoint.testEndpoint;
      if (!configuredProject || shouldMigrateWooProjectId || shouldUseLocalBossEndpoint) {
        await backendDemoProjectService.saveProject(defaultEndpoint);
      }
    }
  })();
  const demoSkillInstaller = new BackendDemoSkillInstaller(
    demoStore,
    backendDemoProjectService,
    createSkillManagerBackendDemoInstallPort(initSkillManager),
  );
  backendDemoSkillInstaller = demoSkillInstaller;
  const backendDemoManagers = new WeakMap<object, BrowserWorkbenchManager>();
  const getBackendDemoManager = (view: object): BrowserWorkbenchManager => {
    const manager = backendDemoManagers.get(view);
    if (!manager) throw new Error("Browser Workbench preview manager is unavailable.");
    return manager;
  };
  const backendDemoSurface = new BackendDemoSurfaceHost({
    preloadPath: getBackendDemoPreloadPath(),
    createView: (preferences, context) => {
      const window = mainWindow;
      if (!window || window.isDestroyed()) {
        throw new Error("Browser Workbench is not ready yet.");
      }
      const manager = new BrowserWorkbenchManager(window, context.techCcSessionId, {
        resolveWorkspaceRoot: () => sessions.getSession(context.techCcSessionId)?.cwd ?? process.cwd(),
        createView: () => new WebContentsView({ webPreferences: preferences }),
        attachView: (view) => browserWorkbenchViewHost.attach(view),
        detachView: (view) => browserWorkbenchViewHost.detach(view),
      });
      const view = manager.prepareManagedView();
      backendDemoManagers.set(view, manager);
      backendDemoBrowserWorkbench = manager;
      return view;
    },
    loadView: async (view, url) => {
      await getBackendDemoManager(view).openManagedUrl(url);
    },
    attachView: (view) => {
      const bounds = (view as WebContentsView).getBounds();
      getBackendDemoManager(view).setBounds(bounds);
    },
    detachView: (view) => getBackendDemoManager(view).hideManagedView(),
    destroyView: (view) => {
      const manager = getBackendDemoManager(view);
      manager.close();
      backendDemoManagers.delete(view);
      if (backendDemoBrowserWorkbench === manager) {
        backendDemoBrowserWorkbench = null;
      }
    },
    createBridgeSessionId: randomUUID,
    onRuntimeEvent: (input) => {
      if (mainWindow === window && !window.isDestroyed()) {
        window.webContents.send("backend-demo-runtime:event", input);
      }
    },
    queryPreview: async ({ manifest, request }) => await backendDemoQueryClient.query({
      manifest,
      request,
    }),
    createAuthentication: async ({ manifest, pageSpec }) => (
      await backendDemoQueryClient.createBrowserAuthentication({
        manifest,
        wooMetadataProjectId: pageSpec.project.wooMetadataProjectId,
      })
    ),
  });
  backendDemoRuntime = createBackendDemoMainRuntime({
    ipcMain: {
      handle: (channel, handler) => ipcMain.handle(channel, (event, input) => handler(event, input)),
      removeHandler: (channel) => ipcMain.removeHandler(channel),
    },
    rendererWebContents: window.webContents,
    surface: backendDemoSurface,
    bridgeHost: backendDemoSurface,
    runtimeResolver: {
      refreshRuntime: async (backendProjectId) => {
        await backendDemoReady;
        return await backendDemoProjectService.refreshRuntime(backendProjectId);
      },
    },
    beforePresent: () => {
      hideAllBrowserWorkbenches();
    },
    persistPageSpec: async ({ techCcSessionId, pageSpec }) => {
      await demoStore.saveDraft({ sessionId: techCcSessionId, status: "confirmed", pageSpec });
    },
    listProjects: async () => {
      await backendDemoReady;
      return await demoStore.listProjects();
    },
    saveProject: async (input) => await backendDemoProjectService.saveProject(input),
    installSkill: async (input) => {
      await backendDemoReady;
      const backendProjectId = input && typeof input === "object"
        && typeof (input as { backendProjectId?: unknown }).backendProjectId === "string"
        ? (input as { backendProjectId: string }).backendProjectId.trim()
        : "";
      if (!backendProjectId) throw new Error("Backend project ID is required to install its Skill.");
      return await demoSkillInstaller.installCandidate(backendProjectId);
    },
  });
}

function isIgnorableStreamError(error: unknown): error is NodeJS.ErrnoException {
    return Boolean(
        error &&
        typeof error === "object" &&
        "code" in error &&
        (error.code === "EPIPE" || error.code === "EIO" || error.code === "ERR_STREAM_DESTROYED"),
    );
}

function installStdIoGuards(): void {
    const swallowBrokenPipe = (error: Error) => {
        if (isIgnorableStreamError(error)) {
            return;
        }
        throw error;
    };

    process.stdout?.on("error", swallowBrokenPipe);
    process.stderr?.on("error", swallowBrokenPipe);
    process.on("uncaughtException", (error) => {
        if (isIgnorableStreamError(error)) {
            return;
        }
        throw error;
    });
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

async function loadRenderer(window: BrowserWindow): Promise<void> {
    if (!isDev()) {
        await window.loadFile(getUIPath());
        return;
    }

    const devUrl = `http://localhost:${DEV_PORT}`;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= 30; attempt += 1) {
        try {
            await window.loadURL(devUrl);
            return;
        } catch (error) {
            lastError = error;
            if (attempt === 30) break;
            await sleep(300);
        }
    }

    throw lastError instanceof Error
        ? lastError
        : new Error(`无法连接开发服务器：${devUrl}`);
}

async function scheduleDevAutostart(): Promise<void> {
    if (!isDev()) return;

    const prompt = process.env.AGENT_COWORK_DEV_AUTOSTART_PROMPT?.trim();
    if (!prompt) return;
    const continuePrompt = process.env.AGENT_COWORK_DEV_CONTINUE_PROMPT?.trim();

    const cwd = process.env.AGENT_COWORK_DEV_AUTOSTART_CWD?.trim() || undefined;

    setTimeout(async () => {
        try {
            const title = await generateSessionTitle(prompt);
            void handleClientEvent({
                type: "session.start",
                payload: { title, prompt, cwd, allowedTools: "*" }
            });

            if (!continuePrompt) return;

            const deadline = Date.now() + 60_000;
            const timer = setInterval(() => {
                if (!sessions) return;
                const latest = sessions
                    .listSessions()
                    .find((session) => session.lastPrompt === prompt);

                if (!latest) return;

                if (latest.status === "completed" && latest.claudeSessionId) {
                    clearInterval(timer);
                    void handleClientEvent({
                        type: "session.continue",
                        payload: { sessionId: latest.id, prompt: continuePrompt }
                    });
                    return;
                }

                if (latest.status === "error" || Date.now() > deadline) {
                    clearInterval(timer);
                    console.error("[dev-autostart] Continue prompt skipped because the initial session did not complete in time.");
                }
            }, 1500);
        } catch (error) {
            console.error("[dev-autostart] Failed to bootstrap session:", error);
        }
    }, 1800);
}

function killViteDevServer(): void {
    if (!isDev()) return;
    if (process.env.TECH_CC_HUB_ISOLATED_DEV === "1") return;
    try {
        if (process.platform === 'win32') {
            execSync(`for /f "tokens=5" %a in ('netstat -ano ^| findstr :${DEV_PORT}') do taskkill /PID %a /F`, { stdio: 'ignore', shell: 'cmd.exe' });
        } else {
            execSync(`lsof -ti:${DEV_PORT} | xargs kill -9 2>/dev/null || true`, { stdio: 'ignore' });
        }
    } catch {
        // Process may already be dead
    }
}

function cleanup(): void {
  if (cleanupComplete || cleanupRunning) return;
  cleanupRunning = true;
  try {
    globalShortcut.unregisterAll();
    stopKnowledgeDirectoryWatchers();
    stopPolling();
    stopDevBackendBridge?.();
    stopDevBackendBridge = null;
    channelBridgeController?.stop();
    channelBridgeController = null;
    unsubscribeChannelConfig?.();
    unsubscribeChannelConfig = null;
    setChannelReplySender(null);
    setBrowserToolHost(null);
    setDbmanageBrowserHost(null);
    setDesignToolHost(null);
    void workspacePluginManager?.closeAll();
    workspacePluginManager = null;
    void pluginRuntimeManager?.stop();
    pluginRuntimeManager = null;
    pluginHost = null;
    disabledRuntimePluginIds.clear();
    codexRuntimeLoginManager?.dispose();
    codexRuntimeLoginManager = null;
    modelCatalogSyncScheduler?.stop();
    modelCatalogSyncScheduler = null;
    closeBackendDemoForWindowLifecycle();
    backendDemoRuntime?.dispose();
    backendDemoRuntime = null;
    closeAllBrowserWorkbenches();
    cleanupTerminalProcesses();
    cleanupAllSessions();
    killViteDevServer();
    cleanupComplete = true;
  } finally {
    cleanupRunning = false;
  }
}

function handleSignal(): void {
    cleanup();
    app.quit();
}

function registerReloadShortcuts(): void {
    if (!mainWindow) {
        return;
    }

    const reloadWindow = () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            closeAllBrowserWorkbenches();
            mainWindow.webContents.reload();
        }
    };

    const reloadWindowIgnoringCache = () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            closeAllBrowserWorkbenches();
            mainWindow.webContents.reloadIgnoringCache();
        }
    };

    const shortcuts = [
        { accelerator: "CommandOrControl+R", handler: reloadWindow },
        { accelerator: "F5", handler: reloadWindow },
        { accelerator: "CommandOrControl+Shift+R", handler: reloadWindowIgnoringCache },
    ];
    const registeredAccelerators = new Set<string>();

    const registerFocusedShortcuts = () => {
        if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isFocused()) {
            return;
        }

        for (const shortcut of shortcuts) {
            if (registeredAccelerators.has(shortcut.accelerator)) {
                continue;
            }

            try {
                const registered = globalShortcut.register(shortcut.accelerator, shortcut.handler);
                if (registered) {
                    registeredAccelerators.add(shortcut.accelerator);
                    continue;
                }
                console.warn(`[main] Failed to register focused shortcut: ${shortcut.accelerator}`);
            } catch (error) {
                console.warn(`[main] Failed to bind focused shortcut ${shortcut.accelerator}:`, error);
            }
        }
    };

    const unregisterFocusedShortcuts = () => {
        for (const accelerator of registeredAccelerators) {
            globalShortcut.unregister(accelerator);
        }
        registeredAccelerators.clear();
    };

    mainWindow.on("focus", registerFocusedShortcuts);
    mainWindow.on("blur", unregisterFocusedShortcuts);
    mainWindow.on("closed", unregisterFocusedShortcuts);
    registerFocusedShortcuts();
}

function registerQuitShortcut(): void {
    if (process.platform === "darwin") {
        return;
    }

    try {
        const registered = globalShortcut.register("CommandOrControl+Q", () => {
            cleanup();
            app.quit();
        });
        if (!registered) {
            console.warn("[main] Failed to register quit shortcut: CommandOrControl+Q");
        }
    } catch (error) {
        console.warn("[main] Failed to bind quit shortcut CommandOrControl+Q:", error);
    }
}

function readPromptAttachmentPayload(attachments?: unknown[]): PromptAttachment[] {
    return Array.isArray(attachments) ? (attachments as PromptAttachment[]) : [];
}

type ApiModelsProvider = SharedApiProviderMode;

type ApiConfigTestPayload = {
    profileId?: string;
    baseURL?: string;
    apiKey?: string;
    model?: string;
    provider?: ApiModelsProvider;
};

function loadApiConfigSettingsForRenderer(): ApiConfigSettings {
    return redactApiConfigSettingsForRenderer(loadApiConfigSettings());
}

type RendererSessionListPayload = { archived?: boolean; limit?: number };

function listRendererSessionPayload(payload?: RendererSessionListPayload) {
    const archived = Boolean(payload?.archived);
    const limit = typeof payload?.limit === "number" ? payload.limit : undefined;
    const sessionList = listStoredSessionsForRenderer(archived, { limit });
    log.info("[sessions:list] renderer hydration", {
        archived,
        limit: limit ?? 80,
        count: sessionList.length,
    });
    return { sessions: sessionList, archived };
}

function registerCoreRendererIpcHandlers(): void {
    ipcMainHandle("get-api-config", () => loadApiConfigSettingsForRenderer());
    ipcMainHandle("check-api-config", () => {
        const config = getCurrentApiConfig();
        const rendererConfig = config
            ? redactApiConfigSettingsForRenderer({ profiles: [config] }).profiles[0] ?? null
            : null;
        return { hasConfig: rendererConfig !== null, config: rendererConfig };
    });
    ipcMainHandle("get-global-config", () => loadGlobalRuntimeConfig());
    ipcMainHandle("save-global-config", (_: IpcMainInvokeEvent, config: unknown) => {
        try {
            saveGlobalRuntimeConfig(config as Record<string, unknown>);
            return { success: true };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    });
}

// These APIs are consumed during the renderer's first React effects. Register
// them before loading the window so a cold packaged launch cannot be mistaken
// for an empty model configuration.
registerCoreRendererIpcHandlers();

function saveApiConfigSettingsFromRenderer(config: ApiConfigSettings): void {
    saveApiConfigSettings(mergeRendererApiConfigSettings(config, loadApiConfigSettings()));
}

function resolveApiKeyForTest(payload: ApiConfigTestPayload, provider: ApiModelsProvider): string {
    const apiKey = payload.apiKey?.trim() ?? "";
    if (provider !== "codex" || apiKey !== CODEX_OAUTH_STORED_CREDENTIAL || !payload.profileId) {
        return apiKey;
    }
    return loadApiConfigSettings().profiles.find((profile) => (
        profile.id === payload.profileId && profile.provider === "codex"
    ))?.apiKey ?? "";
}

const DEEPSEEK_OPENAI_BASE_URL = "https://api.deepseek.com";
const DEEPSEEK_ANTHROPIC_BASE_URL = "https://api.deepseek.com/anthropic";
const MINIMAX_MODELS_ENDPOINT = `${MINIMAX_ANTHROPIC_BASE_URL}/v1/models`;
function resolveApiModelsProvider(provider: unknown, baseURL: string): ApiModelsProvider {
    return resolveSharedApiProviderMode(provider, baseURL);
}

function normalizeApiBaseURLForModels(value: string, provider: ApiModelsProvider): string {
    if (provider === "boke") {
        return BOKE_GATEWAY_BASE_URL;
    }
    if (provider === "deepseek") {
        return DEEPSEEK_ANTHROPIC_BASE_URL;
    }
    if (provider === "codex") {
        return CODEX_OAUTH_BASE_URL;
    }
    if (provider === "minimax") {
        return MINIMAX_ANTHROPIC_BASE_URL;
    }

    const trimmed = value.trim();
    if (!trimmed) return "";

    const url = new URL(trimmed);
    const pathname = url.pathname.replace(/\/+$/, "");

    if (!pathname || pathname === "/" || pathname.startsWith("/console")) {
        url.pathname = "/v1";
    } else if (pathname.endsWith("/models")) {
        url.pathname = pathname.replace(/\/models$/, "");
    }

    return url.toString().replace(/\/$/, "");
}

function buildModelsEndpoint(baseURL: string, provider: ApiModelsProvider): { endpoint: string; normalizedBaseURL: string } {
    if (provider === "deepseek") {
        return {
            endpoint: `${DEEPSEEK_OPENAI_BASE_URL}/models`,
            normalizedBaseURL: DEEPSEEK_ANTHROPIC_BASE_URL,
        };
    }
    if (provider === "codex") {
        return {
            endpoint: `${CODEX_OAUTH_BASE_URL}/backend-api/codex/models`,
            normalizedBaseURL: CODEX_OAUTH_BASE_URL,
        };
    }
    if (provider === "minimax") {
        return {
            endpoint: MINIMAX_MODELS_ENDPOINT,
            normalizedBaseURL: MINIMAX_ANTHROPIC_BASE_URL,
        };
    }

    const normalizedBaseURL = normalizeApiBaseURLForModels(baseURL, provider);
    const url = new URL(normalizedBaseURL);
    const pathname = url.pathname.replace(/\/+$/, "");
    url.pathname = pathname.endsWith("/v1") ? `${pathname}/models` : `${pathname}/v1/models`;
    return {
        endpoint: url.toString(),
        normalizedBaseURL,
    };
}

function getMiniMaxFallbackContextWindow(modelName: string): number {
    return modelName === MINIMAX_DEFAULT_MODEL ? MINIMAX_M3_CONTEXT_WINDOW : MINIMAX_M2_CONTEXT_WINDOW;
}

function readCodexModelIdsFromCache(): string[] {
    const codexHome = process.env.CODEX_HOME?.trim() || join(homedir(), ".codex");
    const cachePath = join(codexHome, "models_cache.json");
    if (!existsSync(cachePath)) {
        return [];
    }

    try {
        return extractCodexModelIdsFromCache(JSON.parse(readFileSync(cachePath, "utf8")));
    } catch (error) {
        console.warn("[codex] failed to read models cache:", error);
        return [];
    }
}

async function fetchApiModels(payload: { baseURL?: string; apiKey?: string; provider?: ApiModelsProvider }, signal?: AbortSignal): Promise<{ success: boolean; models?: ImportedApiModel[]; baseURL?: string; error?: string }> {
    const rawBaseURL = payload?.baseURL?.trim() ?? "";
    const apiKey = payload?.apiKey?.trim() ?? "";
    const provider = resolveApiModelsProvider(payload?.provider, rawBaseURL);
    const baseURL = rawBaseURL || (provider === "deepseek"
        ? DEEPSEEK_ANTHROPIC_BASE_URL
        : provider === "codex"
            ? CODEX_OAUTH_BASE_URL
            : provider === "minimax"
                ? MINIMAX_ANTHROPIC_BASE_URL
                : "");

    if (!baseURL) {
        return { success: false, error: "请先填写接口地址。" };
    }
    if (provider === "codex") {
        const cacheModels = readCodexModelIdsFromCache();
        return {
            success: true,
            models: toImportedApiModels(mergeCodexModelIds(cacheModels), 200_000),
            baseURL: CODEX_OAUTH_BASE_URL,
        };
    }
    if (!apiKey) {
        return { success: false, error: "请先填写 API 密钥。" };
    }

    try {
        const { endpoint, normalizedBaseURL } = buildModelsEndpoint(baseURL, provider);
        const response = await fetch(endpoint, {
            signal,
            headers: {
                authorization: `Bearer ${apiKey}`,
                "x-api-key": apiKey,
            },
        });

        if (!response.ok) {
            const message = await response.text();
            return { success: false, error: message || response.statusText };
        }

        const responsePayload = await response.json() as unknown;
        const fallbackContextWindow = provider === "deepseek" ? 1_000_000 : undefined;
        const importedModels = provider === "minimax"
            ? extractMiniMaxTextModelsFromListPayload(responsePayload)
            : extractApiModelsFromListPayload(responsePayload);
        const models = importedModels.map((model) => ({
            ...model,
            contextWindow: model.contextWindow ?? (provider === "minimax" ? getMiniMaxFallbackContextWindow(model.name) : fallbackContextWindow),
        }));
        if (models.length === 0) {
            return { success: false, error: "接口没有返回可用模型。" };
        }

        return {
            success: true,
            models,
            baseURL: normalizedBaseURL,
        };
    } catch (error) {
        return {
            success: false,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

function buildMessagesEndpoint(baseURL: string, provider: ApiModelsProvider): { endpoint: string; normalizedBaseURL: string } {
    if (provider === "deepseek") {
        return {
            endpoint: `${DEEPSEEK_ANTHROPIC_BASE_URL}/v1/messages`,
            normalizedBaseURL: DEEPSEEK_ANTHROPIC_BASE_URL,
        };
    }
    if (provider === "codex") {
        return {
            endpoint: `${CODEX_OAUTH_BASE_URL}/backend-api/codex/responses`,
            normalizedBaseURL: CODEX_OAUTH_BASE_URL,
        };
    }
    if (provider === "minimax") {
        return {
            endpoint: `${MINIMAX_ANTHROPIC_BASE_URL}/v1/messages`,
            normalizedBaseURL: MINIMAX_ANTHROPIC_BASE_URL,
        };
    }

    const normalizedBaseURL = normalizeApiBaseURLForModels(baseURL, provider);
    const url = new URL(normalizedBaseURL);
    const pathname = url.pathname.replace(/\/+$/, "");
    url.pathname = pathname.endsWith("/v1") ? `${pathname}/messages` : `${pathname}/v1/messages`;
    return {
        endpoint: url.toString(),
        normalizedBaseURL,
    };
}

function extractApiErrorText(payload: string): string {
    const trimmed = payload.trim();
    if (!trimmed) {
        return "";
    }

    try {
        const parsed = JSON.parse(trimmed) as { error?: { message?: unknown }; message?: unknown };
        const message = parsed.error?.message ?? parsed.message;
        return typeof message === "string" && message.trim() ? message.trim() : trimmed;
    } catch {
        return trimmed;
    }
}

async function testApiConfig(payload: ApiConfigTestPayload): Promise<{ success: boolean; message?: string; endpoint?: string; model?: string; error?: string }> {
    const rawBaseURL = payload?.baseURL?.trim() ?? "";
    const model = payload?.model?.trim() ?? "";
    const provider = resolveApiModelsProvider(payload?.provider, rawBaseURL);
    const apiKey = resolveApiKeyForTest(payload, provider);
    const baseURL = rawBaseURL || (provider === "deepseek"
        ? DEEPSEEK_ANTHROPIC_BASE_URL
        : provider === "codex"
            ? CODEX_OAUTH_BASE_URL
            : provider === "minimax"
                ? MINIMAX_ANTHROPIC_BASE_URL
                : "");

    if (!baseURL || !apiKey || !model) {
        return { success: false, error: provider === "codex" ? "请先完成 Codex OAuth 授权并选择默认主模型。" : "请先填写接口地址、API Key 和默认主模型。" };
    }

    try {
        if (provider === "codex") {
            const credential = parseCodexOAuthCredential(apiKey);
            const codexRequest = buildCodexResponsesRequest({
                model,
                max_tokens: 8,
                messages: [
                    {
                        role: "user",
                        content: "ping",
                    },
                ],
            });
            const endpoint = new URL(getCodexResponsesPath(model), CODEX_OAUTH_BASE_URL).toString();
            const response = await fetch(endpoint, {
                method: "POST",
                headers: buildCodexRequestHeaders(credential, true),
                body: JSON.stringify({
                    ...codexRequest,
                    stream: true,
                }),
            });
            const responseText = await response.text();
            if (!response.ok) {
                return {
                    success: false,
                    endpoint,
                    model,
                    error: extractApiErrorText(responseText) || response.statusText,
                };
            }
            const message = toAnthropicMessageResponse(parseCodexResponsesStream(responseText), model);
            return {
                success: true,
                endpoint,
                model,
                message: `测试通过：${message.model || model} 已通过 Codex OAuth 响应。`,
            };
        }

        const { endpoint } = buildMessagesEndpoint(baseURL, provider);
        const response = await fetch(endpoint, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                "anthropic-version": "2023-06-01",
                authorization: `Bearer ${apiKey}`,
                "x-api-key": apiKey,
            },
            body: JSON.stringify({
                model,
                max_tokens: 8,
                messages: [
                    {
                        role: "user",
                        content: "ping",
                    },
                ],
            }),
        });
        const responseText = await response.text();
        if (!response.ok) {
            return {
                success: false,
                endpoint,
                model,
                error: extractApiErrorText(responseText) || response.statusText,
            };
        }

        return {
            success: true,
            endpoint,
            model,
            message: `测试通过：${model} 已响应。`,
        };
    } catch (error) {
        return {
            success: false,
            model,
            error: error instanceof Error ? error.message : String(error),
        };
    }
}

type PromptOptimizeResult = {
    success: boolean;
    optimizedPrompt?: string;
    model?: string;
    error?: string;
};

const PROMPT_OPTIMIZE_TIMEOUT_MS = 45_000;
const PROMPT_OPTIMIZE_MAX_INPUT_CHARS = 20_000;
const PROMPT_OPTIMIZE_MAX_TOKENS = 1_800;

function buildPromptOptimizeMessages(prompt: string): Array<{ role: "user"; content: string }> {
    return [{
        role: "user",
        content: [
            "请优化下面这段用户输入，让它更适合作为 agent 执行 prompt。",
            "",
            "要求：",
            "- 保留原意、语言和关键信息，不要编造用户没有说的事实。",
            "- 如果原文是中文，输出中文；如果原文是英文，输出英文。",
            "- 让目标、上下文、约束、期望输出和验收标准更清楚。",
            "- 只输出优化后的 prompt 正文，不要解释，不要 Markdown 代码围栏。",
            "",
            "原始 prompt：",
            prompt,
        ].join("\n"),
    }];
}

function sanitizeOptimizedPrompt(text: string): string {
    return text
        .trim()
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim()
        .replace(/^```(?:markdown|md|text)?[^\S\r\n]*(?:\r?\n|$)/i, "")
        .replace(/\r?\n```[^\S\r\n]*$/i, "")
        .replace(/^(?:优化后的\s*)?(?:prompt|提示词|提示)\s*[：:]\s*/i, "")
        .trim();
}

function extractOptimizedPromptText(payload: unknown): string {
    if (!payload || typeof payload !== "object") {
        return "";
    }

    const record = payload as Record<string, unknown>;
    const content = record.content;
    if (typeof content === "string") {
        return content;
    }
    if (Array.isArray(content)) {
        return content
            .map((block) => {
                if (!block || typeof block !== "object") return "";
                const text = (block as { text?: unknown }).text;
                return typeof text === "string" ? text : "";
            })
            .filter(Boolean)
            .join("\n");
    }

    const choices = record.choices;
    if (Array.isArray(choices)) {
        return choices
            .map((choice) => {
                if (!choice || typeof choice !== "object") return "";
                const choiceRecord = choice as { message?: { content?: unknown }; text?: unknown };
                if (typeof choiceRecord.message?.content === "string") return choiceRecord.message.content;
                if (typeof choiceRecord.text === "string") return choiceRecord.text;
                return "";
            })
            .filter(Boolean)
            .join("\n");
    }

    return "";
}

async function optimizePrompt(payload: { prompt?: string; model?: string; configProfileId?: string }): Promise<PromptOptimizeResult> {
    const prompt = payload?.prompt?.trim() ?? "";
    if (!prompt) {
        return { success: false, error: "请先在输入框里写一段 prompt。" };
    }
    if (prompt.length > PROMPT_OPTIMIZE_MAX_INPUT_CHARS) {
        return { success: false, error: `当前 prompt 过长，请先压缩到 ${PROMPT_OPTIMIZE_MAX_INPUT_CHARS} 字以内。` };
    }

    const resolved = resolveApiConfigForModel(payload?.model, payload?.configProfileId);
    if (!resolved) {
        return { success: false, error: "当前没有可用模型，请先在设置里启用配置。" };
    }

    const config = resolved.config;
    const model = resolved.model;
    const provider = resolveApiModelsProvider(config.provider, config.baseURL);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PROMPT_OPTIMIZE_TIMEOUT_MS);

    try {
        const messages = buildPromptOptimizeMessages(prompt);
        const system = "你是一个严谨的 prompt 优化器。你的输出会直接替换用户输入框内容，所以只能输出优化后的 prompt 正文。";

        if (provider === "codex") {
            const credential = parseCodexOAuthCredential(config.apiKey);
            const codexRequest = buildCodexResponsesRequest({
                model,
                max_tokens: PROMPT_OPTIMIZE_MAX_TOKENS,
                messages: [
                    { role: "user", content: `${system}\n\n${messages[0].content}` },
                ],
            });
            const endpoint = new URL(getCodexResponsesPath(model), CODEX_OAUTH_BASE_URL).toString();
            const response = await fetch(endpoint, {
                method: "POST",
                signal: controller.signal,
                headers: buildCodexRequestHeaders(credential, true),
                body: JSON.stringify({
                    ...codexRequest,
                    stream: true,
                }),
            });
            const responseText = await response.text();
            if (!response.ok) {
                return { success: false, model, error: extractApiErrorText(responseText) || response.statusText };
            }

            const message = toAnthropicMessageResponse(parseCodexResponsesStream(responseText), model);
            const optimizedPrompt = sanitizeOptimizedPrompt(extractOptimizedPromptText(message));
            if (!optimizedPrompt) {
                return { success: false, model, error: "模型没有返回可用的优化结果。" };
            }
            return { success: true, model, optimizedPrompt };
        }

        const { endpoint } = buildMessagesEndpoint(config.baseURL, provider);
        const response = await fetch(endpoint, {
            method: "POST",
            signal: controller.signal,
            headers: {
                "content-type": "application/json",
                "anthropic-version": "2023-06-01",
                authorization: `Bearer ${config.apiKey}`,
                "x-api-key": config.apiKey,
            },
            body: JSON.stringify({
                model,
                max_tokens: PROMPT_OPTIMIZE_MAX_TOKENS,
                temperature: 0.2,
                system,
                messages,
            }),
        });
        const responseText = await response.text();
        let responsePayload: unknown = {};
        try {
            responsePayload = responseText ? JSON.parse(responseText) : {};
        } catch {
            responsePayload = {};
        }
        if (!response.ok) {
            return { success: false, model, error: extractApiErrorText(responseText) || response.statusText };
        }

        const optimizedPrompt = sanitizeOptimizedPrompt(extractOptimizedPromptText(responsePayload));
        if (!optimizedPrompt) {
            return { success: false, model, error: "模型没有返回可用的优化结果。" };
        }
        return { success: true, model, optimizedPrompt };
    } catch (error) {
        const errorMessage = error instanceof Error && error.name === "AbortError"
            ? "Prompt 优化超时，请稍后重试。"
            : error instanceof Error ? error.message : String(error);
        return { success: false, model, error: errorMessage };
    } finally {
        clearTimeout(timer);
    }
}

installStdIoGuards();
app.setName("tech-cc-hub");
configureDesktopNotifications();

function configureUserDataOverride(): void {
    const userDataPath = process.env.TECH_CC_HUB_USER_DATA_DIR?.trim();
    if (!userDataPath) {
        return;
    }

    mkdirSync(userDataPath, { recursive: true });
    app.setPath("userData", userDataPath);
    app.setPath("sessionData", join(userDataPath, "session-data"));
}

function configureDevelopmentRuntimeIsolation(): void {
    if (!isDev()) {
        return;
    }

    const sessionDataPath = process.env.TECH_CC_HUB_DEV_SESSION_DATA_DIR?.trim()
        || join(app.getPath("appData"), "tech-cc-hub-dev-session");
    mkdirSync(sessionDataPath, { recursive: true });
    app.setPath("sessionData", sessionDataPath);

    if (!process.env.TECH_CC_HUB_CODEX_PROXY_PORT?.trim()) {
        process.env.TECH_CC_HUB_CODEX_PROXY_PORT = "14560";
    }
    if (!process.env.TECH_CC_HUB_ANTHROPIC_COMPAT_PROXY_PORT?.trim()) {
        process.env.TECH_CC_HUB_ANTHROPIC_COMPAT_PROXY_PORT = "14562";
    }

    console.info(`[dev] using isolated Electron session data: ${sessionDataPath}`);
    console.info(`[dev] using Codex proxy port: ${process.env.TECH_CC_HUB_CODEX_PROXY_PORT}`);
    console.info(`[dev] using Anthropic compatibility proxy port: ${process.env.TECH_CC_HUB_ANTHROPIC_COMPAT_PROXY_PORT}`);
}

function logStartupEnvironment(): void {
    const codeGraphRuntime = getManagedCodeGraphRuntimeInfo();
    const startupInfo = {
        version: app.getVersion(),
        isPackaged: app.isPackaged,
        platform: process.platform,
        arch: process.arch,
        resourcesPath: process.resourcesPath,
        userDataPath: app.getPath("userData"),
        sessionDataPath: app.getPath("sessionData"),
        codeGraphRuntimeSource: codeGraphRuntime.source,
        codeGraphRuntimeEntry: codeGraphRuntime.entry,
        codeGraphTreeSitterPath: codeGraphRuntime.treeSitterPath,
    };

    log.info("[startup] environment", startupInfo);
    console.info("[startup] environment", startupInfo);
}

function captureRuntimeDiagnostics(): Record<string, unknown> {
    const memory = process.memoryUsage();
    try {
        const appMetrics = app.getAppMetrics();
        return {
            mainProcessMemoryMiB: {
                rss: Math.round(memory.rss / 1024 / 1024),
                heapUsed: Math.round(memory.heapUsed / 1024 / 1024),
                external: Math.round(memory.external / 1024 / 1024),
            },
            browserWorkbenchManagers: browserWorkbenches.size,
            processCount: appMetrics.length,
            processes: appMetrics.map((metric) => ({
                pid: metric.pid,
                type: metric.type,
                workingSetMiB: Math.round((metric.memory?.workingSetSize ?? 0) / 1024),
            })),
        };
    } catch (error) {
        return {
            mainProcessMemoryMiB: {
                rss: Math.round(memory.rss / 1024 / 1024),
                heapUsed: Math.round(memory.heapUsed / 1024 / 1024),
                external: Math.round(memory.external / 1024 / 1024),
            },
            browserWorkbenchManagers: browserWorkbenches.size,
            metricsError: getErrorMessage(error),
        };
    }
}

configureUserDataOverride();
configureDevelopmentRuntimeIsolation();
wantaCloudAuthManager = new WantaCloudAuthManager({
    store: new WantaCloudAuthStore(app.getPath("userData")),
    protocolScheme: wantaCloudProtocolScheme,
});

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
    app.quit();
} else {
    registerCodexOAuthProtocolClient();
}
if (hasSingleInstanceLock) {
    registerWantaCloudProtocolClient(wantaCloudProtocolScheme);
}

app.on("second-instance", (_event, commandLine) => {
    if (
        !activateCodexOAuthDeepLink(commandLine)
        && !activateWooAuthDeepLink(commandLine)
        && !activateWantaCloudDeepLink(commandLine)
        && mainWindow
        && !mainWindow.isDestroyed()
    ) {
        focusDesktopWindow(mainWindow);
    }
});

app.on("open-url", (event, url) => {
    if (!activateCodexOAuthDeepLink([url]) && !activateWooAuthDeepLink([url]) && !activateWantaCloudDeepLink([url])) return;
    event.preventDefault();
});

// Initialize everything when app is ready
app.on("ready", async () => {
    if (!hasSingleInstanceLock) return;
    installOomolCorsShim();
    installTechccVisualizationProtocol();
    startKnowledgeDirectoryWatchers();
    Menu.setApplicationMenu(null);
    logStartupEnvironment();
    addServerEventListener((event) => {
      if (event.type !== "stream.user_prompt" || !event.payload.attachments?.length) return;
      void workspacePluginManager?.syncSessionImages({
        sessionId: event.payload.sessionId,
        attachments: event.payload.attachments,
      });
    });
    const appIconPath = getIconPath();
    if (process.platform === "darwin" && app.dock) {
        app.setActivationPolicy("regular");
        await app.dock.show();
        const dockIcon = nativeImage.createFromPath(appIconPath);
        if (!dockIcon.isEmpty()) {
            app.dock.setIcon(dockIcon);
        }
    }
    // Setup event handlers
    app.on("before-quit", cleanup);
    app.on("will-quit", cleanup);
    app.on("window-all-closed", () => {
        cleanup();
        app.quit();
    });

    process.on("SIGTERM", handleSignal);
    process.on("SIGINT", handleSignal);
    process.on("SIGHUP", handleSignal);

    // Create main window
    mainWindow = new BrowserWindow({
        width: 1480,
        height: 900,
        minWidth: 1180,
        minHeight: 600,
        title: "tech-cc-hub",
        webPreferences: {
            preload: getPreloadPath(),
            spellcheck: process.platform !== "darwin",
        },
        icon: appIconPath,
        titleBarStyle: "hiddenInset",
        backgroundColor: "#FAF9F6",
        trafficLightPosition: { x: 15, y: 18 }
    });
    openConnectorRuntimeManager = new OpenConnectorRuntimeManager({
        dir: app.getPath("userData"),
        encryption: safeStorage,
    });
    setOpenConnectorRuntimeManager(openConnectorRuntimeManager);
    // 登录态助手：扩展通过 native messaging host 实时推送登录态，主进程注入
    // BrowserView 的 persist:tech-cc-hub-browser session。
    //
    // 打包后 resources/login-bridge 是只读的（安装目录），host 脚本需要写 .cmd/manifest，
    // 因此首次启动把整个 login-bridge 目录复制到 userData，host/location/注册都指向 userData 副本。
    // dev 环境直接用源码目录。
    const loginBridgeDir = app.isPackaged
      ? join(app.getPath("userData"), "login-bridge")
      : join(app.getAppPath(), "extensions", "login-state-assistant", "bridge");
    if (app.isPackaged) {
      const source = join(process.resourcesPath, "login-bridge");
      if (existsSync(source)) {
        try {
          mkdirSync(loginBridgeDir, { recursive: true });
          cpSync(source, loginBridgeDir, { recursive: true, force: true });
          console.info("[login-bridge] copied runtime to userData:", loginBridgeDir);
        } catch (err) {
          console.error("[login-bridge] failed to copy runtime:", err);
        }
      }
    }
    const loginBridgeHostScript = app.isPackaged
      ? join(loginBridgeDir, "bridge", "login-bridge-host.cjs")
      : join(loginBridgeDir, "login-bridge-host.cjs");
    loginStateBridge = new LoginStateBridge({
      locationDir: loginBridgeDir,
    });
    setLoginStateBridge(loginStateBridge);
    registerLoginBridgeIpc(loginStateBridge, { hostScriptPath: loginBridgeHostScript });
    try {
      await loginStateBridge.start();
      console.info("[login-bridge] listening on 127.0.0.1:", loginStateBridge.getStatus().port);
    } catch (err) {
      console.error("[login-bridge] failed to start:", err);
    }
    // 自动注册 native messaging host（幂等，指向 userData 副本），保证打包后扩展能连上。
    try {
      if (existsSync(loginBridgeHostScript)) {
        const { registerNativeHost } = await import("./libs/login-bridge/login-bridge-register.js");
        const reg = await registerNativeHost(loginBridgeHostScript);
        if (reg.ok) {
          console.info("[login-bridge] native host registered:", reg.manifestPath ?? reg.registryPath ?? "");
        } else {
          console.warn("[login-bridge] native host registration skipped:", reg.error ?? "unknown");
        }
      }
    } catch (err) {
      console.warn("[login-bridge] native host registration failed:", err);
    }
    wooAuthManager = new WooAuthManager(app.getPath("userData"));
    setDefaultWooAuthManager(wooAuthManager);
    // 注入 WOO 凭据访问点：runner 组装 woo-authed MCP 时读此凭据注入 SSE/HTTP header，
    // token 全程不进大模型上下文。manager 登录/刷新/登出时通过 listener 通知版本号变化。
    configureWooAuthAccess(
        () => wooAuthManager?.getCredentials() ?? null,
        (listener) => wooAuthManager?.addCredentialsListener(listener) ?? (() => {}),
    );
    void wooAuthManager.restore().then(() => {
        // restore 成功后启动主动刷新定时器，保证 SSE header 注入的 token 始终新鲜。
        if (wooAuthManager && wooAuthManager.getState().status === "authenticated") {
            wooAuthManager.startRefreshTimer();
        }
    });
    registerWooAuthIpcHandlers();
    backendDatasetService = new BackendDatasetService({ userDataPath: app.getPath("userData") });
    const pluginEnablement = await getPluginEnablementStore().list();
    if (pluginEnablement.warnings.length > 0) {
      console.warn("[plugin-runtime] Plugin enablement store was invalid; using default enablement.");
    }
    disabledRuntimePluginIds.clear();
    pluginEnablement.disabledPluginIds.forEach((pluginId) => disabledRuntimePluginIds.add(pluginId));
    pluginRuntimeManager = new PluginRuntimeManager({
      pluginsRoot: workspacePluginsRoot(),
      userDataPath: app.getPath("userData"),
      disabledPluginIds: () => [...disabledRuntimePluginIds],
      invokeHost: invokePluginHostCapability,
    });
    pluginHost = new PluginHost({
      manager: pluginRuntimeManager,
      isPluginEnabled: (pluginId) => !disabledRuntimePluginIds.has(pluginId),
    });
    await pluginRuntimeManager.start();
    codexRuntimeLoginManager = new CodexRuntimeLoginManager({
        appPath: app.getAppPath(),
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        userDataPath: app.getPath("userData"),
        openExternal: async (url) => await shell.openExternal(url),
        loadSettings: loadApiConfigSettings,
        saveSettings: saveApiConfigSettings,
        emit: (event) => {
            if (mainWindow && !mainWindow.isDestroyed()) {
                if (event.type === "completed" || event.type === "failed") {
                    focusDesktopWindow(mainWindow);
                }
                mainWindow.webContents.send("codex-oauth-runtime-event", JSON.stringify(event));
                openCodexOAuthDeepLink(event);
            }
        },
    });
    activateCodexOAuthDeepLink(process.argv);
    activateWooAuthDeepLink(process.argv);
    activateWantaCloudDeepLink(process.argv);
    flushPendingCodexOAuthDeepLinkActivation();
    flushPendingWooAuthDeepLinkActivation();
    flushPendingWantaCloudDeepLinkActivation();
    mainWindow.webContents.on("did-start-navigation", (_event, _url, isInPlace, isMainFrame) => {
        if (isMainFrame && !isInPlace) {
            closeBackendDemoForWindowLifecycle();
            closeAllBrowserWorkbenches();
        }
    });
    mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
        if (!isMainFrame) return;
        log.error("[main-window] did-fail-load", {
            errorCode,
            errorDescription,
            validatedURL,
            ...captureRuntimeDiagnostics(),
        });
    });
    mainWindow.webContents.on("console-message", (details) => {
        const { level, message, lineNumber, sourceId } = details;
        if (level !== "warning" && level !== "error" && !/error|exception|failed|uncaught/i.test(message)) {
            return;
        }
        log.error("[renderer][console-message]", {
            level,
            message,
            line: lineNumber,
            sourceId,
        });
    });
    mainWindow.webContents.on("before-input-event", (event, input) => {
        const key = input.key.toLowerCase();
        const usesPrimaryModifier = input.meta || input.control;
        if (!usesPrimaryModifier) return;

        if (process.platform === "darwin" && key === "q" && input.meta && !input.control && !input.alt && !input.shift) {
            event.preventDefault();
            cleanup();
            app.quit();
            return;
        }

        if (key !== "r") return;
        closeBackendDemoForWindowLifecycle();
        closeAllBrowserWorkbenches();
        if (!mainWindow || mainWindow.isDestroyed()) return;
        event.preventDefault();
        if (input.shift) {
            mainWindow.webContents.reloadIgnoringCache();
            return;
        }
        mainWindow.webContents.reload();
    });
    mainWindow.on("unresponsive", () => {
        log.error("[main-window] unresponsive", captureRuntimeDiagnostics());
    });
    mainWindow.on("responsive", () => {
        log.info("[main-window] responsive", captureRuntimeDiagnostics());
    });
    mainWindow.webContents.on("render-process-gone", (_event, details) => {
        log.error("[main-window] render-process-gone", {
            reason: details.reason,
            exitCode: details.exitCode,
            ...captureRuntimeDiagnostics(),
        });
        closeBackendDemoForWindowLifecycle();
        closeAllBrowserWorkbenches();
    });
    mainWindow.on("closed", () => {
        closeBackendDemoForWindowLifecycle();
        mainWindow = null;
        closeAllBrowserWorkbenches();
    });
    setBrowserToolHost({
      open: (sessionId, url) => openBrowserWorkbenchForIpc(url, sessionId),
      close: (sessionId) => closeBrowserWorkbench(sessionId),
      setBounds: (sessionId, bounds) => getBrowserWorkbench(sessionId)?.setBounds(bounds) ?? buildBrowserWorkbenchFallbackState(),
      reload: (sessionId) => getBrowserWorkbench(sessionId)?.reload() ?? buildBrowserWorkbenchFallbackState(),
      goBack: (sessionId) => getBrowserWorkbench(sessionId)?.goBack() ?? buildBrowserWorkbenchFallbackState(),
      goForward: (sessionId) => getBrowserWorkbench(sessionId)?.goForward() ?? buildBrowserWorkbenchFallbackState(),
      getState: (sessionId) => getBrowserWorkbench(sessionId)?.getState() ?? buildBrowserWorkbenchFallbackState(),
      getConsoleLogs: (sessionId, limit) => getBrowserWorkbench(sessionId)?.getConsoleLogs(limit) ?? [],
      getNetworkLogs: (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "Browser workbench is not initialized." };
        }
        return browserWorkbench.getNetworkLogs(input);
      },
      httpRequest: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "Browser workbench is not initialized." };
        }
        return await browserWorkbench.httpRequest(input);
      },
      extractPageSnapshot: async (sessionId) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.extractPageSnapshot();
      },
      extractRenderedContent: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.extractRenderedContent(input);
      },
      captureVisible: async (sessionId) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.captureVisible();
      },
      saveScreenshot: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.saveScreenshot(input);
      },
      savePdf: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.savePdf(input);
      },
      manageCookies: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.manageCookies(input);
      },
      manageStorage: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.manageStorage(input);
      },
      getDomStats: async (sessionId) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.getDomStats();
      },
      getInteractiveSnapshot: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.getInteractiveSnapshot(input);
      },
      clickElement: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.clickElement(input);
      },
      runElementAction: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.runElementAction(input);
      },
      fillElement: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.fillElement(input);
      },
      getElementInfo: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.getElementInfo(input);
      },
      pressKey: (sessionId, key) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, key, state: buildBrowserWorkbenchFallbackState(), error: "浏览器工作台尚未初始化。" };
        }
        return browserWorkbench.pressKey(key);
      },
      sendKeyEvent: (sessionId, action, key) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, action, key, state: buildBrowserWorkbenchFallbackState(), error: "浏览器工作台尚未初始化。" };
        }
        return browserWorkbench.sendKeyEvent(action, key);
      },
      sendKeyboardText: (sessionId, action, text) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, action, textLength: text.length, state: buildBrowserWorkbenchFallbackState(), error: "浏览器工作台尚未初始化。" };
        }
        return browserWorkbench.sendKeyboardText(action, text);
      },
      sendMouseEvent: (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, action: input.action, state: buildBrowserWorkbenchFallbackState(), error: "浏览器工作台尚未初始化。" };
        }
        return browserWorkbench.sendMouseEvent(input);
      },
      evaluateJavaScript: async (sessionId, expression) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.evaluateJavaScript(expression);
      },
      scrollPage: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.scrollPage(input);
      },
      waitFor: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.waitFor(input);
      },
      queryNodes: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.queryNodes(input);
      },
      inspectStyles: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.inspectStyles(input);
      },
      applyStyles: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.applyStyles(input);
      },
      inspectAtPoint: async (sessionId, point) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return null;
        }
        return await browserWorkbench.inspectAtPoint(point);
      },
      setAnnotationMode: async (sessionId, enabled) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return buildBrowserWorkbenchFallbackState();
        }
        return await browserWorkbench.setAnnotationMode(enabled);
      },
      clickAt: (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return {
            success: false,
            action: input.dblClick ? "dblclick" : "click",
            state: buildBrowserWorkbenchFallbackState(),
            error: "浏览器工作台尚未初始化。",
          };
        }
        return browserWorkbench.clickAt(input);
      },
      dragElement: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.dragElement(input);
      },
      fillForm: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        const errors: string[] = [];
        let filled = 0;
        for (const element of input.elements) {
          const result = await browserWorkbench.runElementAction({
            action: "fill",
            target: element.target,
            value: element.value,
            strategy: element.strategy,
            index: element.index,
          });
          if (result.success) {
            filled += 1;
          } else {
            errors.push(`${element.target}: ${result.error ?? "fill failed"}`);
          }
        }
        return {
          success: errors.length === 0,
          result: {
            filled,
            total: input.elements.length,
            errors: errors.length > 0 ? errors : undefined,
          },
          error: errors.length > 0 ? errors.join("\n") : undefined,
        };
      },
      navigatePage: (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return buildBrowserWorkbenchFallbackState();
        }
        const type = input.type || (input.url ? "url" : "reload");
        if (type === "url" && input.url) {
          return openBrowserWorkbenchForIpc(input.url, sessionId);
        }
        if (type === "back") {
          return browserWorkbench.goBack();
        }
        if (type === "forward") {
          return browserWorkbench.goForward();
        }
        return browserWorkbench.reload();
      },
      resizeView: (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return buildBrowserWorkbenchFallbackState();
        }
        return browserWorkbench.resizeView(input);
      },
      setDialogPolicy: async (sessionId, mode: BrowserWorkbenchDialogPolicyMode) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, mode, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.setDialogPolicy(mode);
      },
      handleDialog: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.handleDialog(input);
      },
      uploadFile: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.uploadFile(input);
      },
      enhancedSnapshot: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.enhancedSnapshot(input);
      },
      listNetworkRequests: (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return browserWorkbench.listNetworkRequests(input);
      },
      getNetworkRequest: async (sessionId, reqid) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.getNetworkRequest(reqid);
      },
      listConsoleMessages: (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return browserWorkbench.listConsoleMessages(input);
      },
      getConsoleMessage: (sessionId, msgid) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return browserWorkbench.getConsoleMessage(msgid);
      },
      startPerformanceTrace: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, state: buildBrowserWorkbenchFallbackState(), error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.startPerformanceTrace(input);
      },
      stopPerformanceTrace: async (sessionId) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, state: buildBrowserWorkbenchFallbackState(), error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.stopPerformanceTrace();
      },
      emulate: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, state: buildBrowserWorkbenchFallbackState(), error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.emulate(input);
      },
      listPages: (sessionId) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return browserWorkbench.listPages();
      },
      selectPage: (sessionId, pageId) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return buildBrowserWorkbenchFallbackState();
        }
        return browserWorkbench.selectPage(pageId);
      },
      newPage: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return buildBrowserWorkbenchFallbackState();
        }
        return await browserWorkbench.newPage(input);
      },
      evaluateScriptEnhanced: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.evaluateScriptEnhanced(input);
      },
    });
    setDbmanageBrowserHost({
      open: (sessionId, url) => openBrowserWorkbenchForIpc(url, sessionId),
      evaluateJavaScript: async (sessionId, expression) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.evaluateJavaScript(expression);
      },
    });
    setDesignToolHost({
      getState: (sessionId) => getBrowserWorkbench(sessionId)?.getState() ?? buildBrowserWorkbenchFallbackState(),
      getElementInfo: async (sessionId, input) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.getElementInfo(input);
      },
      captureVisible: async (sessionId) => {
        const browserWorkbench = getBrowserWorkbench(sessionId);
        if (!browserWorkbench) {
          return { success: false, error: "浏览器工作台尚未初始化。" };
        }
        return await browserWorkbench.captureVisible();
      },
    });

    registerBrowserWorkbenchIpcHandlers(ipcMainHandle, {
      openBrowserWorkbench: openBrowserWorkbenchForIpc,
      closeBrowserWorkbench,
      hideAllBrowserWorkbenches,
      getBrowserWorkbench,
      getInspectableBrowserWorkbench: (sessionId) => {
        const resolvedSessionId = resolveBrowserWorkbenchSessionId(sessionId);
        if (
          backendDemoBrowserWorkbench
          && backendDemoRuntime?.ownsBrowserNavigation(
            resolvedSessionId,
            backendDemoBrowserWorkbench.getState().url,
          )
        ) {
          return backendDemoBrowserWorkbench;
        }
        return getBrowserWorkbench(resolvedSessionId);
      },
      setActiveDemoBounds: (bounds) => {
        backendDemoRuntime?.setActiveBounds(bounds);
      },
    });
    initializeBackendDemoRuntime();

    try {
        await loadRenderer(mainWindow);
        mainWindow.show();
        mainWindow.focus();
        if (process.platform === "darwin") {
            app.focus({ steal: true });
        }
        modelCatalogSyncScheduler = startModelCatalogSyncScheduler({
            sync: async (signal) => {
                const result = await syncManagedModelCatalog({
                    loadSettings: loadApiConfigSettings,
                    saveSettings: saveApiConfigSettings,
                    fetchModels: async (profile, requestSignal) => await fetchApiModels({
                        baseURL: profile.baseURL,
                        apiKey: profile.apiKey,
                        provider: profile.provider,
                    }, requestSignal),
                    onModelsAdded: (payload) => broadcastServerEvent({
                        type: "model.catalog.updated",
                        payload,
                    }),
                    signal,
                });
                for (const error of result.errors) {
                    console.warn(`[model-catalog-sync] ${error.profileName}: ${error.error}`);
                }
            },
            onError: (error) => console.warn("[model-catalog-sync] unexpected failure:", error),
        });
    } catch (error) {
        console.error("[main] Failed to load renderer:", error);
        dialog.showErrorBox(
            "桌面端启动失败",
            error instanceof Error ? error.message : String(error)
        );
        cleanup();
        app.quit();
        return;
    }
    appAutoUpdater.initialize(broadcastAppUpdateStatus);

    registerQuitShortcut();
    registerReloadShortcuts();

    pollResources(mainWindow);
    void scheduleDevAutostart();
    registerSkillManagerHandlers();
    const teambtionProjectMapDbPath = join(app.getPath("userData"), "teambtion-project-map.db");
    initializeProjectWorkspaceMapStore(teambtionProjectMapDbPath);
    console.log("[main] Teambtion project workspace map initialized");
    registerGitWorkbenchIpcHandlers();
    const cronBusyGuard = new CronBusyGuard();
    const systemWorkspacePath = ensureSystemWorkspace();

    const sendCronMessage = async (conversationId: string, text: string, executionMode?: string) => {
      const store = sessions;
      const scheduledContext = {
        promptOrigin: { kind: "task-notification", subkind: "scheduled-trigger" },
        toolPermissionPolicy: "unattended-auto-approve",
      } as const;
      const handleScheduledClientEvent = (event: Parameters<typeof handleClientEvent>[0]) => {
        if (event.type !== "session.start" && event.type !== "session.continue") {
          return handleClientEvent(event, scheduledContext);
        }
        if (event.type === "session.start") {
          return handleClientEvent({
            type: "session.start",
            payload: {
              ...event.payload,
              runtime: {
                ...event.payload.runtime,
                permissionMode: RELEASE_DEFAULT_PERMISSION_MODE,
              },
            },
          }, scheduledContext);
        }
        return handleClientEvent({
          type: "session.continue",
          payload: {
            ...event.payload,
            runtime: {
              ...event.payload.runtime,
              permissionMode: RELEASE_DEFAULT_PERMISSION_MODE,
            },
          },
        }, scheduledContext);
      };
      if (!store) {
        console.error("[CronExecutor] SessionStore 未初始化");
        return;
      }

      // new_conversation mode: always create a fresh session
      if (executionMode === "new_conversation") {
        const cwd =
          conversationId === "__system__"
            ? systemWorkspacePath
            : (store.getSession(conversationId)?.cwd ?? systemWorkspacePath);
        await handleScheduledClientEvent({
          type: "session.start",
          payload: { title: "定时任务", cwd, prompt: text },
        });
        return;
      }

      // System workspace tasks: find or create a system session
      if (conversationId === "__system__") {
        const allSessions = store.listSessions();
        const systemSession = allSessions.find((s) => s.cwd === systemWorkspacePath);

        if (systemSession) {
          await handleScheduledClientEvent({
            type: "session.continue",
            payload: { sessionId: systemSession.id, prompt: text },
          });
        } else {
          await handleScheduledClientEvent({
            type: "session.start",
            payload: {
              title: "系统工作区",
              cwd: systemWorkspacePath,
              prompt: text,
            },
          });
        }
      } else {
        // Normal session task
        await handleScheduledClientEvent({
          type: "session.continue",
          payload: { sessionId: conversationId, prompt: text },
        });
      }
    };

    const cronExecutor = new CronJobExecutor(cronBusyGuard, sendCronMessage, (conversationId) => {
      if (conversationId === "__system__") {
        return sessions.listSessions().some(
          (session) => session.cwd === systemWorkspacePath && session.status === "running",
        );
      }
      return sessions.getSession(conversationId)?.status === "running";
    });
    const cronEventEmitter = new IpcCronEventEmitter();
    const cronRepo = new CronRepository();
    const cronService = new CronService(cronRepo, cronEventEmitter, cronExecutor);
    setCronService(cronService);
    registerCronIpcHandlers(cronService, async (params) => {
      const dedicatedSession = await createDedicatedCronTaskSession({
        store: sessions,
        sourceConversationId: params.conversationId,
        taskName: params.name,
        fallbackCwd: systemWorkspacePath,
      });
      broadcastServerEvent({
        type: "session.status",
        payload: {
          sessionId: dedicatedSession.session.id,
          status: "idle",
          title: dedicatedSession.session.title,
          cwd: dedicatedSession.session.cwd,
          model: dedicatedSession.session.model,
          configProfileId: dedicatedSession.session.configProfileId,
          executionMode: dedicatedSession.session.executionMode,
          reasoningMode: dedicatedSession.session.reasoningMode,
          permissionMode: dedicatedSession.session.permissionMode,
          activate: false,
        },
      });
      if (dedicatedSession.messages.length > 0) {
        broadcastServerEvent({
          type: "session.history",
          payload: {
            sessionId: dedicatedSession.session.id,
            status: "idle",
            messages: dedicatedSession.messages,
            mode: "replace",
            hasMore: false,
          },
        });
      }
      return {
        conversationId: dedicatedSession.session.id,
        conversationTitle: dedicatedSession.session.title,
      };
    });
    cronService.init().catch((err) => console.error("[main] CronService 初始化失败:", err));
    // Initialize task system
    const taskDbPath = join(app.getPath("userData"), "tasks.db");
    initializeTaskExecutor(taskDbPath);
    console.log("[main] Task executor initialized");

    // Initialize note CRUD
    const noteDbPath = join(app.getPath("userData"), "notes.db");
    initializeNoteRepository(noteDbPath);
    console.log("[main] Note repository initialized");

    // Initialize chat message annotations
    const annotationDbPath = join(app.getPath("userData"), "annotations.db");
    initializeAnnotationStore(annotationDbPath);
    registerAnnotationIpcHandlers(ipcMainHandle);
    console.log("[main] Annotation store initialized");
    const restartChannelBridge = () => {
      channelBridgeController?.stop();
      channelBridgeController = startChannelBridge(async (message) => {
        await handleClientEvent({
          type: "channel.message.receive",
          payload: message,
        });
      }, handleLarkCardAction);
      setChannelReplySender(channelBridgeController);
    };
    restartChannelBridge();
    unsubscribeChannelConfig = onGlobalRuntimeConfigSaved(() => restartChannelBridge());

    if (isDev()) {
      const bridge = startDevBackendBridge({
        port: DEV_BACKEND_BRIDGE_PORT,
        platform: process.platform,
        handlers: {
          getStaticData: () => getStaticData(),
          sendClientEvent: async (event: ClientEvent) => {
            const emittedEvents: ServerEvent[] = [];
            const unsubscribe = addServerEventListener((nextEvent) => {
              emittedEvents.push(nextEvent);
            });
            try {
              await handleClientEvent(event);
            } finally {
              unsubscribe();
            }
            return { success: true, events: emittedEvents };
          },
          listSessions: (payload?: { archived?: boolean; limit?: number }) => listRendererSessionPayload(payload),
          listSlashCommands: (payload?: { cwd?: string }) => ({
            commands: buildSessionSlashCommandItems({ cwd: payload?.cwd }) ?? [],
          }),
          generateSessionTitle: async (userInput: string | null, options?: { model?: string }) => await generateSessionTitle(userInput, options),
          getRecentCwds: (limit?: number) => {
            const boundedLimit = limit ? Math.min(Math.max(limit, 1), 20) : 8;
            return sessions.listRecentCwds(boundedLimit);
          },
          getSystemWorkspace: () => ensureSystemWorkspace(),
          selectDirectory: async () => {
            const result = await dialog.showOpenDialog(mainWindow!, {
              properties: ["openDirectory"],
            });
            if (result.canceled) return null;
            try {
              return realpathSync(result.filePaths[0]);
            } catch {
              return result.filePaths[0];
            }
          },
          getApiConfig: () => loadApiConfigSettingsForRenderer(),
          getOpenConnectorSummary: async () => await openConnectorRuntimeManager?.getSummary() ?? null,
          getOpenConnectorStatus: async () => await openConnectorRuntimeManager?.getStatus() ?? { kind: "unknown" },
          saveOpenConnector: async (input: { baseUrl?: string; consoleUrl?: string; runtimeToken?: string }) => {
            if (!openConnectorRuntimeManager) return { success: false, error: "OpenConnector 运行时尚未初始化。" };
            try {
              const summary = await openConnectorRuntimeManager.save({
                baseUrl: input?.baseUrl ?? "",
                ...(input?.consoleUrl !== undefined ? { consoleUrl: input.consoleUrl } : {}),
                ...(input?.runtimeToken !== undefined ? { runtimeToken: input.runtimeToken } : {}),
              });
              return { success: true, summary };
            } catch (error) {
              return { success: false, error: getErrorMessage(error) };
            }
          },
          testOpenConnector: async (input: { baseUrl?: string; runtimeToken?: string }) => {
            if (!openConnectorRuntimeManager) return { kind: "error" as const, error: "OpenConnector 运行时尚未初始化。" };
            try {
              return await openConnectorRuntimeManager.test({
                baseUrl: input?.baseUrl ?? "",
                ...(input?.runtimeToken !== undefined ? { runtimeToken: input.runtimeToken } : {}),
              });
            } catch (error) {
              return { kind: "error" as const, error: getErrorMessage(error) };
            }
          },
          clearOpenConnectorToken: async () => {
            if (!openConnectorRuntimeManager) return { success: false, error: "OpenConnector 运行时尚未初始化。" };
            try {
              return { success: true, summary: await openConnectorRuntimeManager.clearToken() };
            } catch (error) {
              return { success: false, error: getErrorMessage(error) };
            }
          },
          removeOpenConnector: async () => {
            if (!openConnectorRuntimeManager) return { success: false, error: "OpenConnector 运行时尚未初始化。" };
            try {
              await openConnectorRuntimeManager.remove();
              return { success: true };
            } catch (error) {
              return { success: false, error: getErrorMessage(error) };
            }
          },
          saveApiConfig: (config: unknown) => {
            saveApiConfigSettingsFromRenderer(config as ApiConfigSettings);
            return { success: true };
          },
          fetchApiModels: async (payload: { baseURL?: string; apiKey?: string; provider?: ApiModelsProvider }) => await fetchApiModels(payload),
          testApiConfig: async (payload: ApiConfigTestPayload) => await testApiConfig(payload),
          getGlobalConfig: () => loadGlobalRuntimeConfig(),
          saveGlobalConfig: (config: unknown) => {
            saveGlobalRuntimeConfig(config as Record<string, unknown>);
            return { success: true };
          },
          getAgentRuleDocuments: () => loadAgentRuleDocuments(),
          saveUserAgentRuleDocument: (markdown: unknown) => {
            saveUserAgentRuleDocument(typeof markdown === "string" ? markdown : "");
            return { success: true };
          },
          invoke: async (channel: string, ...args: unknown[]) => {
            if (channel === "prompt:optimize") {
              return await optimizePrompt(args[0] as { prompt?: string; model?: string });
            }
            if (channel === "sessions:list") {
              const payload = args[0] as { archived?: boolean; limit?: number } | undefined;
              return listRendererSessionPayload(payload);
            }
            if (channel === "slash-commands:list") {
              const payload = args[0] as { cwd?: string } | undefined;
              return { commands: buildSessionSlashCommandItems({ cwd: payload?.cwd }) ?? [] };
            }
            if (channel === "channel:resolve-workspace-labels") {
              return await resolveChannelWorkspaceDisplayNames(args[0], getChannelsRoot());
            }
            if (channel === "plugins:getOpenComputerUseStatus") {
              return await getOpenComputerUsePluginStatus();
            }
            if (channel === "plugins:checkOpenComputerUseUpdate") {
              return await checkOpenComputerUsePluginUpdate();
            }
            if (channel === "plugins:installOpenComputerUse") {
              return await installOpenComputerUsePlugin();
            }
            if (channel === "plugins:updateOpenComputerUse") {
              return await updateOpenComputerUsePlugin();
            }
            if (channel === "plugins:getFigmaOfficialStatus") {
              return await getFigmaOfficialPluginStatus();
            }
            if (channel === "plugins:installFigmaOfficial") {
              return installFigmaOfficialPlugin();
            }
            if (channel === "plugins:connectFigmaOfficial") {
              return await connectFigmaOfficialPlugin();
            }
            if (channel === "plugins:connectFigmaCodexOfficial") {
              return await connectFigmaCodexOfficialPlugin();
            }
            if (channel === "plugins:connectFigmaPatOfficial") {
              return await connectFigmaPatOfficialPlugin(args[0]);
            }
            if (channel === "plugins:connectFigmaDesktopOfficial") {
              return await connectFigmaDesktopOfficialPlugin();
            }
            if (channel === "shell:openExternal") {
              const url = args[0];
              if (typeof url !== "string" || !/^https?:\/\//i.test(url)) {
                return { success: false, error: "Invalid external URL." };
              }
              await shell.openExternal(url);
              return { success: true };
            }
            if (channel === "terminal:run") {
              return await runTerminalCommandForRenderer(args[0]);
            }
            if (channel === "terminal:start") {
              return startTerminalProcessForRenderer(args[0]);
            }
            if (channel === "terminal:list") {
              return listTerminalProcessesForRenderer();
            }
            if (channel === "terminal:stop") {
              return await stopTerminalProcessForRenderer(args[0]);
            }
            if (channel === "codegraph:status" || channel === "codegraph:sync") {
              return await handleCodeGraphUiInvoke(channel, args[0]);
            }
            if (channel === "plugin-platform:list") {
              return await listPluginPlatformCatalog();
            }
            if (channel === "plugin-platform:set-enabled") {
              const input = args[0];
              if (!input || typeof input !== "object" || Array.isArray(input)) {
                throw new Error("Plugin enablement request requires pluginId and enabled.");
              }
              const pluginId = typeof (input as { pluginId?: unknown }).pluginId === "string"
                ? (input as { pluginId: string }).pluginId.trim()
                : "";
              const enabled = (input as { enabled?: unknown }).enabled;
              if (!pluginId || typeof enabled !== "boolean") {
                throw new Error("Plugin enablement request requires pluginId and enabled.");
              }
              const nextEnabled = await getPluginEnablementStore().setEnabled(pluginId, enabled);
              if (!nextEnabled) {
                disabledRuntimePluginIds.add(pluginId);
                await workspacePluginManager?.closePlugin(pluginId);
              } else {
                disabledRuntimePluginIds.delete(pluginId);
              }
              await pluginRuntimeManager?.reload();
              return { pluginId, enabled: nextEnabled };
            }
            if (channel === "plugin-host:snapshot") {
              return getPluginHost().snapshot();
            }
            if (channel === "plugin-host:invoke") {
              const input = args[0];
              if (!input || typeof input !== "object" || Array.isArray(input)) {
                throw new Error("Plugin host invocation requires pluginId, channel, and payload.");
              }
              const request = input as { pluginId?: unknown; channel?: unknown; payload?: unknown };
              const pluginId = typeof request.pluginId === "string" ? request.pluginId.trim() : "";
              const pluginChannel = typeof request.channel === "string" ? request.channel.trim() : "";
              if (!pluginId || !pluginChannel) {
                throw new Error("Plugin host invocation requires pluginId and channel.");
              }
              return await getPluginHost().invoke(pluginId, pluginChannel, request.payload);
            }
            if (channel === "plugin-host:reload") {
              await getPluginHost().reload();
              return undefined;
            }
            if (channel === "codex-oauth-runtime-start" || channel === "codex-oauth-runtime-cancel") {
              return { success: false, error: "Codex 账号连接仅支持 Electron 桌面端。" };
            }
            if (channel.startsWith("git:")) {
              return await handleGitWorkbenchInvoke(channel, ...args);
            }
            if (channel.startsWith("skills:")) {
              return await handleSkillManagerInvoke(channel, ...args);
            }
            throw new Error(`Unsupported dev bridge invoke channel: ${channel}`);
          },
          checkApiConfig: () => {
            const config = getCurrentApiConfig();
            const rendererConfig = config
              ? redactApiConfigSettingsForRenderer({ profiles: [config] }).profiles[0] ?? null
              : null;
            return { hasConfig: rendererConfig !== null, config: rendererConfig };
          },
          debugSaveTraceSnapshot: (snapshot: unknown) => {
            const debugDir = join(app.getPath("userData"), "debug-artifacts");
            mkdirSync(debugDir, { recursive: true });
            const filePath = join(debugDir, `trace-dom-snapshot-${Date.now()}.json`);
            writeFileSync(filePath, JSON.stringify(snapshot, null, 2), "utf8");
            return { success: true, path: filePath };
          },
          preprocessImageAttachments: async (payload: { prompt?: string; selectedModel?: string; attachments?: unknown[] }) => {
            const attachments = readPromptAttachmentPayload(payload?.attachments);
            return await preprocessImageAttachments({
              config: resolveImagePreprocessApiConfig(payload?.selectedModel),
              prompt: payload?.prompt ?? "",
              selectedModel: payload?.selectedModel,
              attachments,
            });
          },
          getAppUpdateStatus: () => appAutoUpdater.getStatus(),
          checkForAppUpdates: async () => await appAutoUpdater.checkForUpdates(),
          downloadAppUpdate: async () => await appAutoUpdater.downloadUpdate(),
          installAppUpdate: () => appAutoUpdater.quitAndInstall(),
          openBrowserWorkbench: (url: string, sessionId?: string) => openBrowserWorkbenchForIpc(url, sessionId),
          closeBrowserWorkbench: (sessionId?: string) => getBrowserWorkbench(sessionId)!.close(),
          setBrowserWorkbenchBounds: (bounds: BrowserWorkbenchBounds, sessionId?: string) => getBrowserWorkbench(sessionId)!.setBounds(bounds),
          hideAllBrowserWorkbenches,
          reloadBrowserWorkbench: (sessionId?: string) => getBrowserWorkbench(sessionId)!.reload(),
          goBackBrowserWorkbench: (sessionId?: string) => getBrowserWorkbench(sessionId)!.goBack(),
          goForwardBrowserWorkbench: (sessionId?: string) => getBrowserWorkbench(sessionId)!.goForward(),
          getBrowserWorkbenchState: (sessionId?: string) => getBrowserWorkbench(sessionId)!.getState(),
          getBrowserWorkbenchConsoleLogs: (limit?: number, sessionId?: string) => getBrowserWorkbench(sessionId)!.getConsoleLogs(limit),
          getBrowserWorkbenchFetchLogs: (input?: BrowserWorkbenchNetworkLogInput, sessionId?: string) => getBrowserWorkbench(sessionId)!.getNetworkLogs(input),
          captureBrowserWorkbenchVisible: async (sessionId?: string) => await getBrowserWorkbench(sessionId)!.captureVisible(),
          inspectBrowserWorkbenchAtPoint: async (point: { x: number; y: number }, sessionId?: string) => await getBrowserWorkbench(sessionId)!.inspectAtPoint(point),
          clickBrowserWorkbenchAtPoint: (point: { x: number; y: number; dblClick?: boolean }, sessionId?: string) => getBrowserWorkbench(sessionId)!.clickAt(point),
          clearBrowserWorkbenchAnnotations: async (sessionId?: string) => await getBrowserWorkbench(sessionId)!.clearAnnotations(),
          removeBrowserWorkbenchAnnotation: async (annotationId: string, sessionId?: string) => await getBrowserWorkbench(sessionId)!.removeAnnotation(annotationId),
          setBrowserWorkbenchAnnotationMode: async (enabled: boolean, sessionId?: string) => await getBrowserWorkbench(sessionId)!.setAnnotationMode(enabled),
          startBrowserWorkbenchRecording: async (sessionId?: string) => await getBrowserWorkbench(sessionId)!.startRecording(),
          stopBrowserWorkbenchRecording: async (sessionId?: string) => await getBrowserWorkbench(sessionId)!.stopRecording(),
          getBrowserWorkbenchRecordingState: (sessionId?: string) => getBrowserWorkbench(sessionId)!.getRecordingState(),
          setBrowserWorkbenchRecordingAssertionMode: async (enabled: boolean, sessionId?: string) => await getBrowserWorkbench(sessionId)!.setRecordingAssertionMode(enabled),
          runBrowserWorkbenchRecording: async (sessionId?: string) => await getBrowserWorkbench(sessionId)!.runRecording(),
          cancelBrowserWorkbenchRecordingRun: (sessionId?: string) => getBrowserWorkbench(sessionId)!.cancelRecordingRun(),
          openBrowserWorkbenchRecordingRunOutput: async (sessionId?: string) => await getBrowserWorkbench(sessionId)!.openRecordingRunOutput(),
          openBrowserWorkbenchRecordingTraceViewer: async (sessionId?: string) => await getBrowserWorkbench(sessionId)!.openRecordingTraceViewer(),
          listBrowserWorkbenchRecordings: (sessionId?: string, limit?: number) => getBrowserWorkbench(sessionId)!.listRecordingHistory(limit),
          loadBrowserWorkbenchRecording: (rootPath: string, sessionId?: string) => getBrowserWorkbench(sessionId)!.loadRecordingHistory(rootPath),
          updateBrowserWorkbenchRecordingArtifact: (artifactPath: string, content: string, sessionId?: string) => getBrowserWorkbench(sessionId)!.updateRecordingArtifact({ artifactPath, content }),
          startBrowserWorkbenchRecordingLocatorPick: async (actionId: string, sessionId?: string) => await getBrowserWorkbench(sessionId)!.startRecordingLocatorPick(actionId),
          cancelBrowserWorkbenchRecordingLocatorPick: async (sessionId?: string) => await getBrowserWorkbench(sessionId)!.cancelRecordingLocatorPick(),
          addBrowserWorkbenchRecordingAssertion: async (input: { kind: BrowserWorkbenchRecordedAction["kind"]; value?: string; key?: string; selector?: string }, sessionId?: string) => await getBrowserWorkbench(sessionId)!.addRecordingAssertion(input),
          repairBrowserWorkbenchRecordingLocator: async (actionId: string, selector: string, sessionId?: string) => await getBrowserWorkbench(sessionId)!.repairRecordingLocator({ actionId, selector }),
        },
        subscribeServerEvents: (listener) => addServerEventListener(listener as (event: ServerEvent) => void),
        subscribeBrowserEvents: (listener) => {
          const browserListener = listener as (event: BrowserWorkbenchEvent) => void;
          browserWorkbenchEventListeners.add(browserListener);
          return () => browserWorkbenchEventListeners.delete(browserListener);
        },
      });
      stopDevBackendBridge = () => bridge.stop();
    }

    ipcMainHandle("getStaticData", () => {
        return getStaticData();
    });

    ipcMainHandle("clipboard:read-image", () => {
        return readNativeClipboardImagePayload(clipboard.readImage());
    });

    // 独立知识库 IPC：不复用 CodeGraph 的存储、事件或工具。
    ipcMainHandle("knowledge-base:list", () => listKnowledgeBases());
    ipcMainHandle("knowledge-base:workspace-binding:get", (_: IpcMainInvokeEvent, workspaceCwd: string) => getKnowledgeWorkspaceBinding(workspaceCwd));
    ipcMainHandle("knowledge-base:workspace-binding:set", (_: IpcMainInvokeEvent, input: { workspaceCwd: string; baseIds: string[] }) => setKnowledgeWorkspaceBinding(input.workspaceCwd, input.baseIds));
    ipcMainHandle("knowledge-base:create", async (_: IpcMainInvokeEvent, input: Parameters<typeof createKnowledgeBase>[0]) => await createKnowledgeBase(input));
    ipcMainHandle("knowledge-base:delete", (_: IpcMainInvokeEvent, baseId: string) => deleteKnowledgeBase(baseId));
    ipcMainHandle("knowledge-base:items", (_: IpcMainInvokeEvent, baseId: string) => listKnowledgeItems(baseId));
    ipcMainHandle("knowledge-base:directory-items", (_: IpcMainInvokeEvent, input: { baseId: string; directoryId: string; browsePath?: string }) => listKnowledgeDirectoryEntries(input.baseId, input.directoryId, input.browsePath));
    ipcMainHandle("knowledge-base:item-preview", (_: IpcMainInvokeEvent, input: { baseId: string; itemId: string }) => getKnowledgeItemPreview(input.baseId, input.itemId));
    ipcMainHandle("knowledge-base:item-chunks", (_: IpcMainInvokeEvent, input: { baseId: string; itemId: string }) => listKnowledgeItemChunks(input.baseId, input.itemId));
    ipcMainHandle("knowledge-base:reindex-item", (_: IpcMainInvokeEvent, input: { baseId: string; itemId: string; traceId?: string }) => reindexKnowledgeItem(input.baseId, input.itemId, input.traceId));
    ipcMainHandle("knowledge-base:reindex-directory", (_: IpcMainInvokeEvent, input: { baseId: string; directoryId: string; traceId?: string }) => reindexKnowledgeDirectory(input.baseId, input.directoryId, input.traceId));
    ipcMainHandle("knowledge-base:reindex-failed", (_: IpcMainInvokeEvent, input: { baseId: string; directoryId: string; browsePath?: string; traceId?: string }) => reindexFailedKnowledgeItems(input.baseId, input.directoryId, input.browsePath, input.traceId));
    ipcMainHandle("knowledge-base:update", (_: IpcMainInvokeEvent, input: { baseId: string; patch: Parameters<typeof updateKnowledgeBase>[1] }) => updateKnowledgeBase(input.baseId, input.patch));
    ipcMainHandle("knowledge-base:delete-items", (_: IpcMainInvokeEvent, input: { baseId: string; itemIds: string[] }) => deleteKnowledgeItems(input.baseId, input.itemIds));
    ipcMainHandle("knowledge-base:add-files", async (event: IpcMainInvokeEvent, input: { baseId: string; traceId: string }) => {
        const { baseId, traceId } = input;
        console.info("[knowledge-base][picker:open]", { traceId, kind: "files", baseId });
        const owner = BrowserWindow.fromWebContents(event.sender) ?? undefined;
        const options = {
            properties: ["openFile", "multiSelections"],
            filters: [
                { name: "知识文件", extensions: ["txt", "md", "markdown", "mdx", "csv", "json", "html", "htm", "pdf", "docx", "xml", "yaml", "yml"] },
                { name: "所有文件", extensions: ["*"] },
            ],
        } satisfies Electron.OpenDialogOptions;
        const selection = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
        console.info("[knowledge-base][picker:result]", { traceId, kind: "files", canceled: selection.canceled, selectedCount: selection.filePaths.length });
        return selection.canceled ? { canceled: true, items: [] } : { canceled: false, items: await addKnowledgeFiles(baseId, selection.filePaths, traceId) };
    });
    ipcMainHandle("knowledge-base:add-directory", async (event: IpcMainInvokeEvent, input: { baseId: string; traceId: string }) => {
        const { baseId, traceId } = input;
        console.info("[knowledge-base][picker:open]", { traceId, kind: "directory", baseId });
        const owner = BrowserWindow.fromWebContents(event.sender) ?? undefined;
        const options = { properties: ["openDirectory"] } satisfies Electron.OpenDialogOptions;
        const selection = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options);
        console.info("[knowledge-base][picker:result]", { traceId, kind: "directory", canceled: selection.canceled, selectedCount: selection.filePaths.length });
        return selection.canceled ? { canceled: true, items: [] } : { canceled: false, items: await addKnowledgeDirectory(baseId, selection.filePaths[0], traceId) };
    });
    ipcMainHandle("knowledge-base:add-note", (_: IpcMainInvokeEvent, input: { baseId: string; title: string; content: string }) => addKnowledgeNote(input.baseId, input.title, input.content));
    ipcMainHandle("knowledge-base:add-url", (_: IpcMainInvokeEvent, input: { baseId: string; url: string }) => addKnowledgeUrl(input.baseId, input.url));
    ipcMainHandle("knowledge-base:search", async (_: IpcMainInvokeEvent, input: { baseIds: string[]; query: string; topK?: number }) =>
        await searchKnowledge(input.baseIds, input.query, input.topK));

    ipcMainHandle("techcc-visualization-create-launch", async (_: IpcMainInvokeEvent, payload: unknown) => {
        if (
            !payload
            || typeof payload !== "object"
            || typeof (payload as { sessionId?: unknown }).sessionId !== "string"
            || typeof (payload as { fileName?: unknown }).fileName !== "string"
        ) {
            throw new Error("Visualization launch requires sessionId and fileName.");
        }
        return await createTechccVisualizationLaunch({
            rootDir: app.getPath("userData"),
            sessionId: (payload as { sessionId: string }).sessionId,
            fileName: (payload as { fileName: string }).fileName,
        });
    });

    // Handle client events
    ipcMain.on("client-event", (_: IpcMainEvent, event: ClientEvent) => {
        void handleClientEvent(event);
    });

    // Handle session title generation
    ipcMainHandle("generate-session-title", async (_: IpcMainInvokeEvent, userInput: string | null, options?: { model?: string }) => {
        return await generateSessionTitle(userInput, options);
    });

    // Handle recent cwds request
    ipcMainHandle("get-recent-cwds", (_: IpcMainInvokeEvent, limit?: number) => {
        const boundedLimit = limit ? Math.min(Math.max(limit, 1), 20) : 8;
        return sessions.listRecentCwds(boundedLimit);
    });

    // Handle directory selection
    ipcMainHandle("select-directory", async () => {
        const result = await dialog.showOpenDialog(mainWindow!, {
            properties: ['openDirectory']
        });

	        if (result.canceled) {
	            return null;
	        }

	        try {
	            return realpathSync(result.filePaths[0]);
	        } catch {
	            return result.filePaths[0];
	        }
    });

    ipcMainHandle("get-system-workspace", () => {
        return ensureSystemWorkspace();
    });

    ipcMainHandle("openconnector:get-summary", async (): Promise<OpenConnectorSummary | null> => {
        return await openConnectorRuntimeManager?.getSummary() ?? null;
    });

    ipcMainHandle("openconnector:get-status", async (): Promise<OpenConnectorStatus> => {
        return await openConnectorRuntimeManager?.getStatus() ?? { kind: "unknown" };
    });

    ipcMainHandle("openconnector:list-apps", async () => {
        if (!openConnectorRuntimeManager) return { success: false, error: "OpenConnector 运行时尚未初始化。" };
        try {
            return { success: true, apps: await openConnectorRuntimeManager.listApps() };
        } catch (error) {
            return { success: false, error: getErrorMessage(error) };
        }
    });

    ipcMainHandle("openconnector:save", async (_: IpcMainInvokeEvent, input: { baseUrl?: string; consoleUrl?: string; runtimeToken?: string }) => {
        if (!openConnectorRuntimeManager) return { success: false, error: "OpenConnector 运行时尚未初始化。" };
        try {
            const summary = await openConnectorRuntimeManager.save({
                baseUrl: input?.baseUrl ?? "",
                ...(input?.consoleUrl !== undefined ? { consoleUrl: input.consoleUrl } : {}),
                ...(input?.runtimeToken !== undefined ? { runtimeToken: input.runtimeToken } : {}),
            });
            return { success: true, summary };
        } catch (error) {
            return { success: false, error: getErrorMessage(error) };
        }
    });

    ipcMainHandle("openconnector:test", async (_: IpcMainInvokeEvent, input: { baseUrl?: string; runtimeToken?: string }): Promise<OpenConnectorTestResult | { kind: "error"; error: string }> => {
        if (!openConnectorRuntimeManager) return { kind: "error", error: "OpenConnector 运行时尚未初始化。" };
        try {
            return await openConnectorRuntimeManager.test({
                baseUrl: input?.baseUrl ?? "",
                ...(input?.runtimeToken !== undefined ? { runtimeToken: input.runtimeToken } : {}),
            });
        } catch (error) {
            return { kind: "error", error: getErrorMessage(error) };
        }
    });

    ipcMainHandle("openconnector:clear-token", async () => {
        if (!openConnectorRuntimeManager) return { success: false, error: "OpenConnector 运行时尚未初始化。" };
        try {
            return { success: true, summary: await openConnectorRuntimeManager.clearToken() };
        } catch (error) {
            return { success: false, error: getErrorMessage(error) };
        }
    });

    ipcMainHandle("openconnector:remove", async () => {
        if (!openConnectorRuntimeManager) return { success: false, error: "OpenConnector 运行时尚未初始化。" };
        try {
            await openConnectorRuntimeManager.remove();
            return { success: true };
        } catch (error) {
            return { success: false, error: getErrorMessage(error) };
        }
    });

    ipcMainHandle("save-api-config", (_: IpcMainInvokeEvent, config: unknown) => {
        try {
            saveApiConfigSettingsFromRenderer(config as ApiConfigSettings);
            return { success: true };
        } catch (error) {
            return { 
                success: false, 
                error: error instanceof Error ? error.message : String(error) 
            };
        }
    });

    ipcMainHandle("fetch-api-models", async (_: IpcMainInvokeEvent, payload: { baseURL?: string; apiKey?: string; provider?: ApiModelsProvider }) => {
        try {
            return await fetchApiModels(payload);
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    });

    // 门户定价接口不带 CORS 头，渲染进程无法直连，只能在主进程代取 enable_groups
    // （local=企业自建 / outer=外部通用），供模型选择器区分部署方式。
    ipcMain.handle("boke:fetch-enable-groups", async () => {
        try {
            return { success: true, groups: await fetchBokeEnableGroups() };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    });

    ipcMainHandle("test-api-config", async (_: IpcMainInvokeEvent, payload: ApiConfigTestPayload) => {
        try {
            return await testApiConfig(payload);
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    });

    ipcMain.handle("prompt:optimize", async (_: IpcMainInvokeEvent, payload: { prompt?: string; model?: string }) => {
        return await optimizePrompt(payload);
    });

    ipcMainHandle("codex-oauth-runtime-start", async (_: IpcMainInvokeEvent, payload: CodexRuntimeLoginStartInput) => {
        if (!codexRuntimeLoginManager) {
            return { success: false, error: "Codex 登录 runtime 尚未初始化。" };
        }
        return await codexRuntimeLoginManager.start(payload);
    });

    ipcMainHandle("codex-oauth-runtime-cancel", async (_: IpcMainInvokeEvent, payload: { attemptId?: string }) => {
        const attemptId = payload?.attemptId?.trim();
        if (!attemptId || !codexRuntimeLoginManager) {
            return { success: false, error: "Codex 登录任务不存在。" };
        }
        return await codexRuntimeLoginManager.cancel(attemptId);
    });

    ipcMainHandle("app-update-get-status", () => {
        return appAutoUpdater.getStatus();
    });

    ipcMainHandle("app-update-check", async () => {
        return await appAutoUpdater.checkForUpdates();
    });

    ipcMainHandle("app-update-download", async () => {
        return await appAutoUpdater.downloadUpdate();
    });

    ipcMainHandle("app-update-install", () => {
        return appAutoUpdater.quitAndInstall();
    });

    ipcMainHandle("get-agent-rule-documents", () => {
        return loadAgentRuleDocuments();
    });

    ipcMainHandle("save-user-agent-rule-document", (_: IpcMainInvokeEvent, markdown: unknown) => {
        try {
            saveUserAgentRuleDocument(typeof markdown === "string" ? markdown : "");
            return { success: true };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    });

    ipcMainHandle("debug-save-trace-snapshot", (_: IpcMainInvokeEvent, snapshot: unknown) => {
        try {
            const debugDir = join(app.getPath("userData"), "debug-artifacts");
            mkdirSync(debugDir, { recursive: true });
            const filePath = join(debugDir, `trace-dom-snapshot-${Date.now()}.json`);
            writeFileSync(filePath, JSON.stringify(snapshot, null, 2), "utf8");
            return { success: true, path: filePath };
        } catch (error) {
            return {
                success: false,
                error: error instanceof Error ? error.message : String(error),
            };
        }
    });

    ipcMainHandle("preprocess-image-attachments", async (_: IpcMainInvokeEvent, payload: { prompt?: string; selectedModel?: string; attachments?: unknown[] }) => {
        try {
            const attachments = readPromptAttachmentPayload(payload?.attachments);
            return await preprocessImageAttachments({
                config: resolveImagePreprocessApiConfig(payload?.selectedModel),
                prompt: payload?.prompt ?? "",
                selectedModel: payload?.selectedModel,
                attachments,
            });
        } catch (error) {
            return {
                success: false,
                attachments: readPromptAttachmentPayload(payload?.attachments),
                error: error instanceof Error ? error.message : String(error),
            };
        }
    });

    ipcMainHandle("plugin-platform:list", async () => {
      return await listPluginPlatformCatalog();
    });

    ipcMainHandle("plugin-platform:set-enabled", async (_event: IpcMainInvokeEvent, input: unknown) => {
      if (!input || typeof input !== "object") {
        throw new Error("Plugin enablement request requires pluginId and enabled.");
      }
      const pluginId = typeof (input as { pluginId?: unknown }).pluginId === "string"
        ? (input as { pluginId: string }).pluginId.trim()
        : "";
      const enabled = (input as { enabled?: unknown }).enabled;
      if (!pluginId || typeof enabled !== "boolean") {
        throw new Error("Plugin enablement request requires pluginId and enabled.");
      }
      const nextEnabled = await getPluginEnablementStore().setEnabled(pluginId, enabled);
      if (!nextEnabled) {
        disabledRuntimePluginIds.add(pluginId);
        await workspacePluginManager?.closePlugin(pluginId);
      } else {
        disabledRuntimePluginIds.delete(pluginId);
      }
      await pluginRuntimeManager?.reload();
      return { pluginId, enabled: nextEnabled };
    });

    ipcMainHandle("plugin-host:snapshot", async () => getPluginHost().snapshot());

    ipcMainHandle("plugin-host:invoke", async (_event: IpcMainInvokeEvent, input: unknown) => {
      if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new Error("Plugin host invocation requires pluginId, channel, and payload.");
      }
      const request = input as { pluginId?: unknown; channel?: unknown; payload?: unknown };
      const pluginId = typeof request.pluginId === "string" ? request.pluginId.trim() : "";
      const channel = typeof request.channel === "string" ? request.channel.trim() : "";
      if (!pluginId || !channel) {
        throw new Error("Plugin host invocation requires pluginId and channel.");
      }
      return await getPluginHost().invoke(pluginId, channel, request.payload);
    });

    ipcMainHandle("plugin-host:reload", async () => {
      await getPluginHost().reload();
    });

    ipcMainHandle("workspace-plugins:list", async () => {
      return await getWorkspacePluginManager().list();
    });

    ipcMainHandle("workspace-plugins:open", async (_event: IpcMainInvokeEvent, input: unknown) => {
      if (!input || typeof input !== "object" || typeof (input as { pluginId?: unknown }).pluginId !== "string" || typeof (input as { sessionId?: unknown }).sessionId !== "string") {
        throw new Error("Workspace plugin open request requires pluginId and sessionId.");
      }
      const pluginId = (input as { pluginId: string }).pluginId.trim();
      if (!(await getPluginEnablementStore().isEnabled(pluginId))) {
        throw new Error(`Plugin ${pluginId} is disabled.`);
      }
      return await getWorkspacePluginManager().open({
        pluginId,
        sessionId: (input as { sessionId: string }).sessionId.trim(),
      });
    });

    ipcMainHandle("workspace-plugins:close", async (_event: IpcMainInvokeEvent, input: unknown) => {
      if (!input || typeof input !== "object" || typeof (input as { pluginId?: unknown }).pluginId !== "string" || typeof (input as { sessionId?: unknown }).sessionId !== "string") {
        throw new Error("Workspace plugin close request requires pluginId and sessionId.");
      }
      await getWorkspacePluginManager().close({
        pluginId: (input as { pluginId: string }).pluginId.trim(),
        sessionId: (input as { sessionId: string }).sessionId.trim(),
      });
    });

    // Feedback: capture screenshot of the main window
    ipcMainHandle("feedback:capture-screenshot", async () => {
        if (!mainWindow || mainWindow.isDestroyed()) return null;
        try {
            const image = await mainWindow.webContents.capturePage();
            const base64 = image.toJPEG(80).toString("base64");
            return `data:image/jpeg;base64,${base64}`;
        } catch (error) {
            console.error("[feedback] Failed to capture screenshot:", error);
            return null;
        }
    });

    // Feedback: submit GitHub issue, or open a prefilled draft when no token is available.
    ipcMainHandle("feedback:submit-issue", async (_: IpcMainInvokeEvent, payload: FeedbackSubmitPayload) => {
        const runtimeEnv = getGlobalRuntimeEnvConfig();
        const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || runtimeEnv.GITHUB_TOKEN || runtimeEnv.GH_TOKEN;
        return await submitFeedbackIssue(payload, {
            token,
            fetchFn: fetch,
            openExternal: async (url) => {
                await shell.openExternal(url);
            },
        });
    });
})
