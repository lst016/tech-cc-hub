import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import {
  app,
  BrowserWindow,
  ipcMain,
  session as electronSession,
  WebContentsView,
} from "electron";

import {
  BackendDemoSurfaceHost,
  registerBackendDemoBridgeIpc,
} from "../../dist-electron/electron/libs/backend-demo/backend-demo-surface.js";
import { BackendDemoQueryClient } from "../../dist-electron/electron/libs/backend-demo/backend-demo-query-client.js";
import { WooAuthManager } from "../../dist-electron/electron/libs/woo/woo-auth-manager.js";

const TARGET_SESSION_ID = process.env.BACKEND_DEMO_SMOKE_SESSION_ID?.trim()
  || "e9bf8df4-bd00-41af-bdbc-8ba0d24e9352";
const statePath = process.env.BACKEND_DEMO_SMOKE_STATE?.trim()
  || join(
    process.env.APPDATA || "",
    "tech-cc-hub-dev-backend-config",
    "user-data",
    "backend-demo.json",
  );
const screenshotPath = process.env.BACKEND_DEMO_SMOKE_SCREENSHOT?.trim()
  || join(process.cwd(), ".tmp", "backend-demo-live-smoke.png");
const tracePath = join(process.cwd(), ".tmp", "backend-demo-live-smoke.trace.log");
const trace = (message) => appendFileSync(tracePath, `${new Date().toISOString()} ${message}\n`);
const useRealQuery = process.env.BACKEND_DEMO_SMOKE_REAL_QUERY === "1";

app.setName("tech-cc-hub");
app.setPath(
  "userData",
  useRealQuery ? dirname(statePath) : mkdtempSync(join(tmpdir(), "techcc-backend-demo-smoke-")),
);
app.disableHardwareAcceleration();
writeFileSync(tracePath, "");
writeFileSync(screenshotPath, "");
trace("module loaded");

function loadContracts() {
  const state = JSON.parse(readFileSync(statePath, "utf8"));
  const manifest = state.manifests.find(
    (entry) => entry.manifest?.backendProjectId === "ligu-manage",
  )?.manifest;
  const pageSpec = state.drafts.find(
    (entry) => entry.sessionId === TARGET_SESSION_ID,
  )?.pageSpec;
  if (!manifest || !pageSpec) {
    throw new Error("The target session manifest or PageSpec is unavailable.");
  }
  return { manifest, pageSpec };
}

function createQueryResult(pageSpec, request) {
  const columns = request.query.select.map((selection) => {
    const source = pageSpec.dataset.sources.find((candidate) => candidate.id === selection.sourceId);
    const field = source?.fields.find((candidate) => candidate.key === selection.fieldKey);
    return {
      sourceId: selection.sourceId,
      fieldKey: selection.fieldKey,
      alias: selection.alias || `${selection.sourceId}__${selection.fieldKey}`,
      dataType: field?.dataType || "string",
    };
  });
  const row = Object.fromEntries(columns.map((column, index) => [
    column.alias,
    index === 0 ? 1 : `smoke-${index}`,
  ]));
  return {
    queryId: request.query.id,
    queryRevision: `${pageSpec.id}:${pageSpec.revision}:${request.query.id}`,
    columns,
    rows: [row],
    page: request.page,
    pageSize: request.pageSize,
    totalCount: 1,
    hasMore: false,
    truncated: false,
  };
}

async function run() {
  trace("run started");
  const { manifest, pageSpec } = loadContracts();
  let queryClient = null;
  if (useRealQuery) {
    const wooAuth = new WooAuthManager(dirname(statePath));
    const restored = await wooAuth.restore();
    if (restored.status !== "authenticated") {
      throw new Error(restored.error || `Woo login is unavailable for the real-query smoke (${restored.status}).`);
    }
    queryClient = new BackendDemoQueryClient({
      wooAuth,
      fetcher: electronSession.fromPartition("persist:tech-cc-backend-demo-smoke"),
    });
  }
  const runtimeEvents = [];
  let attached = false;
  let activeView = null;
  const shell = new BrowserWindow({
    show: false,
    width: 1280,
    height: 820,
    webPreferences: { backgroundThrottling: false },
  });
  const host = new BackendDemoSurfaceHost({
    preloadPath: join(process.cwd(), "dist-electron", "electron", "backend-demo-preload.cjs"),
    createView: (preferences) => {
      activeView = new WebContentsView({
        webPreferences: {
          ...preferences,
          backgroundThrottling: false,
          offscreen: true,
        },
      });
      return activeView;
    },
    attachView: (view) => {
      shell.contentView.addChildView(view);
      view.setBounds({ x: 0, y: 0, width: 1280, height: 820 });
      attached = true;
    },
    detachView: (view) => {
      shell.contentView.removeChildView(view);
      attached = false;
    },
    destroyView: (view) => view.webContents.close(),
    createBridgeSessionId: () => `smoke-${Date.now()}`,
    onRuntimeEvent: ({ event }) => runtimeEvents.push(event),
    queryPreview: useRealQuery
      ? async ({ manifest: runtimeManifest, request }) => queryClient.query({
        manifest: runtimeManifest,
        request,
      })
      : async ({ request }) => createQueryResult(pageSpec, request),
    createAuthentication: useRealQuery
      ? async ({ manifest: runtimeManifest, pageSpec: runtimePageSpec }) => (
        queryClient.createBrowserAuthentication({
          manifest: runtimeManifest,
          wooMetadataProjectId: runtimePageSpec.project.wooMetadataProjectId,
        })
      )
      : undefined,
    surfaceReadyTimeoutMs: 20_000,
  });
  const unregisterBridge = registerBackendDemoBridgeIpc(ipcMain, host);

  try {
    trace("opening surface");
    const result = await host.open({
      techCcSessionId: TARGET_SESSION_ID,
      manifest,
      pageSpec,
      bounds: { x: 0, y: 0, width: 1280, height: 820 },
    });
    trace("surface opened");
    if (!activeView || !attached) throw new Error("The rendered Demo view was not attached.");

    await activeView.webContents.executeJavaScript(`new Promise((resolve, reject) => {
      const deadline = Date.now() + 3000;
      const check = () => {
        const visibleMasks = [...document.querySelectorAll('.el-loading-mask')].filter((element) => {
          const style = getComputedStyle(element);
          return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity || 1) > 0;
        });
        if (visibleMasks.length === 0) return resolve(true);
        if (Date.now() >= deadline) return reject(new Error('Loading mask did not settle.'));
        setTimeout(check, 50);
      };
      check();
    })`);

    const dom = await activeView.webContents.executeJavaScript(`(() => ({
      title: document.querySelector('.techcc-page-tab')?.textContent?.trim() || '',
      adminShellCount: document.querySelectorAll('.techcc-admin-shell').length,
      error: document.querySelector('.techcc-preview-error-state')?.textContent?.trim() || '',
      componentCount: document.querySelectorAll('[data-techcc-component-id]').length,
      tableCount: document.querySelectorAll('.el-table').length,
      rowCount: document.querySelectorAll('.el-table__body-wrapper tbody tr').length,
      bodyText: document.body.innerText.slice(0, 1200),
    }))()`);
    const image = await activeView.webContents.capturePage();
    const imageBytes = image.toPNG();
    if (imageBytes.length === 0) throw new Error("Rendered Demo screenshot is empty.");
    writeFileSync(screenshotPath, imageBytes);
    trace("screenshot written");

    const eventTypes = runtimeEvents.map((event) => event.type);
    if (!eventTypes.includes("ready") || !eventTypes.includes("rendered")) {
      throw new Error(`Runtime lifecycle is incomplete: ${eventTypes.join(", ")}`);
    }
    if (dom.error || dom.adminShellCount !== 1 || dom.componentCount < 1 || dom.tableCount < 1 || (!useRealQuery && dom.rowCount < 1)) {
      throw new Error(`Rendered DOM failed validation: ${JSON.stringify(dom)}`);
    }
    process.stdout.write(`${JSON.stringify({
      ok: true,
      queryMode: useRealQuery ? "real" : "stub",
      result,
      eventTypes,
      attached,
      dom,
      screenshotPath,
    }, null, 2)}\n`);
  } finally {
    host.close();
    unregisterBridge();
    if (!shell.isDestroyed()) shell.destroy();
  }
}

const hardTimeout = setTimeout(() => {
  trace("hard timeout");
  app.exit(124);
}, 30_000);

app.whenReady().then(async () => {
  trace("app ready");
  try {
    await run();
    trace("smoke passed");
    clearTimeout(hardTimeout);
    app.exit(0);
  } catch (error) {
    trace(`smoke failed: ${error instanceof Error ? error.stack || error.message : String(error)}`);
    console.error(error);
    clearTimeout(hardTimeout);
    app.exit(1);
  }
});
