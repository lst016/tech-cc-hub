import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import {
  buildDatasetDiscoveryUrl,
  fetchBackendDatasetDiscovery,
  normalizeTestBaseUrl,
} from "../../src/electron/libs/backend-dataset/backend-dataset-discovery.js";

test("test address normalization allows HTTPS plus local and private-network HTTP", () => {
  assert.equal(normalizeTestBaseUrl("https://test.example.com/admin"), "https://test.example.com/admin/");
  assert.equal(normalizeTestBaseUrl("http://localhost:5173"), "http://localhost:5173/");
  assert.equal(normalizeTestBaseUrl("http://10.0.0.2:8080"), "http://10.0.0.2:8080/");
  assert.equal(normalizeTestBaseUrl("http://192.168.1.20"), "http://192.168.1.20/");
  assert.throws(() => normalizeTestBaseUrl("http://public.example.com"), /HTTPS/);
  assert.throws(() => normalizeTestBaseUrl("https://user:pass@example.com"), /账号/);
  assert.throws(() => normalizeTestBaseUrl("https://example.com?token=secret"), /查询参数/);
});

test("connection can discover a real project endpoint over local HTTP", async () => {
  const server = createServer((request, response) => {
    assert.equal(request.url, "/admin/.well-known/techcc-dataset.json");
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ schemaVersion: 1, projectId: "project-local", projectName: "Local Woo" }));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const result = await fetchBackendDatasetDiscovery({
      projectId: "project-local",
      testBaseUrl: `http://127.0.0.1:${address.port}/admin`,
    });
    assert.equal(result.discovery.projectName, "Local Woo");
    assert.equal(result.testBaseUrl, `http://127.0.0.1:${address.port}/admin/`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});

test("discovery URL stays below a configured base path", () => {
  assert.equal(
    buildDatasetDiscoveryUrl("https://test.example.com/admin"),
    "https://test.example.com/admin/.well-known/techcc-dataset.json",
  );
});

test("connection verifies the project identity returned by the discovery endpoint", async () => {
  const fetchImpl: typeof fetch = async (url) => {
    assert.equal(String(url), "https://test.example.com/.well-known/techcc-dataset.json");
    return new Response(JSON.stringify({ schemaVersion: 1, projectId: "project-1", projectName: "Ligu" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const result = await fetchBackendDatasetDiscovery({
    projectId: "project-1",
    testBaseUrl: "https://test.example.com",
    fetchImpl,
  });
  assert.equal(result.discovery.projectName, "Ligu");
  assert.equal(result.testBaseUrl, "https://test.example.com/");

  await assert.rejects(() => fetchBackendDatasetDiscovery({
    projectId: "other-project",
    testBaseUrl: "https://test.example.com",
    fetchImpl,
  }), /不一致/);
});

test("discovery rejects redirects and oversized responses", async () => {
  await assert.rejects(() => fetchBackendDatasetDiscovery({
    projectId: "project-1",
    testBaseUrl: "https://test.example.com",
    fetchImpl: async () => new Response(null, { status: 302, headers: { location: "https://evil.example.com" } }),
  }), /不允许重定向/);

  await assert.rejects(() => fetchBackendDatasetDiscovery({
    projectId: "project-1",
    testBaseUrl: "https://test.example.com",
    fetchImpl: async () => new Response("{}", { status: 200, headers: { "content-length": "999999" } }),
  }), /响应过大/);
});
