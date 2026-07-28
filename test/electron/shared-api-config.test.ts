import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { app } from "electron";

import {
  getApiConfigDirectory,
  loadApiConfigSettings,
  saveApiConfigSettings,
  saveGlobalRuntimeConfig,
} from "../../src/electron/libs/config-store.js";

function config(profileId: string, name: string) {
  return {
    profiles: [{
      id: profileId,
      name,
      apiKey: `${profileId}-secret`,
      baseURL: "https://example.test/v1",
      model: "example-model",
      enabled: true,
      provider: "custom",
      apiType: "anthropic",
      models: [{ name: "example-model" }],
    }],
  };
}

test("isolated dev shares AI profiles while keeping runtime state in its own userData", () => {
  const previousUserData = app.getPath("userData");
  const previousSharedDirectory = process.env.TECH_CC_HUB_SHARED_API_CONFIG_DIR;
  const root = join(tmpdir(), `tech-cc-hub-shared-api-config-${process.pid}-${Date.now()}`);
  const isolatedUserData = join(root, "isolated");
  const sharedDirectory = join(root, "shared");
  mkdirSync(isolatedUserData, { recursive: true });
  mkdirSync(sharedDirectory, { recursive: true });
  writeFileSync(join(isolatedUserData, "api-config.json"), JSON.stringify(config("isolated", "Isolated")));
  writeFileSync(join(sharedDirectory, "api-config.json"), JSON.stringify(config("shared", "Shared")));

  try {
    app.setPath("userData", isolatedUserData);
    process.env.TECH_CC_HUB_SHARED_API_CONFIG_DIR = sharedDirectory;

    assert.equal(getApiConfigDirectory(), sharedDirectory);
    const loaded = loadApiConfigSettings();
    assert.deepEqual(loaded.profiles.map((profile) => profile.id), ["shared"]);

    loaded.profiles[0]!.name = "Shared updated";
    saveApiConfigSettings(loaded);
    const persistedShared = JSON.parse(readFileSync(join(sharedDirectory, "api-config.json"), "utf8")) as {
      profiles: Array<{ name: string }>;
    };
    const untouchedIsolated = JSON.parse(readFileSync(join(isolatedUserData, "api-config.json"), "utf8")) as {
      profiles: Array<{ name: string }>;
    };
    assert.equal(persistedShared.profiles[0]?.name, "Shared updated");
    assert.equal(untouchedIsolated.profiles[0]?.name, "Isolated");

    saveGlobalRuntimeConfig({ scope: "isolated" });
    assert.equal(existsSync(join(isolatedUserData, "agent-runtime.json")), true);
    assert.equal(existsSync(join(sharedDirectory, "agent-runtime.json")), false);
  } finally {
    app.setPath("userData", previousUserData);
    if (previousSharedDirectory === undefined) {
      delete process.env.TECH_CC_HUB_SHARED_API_CONFIG_DIR;
    } else {
      process.env.TECH_CC_HUB_SHARED_API_CONFIG_DIR = previousSharedDirectory;
    }
    rmSync(root, { recursive: true, force: true });
  }
});
