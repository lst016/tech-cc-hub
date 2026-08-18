import type {
  BrowserWorkbenchBounds,
  BrowserWorkbenchManager,
  BrowserWorkbenchNetworkLogInput,
  BrowserWorkbenchRecordedAction,
  BrowserWorkbenchState,
} from "../browser-manager.js";

export type BrowserWorkbenchIpcDependencies = {
  openBrowserWorkbench: (url: string, sessionId?: string) => BrowserWorkbenchState;
  closeBrowserWorkbench: (sessionId?: string) => BrowserWorkbenchState;
  hideAllBrowserWorkbenches: () => BrowserWorkbenchState[];
  getBrowserWorkbench: (sessionId?: string) => BrowserWorkbenchManager | null;
  getInspectableBrowserWorkbench?: (sessionId?: string) => BrowserWorkbenchManager | null;
  setActiveDemoBounds?: (bounds: BrowserWorkbenchBounds) => void;
};

export function registerBrowserWorkbenchIpcHandlers(
  ipcMainHandle: typeof import("../util.js").ipcMainHandle,
  dependencies: BrowserWorkbenchIpcDependencies,
): void {
  const {
    openBrowserWorkbench,
    closeBrowserWorkbench,
    getBrowserWorkbench,
    getInspectableBrowserWorkbench,
    hideAllBrowserWorkbenches,
    setActiveDemoBounds,
  } = dependencies;
  const getInspectableWorkbench = (sessionId?: string): BrowserWorkbenchManager | null => (
    getInspectableBrowserWorkbench?.(sessionId) ?? getBrowserWorkbench(sessionId)
  );

  ipcMainHandle("browser-open", (_event, url: string, sessionId?: string) => openBrowserWorkbench(url, sessionId));
  ipcMainHandle("browser-set-bounds", (_event, bounds: BrowserWorkbenchBounds, sessionId?: string) => {
    // When Backend Demo owns this browser session, it already has the native
    // view that needs resizing. Updating the dormant regular workbench first
    // would attach a second WebContentsView, only for the demo to reclaim it.
    const state = getInspectableWorkbench(sessionId)!.setBounds(bounds);
    setActiveDemoBounds?.(bounds);
    return state;
  });
  ipcMainHandle("browser-close", (_event, sessionId?: string) => closeBrowserWorkbench(sessionId));
  ipcMainHandle("browser-hide-all", () => hideAllBrowserWorkbenches());
  // Backend Demo may own the visible BrowserView for this session.  Browser
  // controls must follow that owner; otherwise a reload wakes the dormant
  // regular workbench and leaves the visible demo surface blank.
  ipcMainHandle("browser-reload", (_event, sessionId?: string) => getInspectableWorkbench(sessionId)!.reload());
  ipcMainHandle("browser-back", (_event, sessionId?: string) => getInspectableWorkbench(sessionId)!.goBack());
  ipcMainHandle("browser-forward", (_event, sessionId?: string) => getInspectableWorkbench(sessionId)!.goForward());
  ipcMainHandle("browser-state", (_event, sessionId?: string) => getInspectableWorkbench(sessionId)!.getState());
  ipcMainHandle("browser-console-logs", (_event, limit?: number, sessionId?: string) => getInspectableWorkbench(sessionId)!.getConsoleLogs(limit));
  ipcMainHandle("browser-fetch-logs", (_event, input?: BrowserWorkbenchNetworkLogInput, sessionId?: string) => getInspectableWorkbench(sessionId)!.getNetworkLogs(input));
  ipcMainHandle("browser-capture-visible", async (_event, sessionId?: string) => await getInspectableWorkbench(sessionId)!.captureVisible());
  ipcMainHandle("browser-inspect-at-point", async (_event, point: { x: number; y: number }, sessionId?: string) => await getInspectableWorkbench(sessionId)!.inspectAtPoint(point));
  ipcMainHandle("browser-click-at-point", (_event, point: { x: number; y: number; dblClick?: boolean }, sessionId?: string) => getInspectableWorkbench(sessionId)!.clickAt(point));
  ipcMainHandle("browser-clear-annotations", async (_event, sessionId?: string) => await getInspectableWorkbench(sessionId)!.clearAnnotations());
  ipcMainHandle("browser-remove-annotation", async (_event, annotationId: string, sessionId?: string) => await getInspectableWorkbench(sessionId)!.removeAnnotation(annotationId));
  ipcMainHandle("browser-annotation-mode", async (_event, enabled: boolean, sessionId?: string) => await getInspectableWorkbench(sessionId)!.setAnnotationMode(enabled));
  ipcMainHandle("browser-open-devtools", (_event, sessionId?: string) => getInspectableWorkbench(sessionId)?.openDevTools() ?? { opened: false });
  ipcMainHandle("browser-close-devtools", (_event, sessionId?: string) => getInspectableWorkbench(sessionId)?.closeDevTools() ?? { opened: false });
  ipcMainHandle("browser-is-devtools-open", (_event, sessionId?: string) => getInspectableWorkbench(sessionId)?.isDevToolsOpened() ?? false);
  ipcMainHandle("browser-recording-start", async (_event, sessionId?: string) => await getBrowserWorkbench(sessionId)!.startRecording());
  ipcMainHandle("browser-recording-stop", async (_event, sessionId?: string) => await getBrowserWorkbench(sessionId)!.stopRecording());
  ipcMainHandle("browser-recording-state", (_event, sessionId?: string) => getBrowserWorkbench(sessionId)!.getRecordingState());
  ipcMainHandle("browser-recording-assertion-mode", async (_event, enabled: boolean, sessionId?: string) => await getBrowserWorkbench(sessionId)!.setRecordingAssertionMode(enabled));
  ipcMainHandle("browser-recording-run", async (_event, sessionId?: string) => await getBrowserWorkbench(sessionId)!.runRecording());
  ipcMainHandle("browser-recording-run-cancel", (_event, sessionId?: string) => getBrowserWorkbench(sessionId)!.cancelRecordingRun());
  ipcMainHandle("browser-recording-open-run-output", async (_event, sessionId?: string) => await getBrowserWorkbench(sessionId)!.openRecordingRunOutput());
  ipcMainHandle("browser-recording-open-trace-viewer", async (_event, sessionId?: string) => await getBrowserWorkbench(sessionId)!.openRecordingTraceViewer());
  ipcMainHandle("browser-recording-history", (_event, sessionId?: string, limit?: number) => getBrowserWorkbench(sessionId)!.listRecordingHistory(limit));
  ipcMainHandle("browser-recording-load-history", (_event, rootPath: string, sessionId?: string) => getBrowserWorkbench(sessionId)!.loadRecordingHistory(rootPath));
  ipcMainHandle("browser-recording-update-artifact", (_event, artifactPath: string, content: string, sessionId?: string) => getBrowserWorkbench(sessionId)!.updateRecordingArtifact({ artifactPath, content }));
  ipcMainHandle("browser-recording-locator-pick-start", async (_event, actionId: string, sessionId?: string) => await getBrowserWorkbench(sessionId)!.startRecordingLocatorPick(actionId));
  ipcMainHandle("browser-recording-locator-pick-cancel", async (_event, sessionId?: string) => await getBrowserWorkbench(sessionId)!.cancelRecordingLocatorPick());
  ipcMainHandle("browser-recording-add-assertion", async (_event, input: { kind: BrowserWorkbenchRecordedAction["kind"]; value?: string; key?: string; selector?: string }, sessionId?: string) => await getBrowserWorkbench(sessionId)!.addRecordingAssertion(input));
  ipcMainHandle("browser-recording-repair-locator", async (_event, actionId: string, selector: string, sessionId?: string) => await getBrowserWorkbench(sessionId)!.repairRecordingLocator({ actionId, selector }));
}
