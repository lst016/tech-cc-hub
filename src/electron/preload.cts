import electron from "electron";

electron.contextBridge.exposeInMainWorld("electron", {
    platform: process.platform,
    subscribeStatistics: (callback) =>
        ipcOn("statistics", stats => {
            callback(stats);
        }),
    getStaticData: () => ipcInvoke("getStaticData"),
    
    // Claude Agent IPC APIs
    sendClientEvent: (event: any) => {
        electron.ipcRenderer.send("client-event", event);
    },
    onServerEvent: (callback: (event: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, payload: string) => {
            try {
                const event = JSON.parse(payload);
                callback(event);
            } catch (error) {
                console.error("Failed to parse server event:", error);
            }
        };
        electron.ipcRenderer.on("server-event", cb);
        return () => electron.ipcRenderer.off("server-event", cb);
    },
    generateSessionTitle: (userInput: string | null, options?: { model?: string }) => 
        ipcInvoke("generate-session-title", userInput, options),
    getRecentCwds: (limit?: number) => 
        ipcInvoke("get-recent-cwds", limit),
    getSystemWorkspace: () =>
        ipcInvoke("get-system-workspace"),
    selectDirectory: () => 
        ipcInvoke("select-directory"),
    getApiConfig: () =>
        ipcInvoke("get-api-config"),
    getOpenConnectorSummary: () =>
        ipcInvoke("openconnector:get-summary"),
    getOpenConnectorStatus: () =>
        ipcInvoke("openconnector:get-status"),
    getLoginBridgeStatus: () =>
        ipcInvoke("login-bridge:status"),
    getLoginBridgeDomain: (domain: string) =>
        ipcInvoke("login-bridge:get-domain", domain),
    authorizeLoginBridgeDomain: (domain: string) =>
        ipcInvoke("login-bridge:authorize", domain),
    pullLoginBridgeDomain: (domain: string) =>
        ipcInvoke("login-bridge:pull", domain),
    registerLoginBridgeHost: () =>
        ipcInvoke("login-bridge:register-host"),
    listOpenConnectorApps: () =>
        ipcInvoke("openconnector:list-apps"),
    saveOpenConnector: (input: { baseUrl: string; consoleUrl?: string; runtimeToken?: string }) =>
        ipcInvoke("openconnector:save", input),
    testOpenConnector: (input: { baseUrl: string; runtimeToken?: string }) =>
        ipcInvoke("openconnector:test", input),
    clearOpenConnectorToken: () =>
        ipcInvoke("openconnector:clear-token"),
    removeOpenConnector: () =>
        ipcInvoke("openconnector:remove"),
    saveApiConfig: (config: any) =>
        ipcInvoke("save-api-config", config),
    fetchApiModels: (payload: any) =>
        ipcInvoke("fetch-api-models", payload),
    testApiConfig: (payload: any) =>
        ipcInvoke("test-api-config", payload),
    startCodexOAuthRuntime: (payload: any) =>
        ipcInvoke("codex-oauth-runtime-start", payload),
    cancelCodexOAuthRuntime: (attemptId: string) =>
        ipcInvoke("codex-oauth-runtime-cancel", { attemptId }),
    onCodexOAuthRuntimeEvent: (callback: (event: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, payload: string) => {
            try {
                callback(JSON.parse(payload));
            } catch (error) {
                console.error("Failed to parse Codex OAuth runtime event:", error);
            }
        };
        electron.ipcRenderer.on("codex-oauth-runtime-event", cb);
        return () => electron.ipcRenderer.off("codex-oauth-runtime-event", cb);
    },
    onWantaCloudAuthStateChanged: (callback: () => void) => {
        const cb = () => callback();
        electron.ipcRenderer.on("wanta-cloud:auth-state-changed", cb);
        return () => electron.ipcRenderer.off("wanta-cloud:auth-state-changed", cb);
    },
    onWantaCloudConnectorOAuthComplete: (callback: (payload: { service: string; status: "success" }) => void) => {
        const cb = (_: Electron.IpcRendererEvent, payload: { service: string; status: "success" }) => callback(payload);
        electron.ipcRenderer.on("wanta-cloud:connector-oauth-complete", cb);
        return () => electron.ipcRenderer.off("wanta-cloud:connector-oauth-complete", cb);
    },
    getAppUpdateStatus: () =>
        ipcInvoke("app-update-get-status"),
    checkForAppUpdates: () =>
        ipcInvoke("app-update-check"),
    downloadAppUpdate: () =>
        ipcInvoke("app-update-download"),
    installAppUpdate: () =>
        ipcInvoke("app-update-install"),
    onAppUpdateStatus: (callback: (status: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, payload: string) => {
            try {
                callback(JSON.parse(payload));
            } catch (error) {
                console.error("Failed to parse app update status:", error);
            }
        };
        electron.ipcRenderer.on("app-update-status", cb);
        return () => electron.ipcRenderer.off("app-update-status", cb);
    },
    getGlobalConfig: () =>
        ipcInvoke("get-global-config"),
    saveGlobalConfig: (config: any) =>
        ipcInvoke("save-global-config", config),
    getAgentRuleDocuments: () =>
        ipcInvoke("get-agent-rule-documents"),
    saveUserAgentRuleDocument: (markdown: string) =>
        ipcInvoke("save-user-agent-rule-document", markdown),
    invoke: (channel: string, ...args: any[]) =>
        electron.ipcRenderer.invoke(channel, ...args),
    checkApiConfig: () =>
        ipcInvoke("check-api-config"),
    debugSaveTraceSnapshot: (snapshot: any) =>
        ipcInvoke("debug-save-trace-snapshot", snapshot),
    preprocessImageAttachments: (payload: any) =>
        ipcInvoke("preprocess-image-attachments", payload),
    getGitSnapshot: (payload: any) =>
        ipcInvoke("git:snapshot", payload),
    getGitDiff: (payload: any) =>
        ipcInvoke("git:diff", payload),
    getGitCommitDetail: (payload: any) =>
        ipcInvoke("git:commitDetail", payload),
    gitStageFiles: (payload: any) =>
        ipcInvoke("git:stage", payload),
    gitUnstageFiles: (payload: any) =>
        ipcInvoke("git:unstage", payload),
    gitCommit: (payload: any) =>
        ipcInvoke("git:commit", payload),
    generateGitCommitMessageFast: (payload: any) =>
        ipcInvoke("git:generateCommitMessageFast", payload),
    generateGitCommitMessage: (payload: any) =>
        ipcInvoke("git:generateCommitMessage", payload),
    gitPull: (payload: any) =>
        ipcInvoke("git:pull", payload),
    gitPush: (payload: any) =>
        ipcInvoke("git:push", payload),
    gitCreateBranch: (payload: any) =>
        ipcInvoke("git:createBranch", payload),
    gitCheckoutBranch: (payload: any) =>
        ipcInvoke("git:checkoutBranch", payload),
    gitStashSave: (payload: any) =>
        ipcInvoke("git:stashSave", payload),
    gitStashApply: (payload: any) =>
        ipcInvoke("git:stashApply", payload),
    gitStashDrop: (payload: any) =>
        ipcInvoke("git:stashDrop", payload),
    readPreviewFile: (payload: any) =>
        electron.ipcRenderer.invoke("preview-read-file", payload),
    listPreviewDirectory: (payload: any) =>
        electron.ipcRenderer.invoke("preview-list-directory", payload),
    listPreviewFiles: (payload: any) =>
        electron.ipcRenderer.invoke("preview-list-files", payload),
    searchLarkContacts: (query: string) =>
        electron.ipcRenderer.invoke("lark:search-contacts", query),
    searchLarkShareChats: (query: string) =>
        electron.ipcRenderer.invoke("lark:search-share-chats", query),
    searchLarkShareRecipients: (query: string) =>
        electron.ipcRenderer.invoke("lark:search-share-recipients", query),
    sendLarkShareMessage: (input: { recipient: { kind: "user" | "chat"; id: string; name: string; detail?: string }; text: string }) =>
        electron.ipcRenderer.invoke("lark:send-shared-message", input),
    getPreviewImageBase64: (payload: any) =>
        electron.ipcRenderer.invoke("preview-get-image-base64", payload),
    getPreviewFileMetadata: (payload: any) =>
        electron.ipcRenderer.invoke("preview-get-file-metadata", payload),
    writePreviewFile: (payload: any) =>
        electron.ipcRenderer.invoke("preview-write-file", payload),
    removePreviewEntry: (payload: any) =>
        electron.ipcRenderer.invoke("preview-remove-entry", payload),
    renamePreviewEntry: (payload: any) =>
        electron.ipcRenderer.invoke("preview-rename-entry", payload),
    openPreviewFile: (payload: any) =>
        electron.ipcRenderer.invoke("preview-open-file", payload),
    showPreviewItemInFolder: (payload: any) =>
        electron.ipcRenderer.invoke("preview-show-item-in-folder", payload),
    openPreviewDirectoryDialog: (payload: any) =>
        electron.ipcRenderer.invoke("preview-open-dialog", payload),
    pluginPlatform: {
        list: () => ipcInvoke("plugin-platform:list"),
    },
    workspacePlugins: {
        list: () => ipcInvoke("workspace-plugins:list"),
        open: (input: { pluginId: string; sessionId: string }) => ipcInvoke("workspace-plugins:open", input),
        close: (input: { pluginId: string; sessionId: string }) => ipcInvoke("workspace-plugins:close", input),
    },
    openBrowserWorkbench: (url: string, sessionId?: string) =>
        ipcInvoke("browser-open", url, sessionId),
    closeBrowserWorkbench: (sessionId?: string) =>
        ipcInvoke("browser-close", sessionId),
    setBrowserWorkbenchBounds: (bounds: any, sessionId?: string) =>
        ipcInvoke("browser-set-bounds", bounds, sessionId),
    hideAllBrowserWorkbenches: () =>
        ipcInvoke("browser-hide-all"),
    reloadBrowserWorkbench: (sessionId?: string) =>
        ipcInvoke("browser-reload", sessionId),
    goBackBrowserWorkbench: (sessionId?: string) =>
        ipcInvoke("browser-back", sessionId),
    goForwardBrowserWorkbench: (sessionId?: string) =>
        ipcInvoke("browser-forward", sessionId),
    getBrowserWorkbenchState: (sessionId?: string) =>
        ipcInvoke("browser-state", sessionId),
    getBrowserWorkbenchConsoleLogs: (limit?: number, sessionId?: string) =>
        ipcInvoke("browser-console-logs", limit, sessionId),
    getBrowserWorkbenchFetchLogs: (input?: any, sessionId?: string) =>
        ipcInvoke("browser-fetch-logs", input, sessionId),
    captureBrowserWorkbenchVisible: (sessionId?: string) =>
        ipcInvoke("browser-capture-visible", sessionId),
    inspectBrowserWorkbenchAtPoint: (point: any, sessionId?: string) =>
        ipcInvoke("browser-inspect-at-point", point, sessionId),
    clickBrowserWorkbenchAtPoint: (point: { x: number; y: number; dblClick?: boolean }, sessionId?: string) =>
        ipcInvoke("browser-click-at-point", point, sessionId),
    clearBrowserWorkbenchAnnotations: (sessionId?: string) =>
        ipcInvoke("browser-clear-annotations", sessionId),
    removeBrowserWorkbenchAnnotation: (annotationId: string, sessionId?: string) =>
        ipcInvoke("browser-remove-annotation", annotationId, sessionId),
    setBrowserWorkbenchAnnotationMode: (enabled: boolean, sessionId?: string) =>
        ipcInvoke("browser-annotation-mode", enabled, sessionId),
    openBrowserWorkbenchDevTools: (sessionId?: string) =>
        ipcInvoke("browser-open-devtools", sessionId),
    closeBrowserWorkbenchDevTools: (sessionId?: string) =>
        ipcInvoke("browser-close-devtools", sessionId),
    isBrowserWorkbenchDevToolsOpen: (sessionId?: string) =>
        ipcInvoke("browser-is-devtools-open", sessionId),
    startBrowserWorkbenchRecording: (sessionId?: string) =>
        ipcInvoke("browser-recording-start", sessionId),
    stopBrowserWorkbenchRecording: (sessionId?: string) =>
        ipcInvoke("browser-recording-stop", sessionId),
    getBrowserWorkbenchRecordingState: (sessionId?: string) =>
        ipcInvoke("browser-recording-state", sessionId),
    setBrowserWorkbenchRecordingAssertionMode: (enabled: boolean, sessionId?: string) =>
        ipcInvoke("browser-recording-assertion-mode", enabled, sessionId),
    runBrowserWorkbenchRecording: (sessionId?: string) =>
        ipcInvoke("browser-recording-run", sessionId),
    cancelBrowserWorkbenchRecordingRun: (sessionId?: string) =>
        ipcInvoke("browser-recording-run-cancel", sessionId),
    openBrowserWorkbenchRecordingRunOutput: (sessionId?: string) =>
        ipcInvoke("browser-recording-open-run-output", sessionId),
    openBrowserWorkbenchRecordingTraceViewer: (sessionId?: string) =>
        ipcInvoke("browser-recording-open-trace-viewer", sessionId),
    listBrowserWorkbenchRecordings: (sessionId?: string, limit?: number) =>
        ipcInvoke("browser-recording-history", sessionId, limit),
    loadBrowserWorkbenchRecording: (rootPath: string, sessionId?: string) =>
        ipcInvoke("browser-recording-load-history", rootPath, sessionId),
    updateBrowserWorkbenchRecordingArtifact: (artifactPath: string, content: string, sessionId?: string) =>
        ipcInvoke("browser-recording-update-artifact", artifactPath, content, sessionId),
    startBrowserWorkbenchRecordingLocatorPick: (actionId: string, sessionId?: string) =>
        ipcInvoke("browser-recording-locator-pick-start", actionId, sessionId),
    cancelBrowserWorkbenchRecordingLocatorPick: (sessionId?: string) =>
        ipcInvoke("browser-recording-locator-pick-cancel", sessionId),
    addBrowserWorkbenchRecordingAssertion: (input: { kind: string; value?: string; key?: string; selector?: string }, sessionId?: string) =>
        ipcInvoke("browser-recording-add-assertion", input, sessionId),
    repairBrowserWorkbenchRecordingLocator: (actionId: string, selector: string, sessionId?: string) =>
        ipcInvoke("browser-recording-repair-locator", actionId, selector, sessionId),
    onBrowserWorkbenchEvent: (callback: (event: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, payload: string) => {
            try {
                callback(JSON.parse(payload));
            } catch (error) {
                console.error("Failed to parse browser event:", error);
            }
        };
        electron.ipcRenderer.on("browser-event", cb);
        return () => electron.ipcRenderer.off("browser-event", cb);
    },
    onCronJobCreated: (callback: (job: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, job: any) => callback(job);
        electron.ipcRenderer.on("cron:job-created", cb);
        return () => electron.ipcRenderer.off("cron:job-created", cb);
    },
    onCronJobUpdated: (callback: (job: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, job: any) => callback(job);
        electron.ipcRenderer.on("cron:job-updated", cb);
        return () => electron.ipcRenderer.off("cron:job-updated", cb);
    },
    onCronJobRemoved: (callback: (data: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, data: any) => callback(data);
        electron.ipcRenderer.on("cron:job-removed", cb);
        return () => electron.ipcRenderer.off("cron:job-removed", cb);
    },
    onCronJobExecuted: (callback: (data: any) => void) => {
        const cb = (_: Electron.IpcRendererEvent, data: any) => callback(data);
        electron.ipcRenderer.on("cron:job-executed", cb);
        return () => electron.ipcRenderer.off("cron:job-executed", cb);
    },
    captureScreenshot: () =>
        ipcInvoke("feedback:capture-screenshot"),
    submitFeedback: (payload: any) =>
        ipcInvoke("feedback:submit-issue", payload),
    // 聊天消息评论/标注
    annotationsListByMessage: (sessionId: string, messageId: string) =>
        ipcInvoke("annotations:list-by-message", sessionId, messageId),
    annotationsListBySession: (sessionId: string) =>
        ipcInvoke("annotations:list-by-session", sessionId),
    annotationsCreate: (input: any) =>
        ipcInvoke("annotations:create", input),
    annotationsUpdate: (id: string, body: string) =>
        ipcInvoke("annotations:update", id, body),
    annotationsRemove: (id: string) =>
        ipcInvoke("annotations:remove", id),
    // 任务面板：Teambition / 飞书项目双数据源
    getTeambtionTaskSummary: () =>
        ipcInvoke("teambtion-task:summary"),
    getTaskBoardSummary: (input) =>
        ipcInvoke("task-board:summary", input),
    getTaskBoardTaskDetail: (input) =>
        ipcInvoke("task-board:task-detail", input),
    listTeambtionProjectMaps: (input) =>
        ipcInvoke("teambtion-task:project-map:list", input),
    listTaskBoardProjectBindings: () =>
        ipcInvoke("task-board:project-bindings:list"),
    upsertTeambtionProjectMap: (input: any) =>
        ipcInvoke("teambtion-task:project-map:upsert", input),
    removeTeambtionProjectMap: (mapId: string) =>
        ipcInvoke("teambtion-task:project-map:remove", mapId),
    setDefaultTeambtionProjectMap: (mapId: string) =>
        ipcInvoke("teambtion-task:project-map:set-default", mapId),
    resolveTeambtionProjectWorkspace: (input: any) =>
        ipcInvoke("teambtion-task:project-map:resolve", input),
    linkTaskBoardProjectRef: (input: any) =>
        ipcInvoke("task-board:project-ref:link", input),
    unlinkTaskBoardProjectRef: (input: any) =>
        ipcInvoke("task-board:project-ref:unlink", input),
} satisfies Window['electron'])

function ipcInvoke<Key extends keyof EventPayloadMapping>(key: Key, ...args: any[]): Promise<EventPayloadMapping[Key]> {
    return electron.ipcRenderer.invoke(key, ...args);
}

function ipcOn<Key extends keyof EventPayloadMapping>(key: Key, callback: (payload: EventPayloadMapping[Key]) => void) {
    const cb = (_: Electron.IpcRendererEvent, payload: any) => callback(payload)
    electron.ipcRenderer.on(key, cb);
    return () => electron.ipcRenderer.off(key, cb)
}
