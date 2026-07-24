import { app } from "electron";
import { join } from "node:path";

import { WooMetadataClient } from "../../dist-electron/electron/libs/mcp-tools/woo/client.js";
import {
  DEFAULT_WOO_AUTH_CONFIG,
  WooAuthManager,
} from "../../dist-electron/electron/libs/woo/woo-auth-manager.js";

app.setName("tech-cc-hub");

async function run() {
  const configuredUserData = process.env.TECH_CC_HUB_USER_DATA_DIR?.trim();
  const userDataPath = configuredUserData || join(app.getPath("appData"), "tech-cc-hub");
  app.setPath("userData", userDataPath);
  const configuredSessionData = process.env.TECH_CC_HUB_DEV_SESSION_DATA_DIR?.trim();
  if (configuredSessionData) app.setPath("sessionData", configuredSessionData);

  const configuredBaseUrl = process.env.WOO_BASE_URL?.trim().replace(/\/$/, "") || "";
  const configuredClientId = process.env.WOO_CLIENT_ID?.trim() || "";
  if (Boolean(configuredBaseUrl) !== Boolean(configuredClientId)) {
    throw new Error("WOO_BASE_URL 与 WOO_CLIENT_ID 必须成对配置。");
  }
  const authConfig = configuredBaseUrl
    ? {
        baseUrl: configuredBaseUrl,
        projectId: configuredClientId,
        metadataProjectId: process.env.WOO_METADATA_PROJECT_ID?.trim() || configuredClientId,
        metadataClientSecret: process.env.WOO_METADATA_CLIENT_SECRET?.trim() || undefined,
      }
    : { ...DEFAULT_WOO_AUTH_CONFIG };
  const authManager = new WooAuthManager(userDataPath, () => authConfig);
  const authState = await authManager.restore();
  if (authState.status !== "authenticated") {
    throw new Error(authState.error || "WOO_LOGIN_REQUIRED: 请先在 Tech CC Hub 侧边栏登录 Woo。");
  }

  const client = new WooMetadataClient(() => authManager);
  const repositories = await client.listRepositories();
  const firstRepository = repositories[0];
  const firstFolder = firstRepository?.folders[0];
  const entities = firstFolder ? await client.listEntities(firstFolder.id) : [];
  const firstEntity = entities[0];
  const detail = firstEntity ? await client.getEntityDetail(firstEntity.id) : null;

  console.log(JSON.stringify({
    success: true,
    user: authState.user?.realName || authState.user?.userHandle || authState.user?.universalUserId,
    repositoryCount: repositories.length,
    repositoryKeys: repositories.map((repository) => repository.repoKey),
    sampledFolder: firstFolder?.folderKey ?? null,
    sampledEntityCount: entities.length,
    sampledEntity: detail ? {
      id: detail.id,
      name: detail.entityName,
      kind: detail.entityKind,
      fieldCount: Array.isArray(detail.fields) ? detail.fields.length : 0,
      indexCount: Array.isArray(detail.indexes) ? detail.indexes.length : 0,
    } : null,
  }, null, 2));
}

app.whenReady().then(async () => {
  try {
    await run();
    app.exit(0);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    app.exit(1);
  }
});
