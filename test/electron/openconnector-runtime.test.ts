import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { OpenConnectorRuntimeManager } from "../../src/electron/libs/openconnector/openconnector-runtime.js";

const encryption = {
  decryptString: (encrypted: Buffer) => encrypted.toString("utf8"),
  encryptString: (plainText: string) => Buffer.from(plainText, "utf8"),
  isEncryptionAvailable: () => true,
};

async function withRuntime(
  run: (manager: OpenConnectorRuntimeManager) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "tech-cc-hub-openconnector-"));
  try {
    await run(new OpenConnectorRuntimeManager({ dir, encryption }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("OpenConnector runtime stores configuration locally and keeps the token encrypted", async () => {
  await withRuntime(async (manager) => {
    const summary = await manager.save({
      baseUrl: "http://127.0.0.1:3100",
      runtimeToken: "local-token",
    });

    assert.deepEqual(summary, {
      baseUrl: "http://127.0.0.1:3100",
      consoleUrl: "http://127.0.0.1:3100",
      tokenConfigured: true,
    });
    assert.deepEqual(await manager.getRuntime(), {
      ...summary,
      runtimeToken: "local-token",
    });

    await manager.clearToken();
    assert.deepEqual(await manager.getRuntime(), {
      ...summary,
      tokenConfigured: false,
    });
  });
});

test("OpenConnector runtime recognizes a local compatible health response", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tech-cc-hub-openconnector-health-"));
  try {
    const localFetch: typeof fetch = async (input) => {
      assert.equal(String(input), "http://127.0.0.1:3100/v1/health");
      return new Response(JSON.stringify({ data: { ok: true, runtime: "oomol-connect" } }), { status: 200 });
    };
    const manager = new OpenConnectorRuntimeManager({ dir, encryption, fetch: localFetch });
    assert.deepEqual(await manager.test({ baseUrl: "http://127.0.0.1:3100" }), { kind: "online" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("OpenConnector runtime returns Wanta-compatible connected-platform summaries", async () => {
  const dir = await mkdtemp(join(tmpdir(), "tech-cc-hub-openconnector-apps-"));
  try {
    const localFetch: typeof fetch = async (input) => {
      assert.equal(String(input), "http://127.0.0.1:3100/v1/apps");
      return new Response(JSON.stringify({
        success: true,
        data: [{
          service: "github",
          alias: "work",
          authType: "oauth2",
          displayName: "GitHub",
          isDefault: true,
          status: "active",
          accountLabel: "octo@example.com",
        }],
      }), { status: 200 });
    };
    const manager = new OpenConnectorRuntimeManager({ dir, encryption, fetch: localFetch });
    await manager.save({ baseUrl: "http://127.0.0.1:3100" });
    assert.deepEqual(await manager.listApps(), [{
      service: "github",
      connectionName: "work",
      authType: "oauth2",
      displayName: "GitHub",
      isDefault: true,
      status: "active",
      accountLabel: "octo@example.com",
    }]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
