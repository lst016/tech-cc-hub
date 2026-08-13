import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import {
  chooseDirectory,
  executeTask,
  getTaskRequirementDetail,
  getBoardSummary,
  linkProjectRef,
  listBindings,
  removeWorkspaceMap,
  setDefaultWorkspaceMap,
  upsertWorkspaceMap,
} from "./board-service.mjs";
import { getTechCcHubSessionSnapshot } from "./hub-transport.mjs";
import { uiDir } from "./paths.mjs";

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function sendJson(response, status, body) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (!chunks.length) return null;
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function serveStatic(response, pathname) {
  const relative = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.join(uiDir, relative.replace(/^\/+/, ""));
  if (!filePath.startsWith(uiDir)) {
    response.writeHead(403).end("Forbidden");
    return;
  }
  try {
    const data = await fs.readFile(filePath);
    response.writeHead(200, {
      "content-type": contentTypes[path.extname(filePath)] || "application/octet-stream",
      "cache-control": "no-store",
    });
    response.end(data);
  } catch {
    response.writeHead(404).end("Not found");
  }
}

export async function createServer({ host = "127.0.0.1", port = 43227 } = {}) {
  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url || "/", "http://task-board.local");
      const pathname = decodeURIComponent(url.pathname);

      if (request.method === "GET" && pathname === "/api/health") {
        return sendJson(response, 200, { ok: true, plugin: "task-board" });
      }

      if (request.method === "GET" && pathname === "/api/session") {
        const session = await getTechCcHubSessionSnapshot();
        return sendJson(response, 200, { session });
      }

      if (request.method === "GET" && pathname === "/api/summary") {
        const provider = url.searchParams.get("provider") === "feishu-project" ? "feishu-project" : "tb";
        const summary = await getBoardSummary(provider);
        const bindings = await listBindings();
        return sendJson(response, 200, { summary, bindings });
      }

      if (request.method === "GET" && pathname === "/api/bindings") {
        return sendJson(response, 200, { bindings: await listBindings() });
      }

      if (request.method === "POST" && pathname === "/api/bindings") {
        const body = await readJson(request);
        const bindings = await upsertWorkspaceMap(body || {});
        return sendJson(response, 200, { bindings });
      }

      if (request.method === "DELETE" && pathname.startsWith("/api/bindings/")) {
        const mapId = decodeURIComponent(pathname.slice("/api/bindings/".length));
        const bindings = await removeWorkspaceMap(mapId);
        return sendJson(response, 200, { bindings });
      }

      if (request.method === "POST" && pathname === "/api/bindings/default") {
        const body = await readJson(request);
        const bindings = await setDefaultWorkspaceMap(body?.mapId);
        return sendJson(response, 200, { bindings });
      }

      if (request.method === "POST" && pathname === "/api/bindings/link") {
        const body = await readJson(request);
        const bindings = await linkProjectRef(body || {});
        return sendJson(response, 200, { bindings });
      }

      if (request.method === "POST" && pathname === "/api/select-directory") {
        const selected = await chooseDirectory();
        return sendJson(response, 200, { path: selected });
      }

      if (request.method === "POST" && pathname === "/api/execute") {
        const body = await readJson(request);
        try {
          const result = await executeTask(body || {});
          return sendJson(response, 200, result);
        } catch (error) {
          return sendJson(response, error.code === "WORKSPACE_REQUIRED" ? 409 : 400, {
            error: error instanceof Error ? error.message : String(error),
            code: error.code,
            candidates: error.candidates || [],
          });
        }
      }

      if (request.method === "POST" && pathname === "/api/task-detail") {
        const body = await readJson(request);
        return sendJson(response, 200, { detail: await getTaskRequirementDetail(body || {}) });
      }

      if (request.method === "GET") {
        return await serveStatic(response, pathname);
      }

      response.writeHead(404).end("Not found");
    } catch (error) {
      sendJson(response, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  return {
    server,
    url: `http://${host}:${address.port}/`,
  };
}
