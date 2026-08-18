import { readFileSync } from "node:fs";
import { join } from "node:path";

import { app, session as electronSession } from "electron";

import { WooAuthManager } from "../../dist-electron/electron/libs/woo/woo-auth-manager.js";

const TARGET_SESSION_ID = "e9bf8df4-bd00-41af-bdbc-8ba0d24e9352";
const userDataPath = process.env.TECH_CC_HUB_USER_DATA_DIR?.trim()
  || join(app.getPath("appData"), "tech-cc-hub-dev-backend-config", "user-data");

app.setName("tech-cc-hub");
app.setPath("userData", userDataPath);

function asciiJsonBody(value) {
  const json = JSON.stringify(value).replace(/[\u007f-\uffff]/g, (character) => (
    `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`
  ));
  return new Blob([json], { type: "application/json; charset=utf-8" });
}

function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key,
    /token|ticket|jwt|secret|password/i.test(key) ? "[REDACTED]" : redact(entry),
  ]));
}

async function run() {
  const state = JSON.parse(readFileSync(join(userDataPath, "backend-demo.json"), "utf8"));
  const manifest = state.manifests.find((entry) => entry.manifest?.backendProjectId === "ligu-manage")?.manifest;
  const pageSpec = state.drafts.find((entry) => entry.sessionId === TARGET_SESSION_ID)?.pageSpec;
  if (!manifest || !pageSpec) throw new Error("Target manifest or PageSpec is unavailable.");

  const auth = new WooAuthManager(userDataPath);
  const restored = await auth.restore();
  if (restored.status !== "authenticated") throw new Error(restored.error || "Woo login is unavailable.");
  const authorization = await auth.createProjectAuthorization(pageSpec.project.wooMetadataProjectId);
  const runtimeSession = electronSession.fromPartition("persist:tech-cc-browser-workbench");
  const exchangeUrl = new URL(manifest.authentication.exchangePath, manifest.demoUrl).toString();
  const exchangeResponse = await runtimeSession.fetch(exchangeUrl, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json; charset=utf-8" },
    body: asciiJsonBody({ ticket: authorization.ticket }),
    cache: "no-store",
    credentials: "omit",
  });
  const exchangeBody = await exchangeResponse.json();
  const loginPayload = exchangeBody?.data?.loginBO || exchangeBody?.data || exchangeBody;
  const token = loginPayload?.jwt;
  if (typeof token !== "string" || !token) {
    throw new Error(`Woo exchange failed: ${JSON.stringify(redact(exchangeBody))}`);
  }

  const query = pageSpec.queries[0];
  const inputs = Object.fromEntries((query.filters || []).map((filter) => [filter.inputKey, null]));
  const request = {
    protocolVersion: "techcc.backend-demo.v1",
    pageSpecId: pageSpec.id,
    revision: pageSpec.revision,
    wooMetadataProjectId: pageSpec.project.wooMetadataProjectId,
    dataset: pageSpec.dataset,
    query,
    inputs,
    page: 1,
    pageSize: query.pagination.defaultPageSize,
  };
  const queryUrl = new URL(manifest.queryPreviewPath, manifest.demoUrl).toString();
  const response = await runtimeSession.fetch(queryUrl, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json; charset=utf-8",
      token,
      gcuser: "0",
    },
    body: asciiJsonBody(request),
    cache: "no-store",
    credentials: "omit",
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { invalidJsonPreview: text.slice(0, 600) };
  }
  console.log(JSON.stringify({
    status: response.status,
    ok: response.ok,
    request: {
      pageSpecId: request.pageSpecId,
      queryId: request.query.id,
      source: request.dataset.sources[0]?.entityName,
      filterOperators: request.query.filters.map((filter) => filter.operator),
      inputs: request.inputs,
    },
    response: redact(body),
  }, null, 2));
  const businessSucceeded = body?.type === "success" || body?.code === 0;
  if (!response.ok || !businessSucceeded) process.exitCode = 1;
}

app.whenReady().then(async () => {
  try {
    await run();
    app.exit(process.exitCode || 0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    app.exit(1);
  }
});
