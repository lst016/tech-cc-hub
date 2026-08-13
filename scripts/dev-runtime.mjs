export function createDevChildEnvironment(baseEnvironment = process.env, overrides = {}) {
  const environment = {
    ...baseEnvironment,
    ...overrides,
  };

  for (const key of Object.keys(environment)) {
    if (key.toUpperCase() === "ELECTRON_RUN_AS_NODE") delete environment[key];
  }

  return environment;
}

export function resolveHostNodeExecutable(environment = process.env) {
  return environment.npm_node_execpath?.trim() || "node";
}

export function shouldRefreshProductionSnapshot(environment = process.env) {
  return environment.TECH_CC_HUB_DEV_SNAPSHOT_PRODUCTION_DATA === "1";
}

export function shouldRemapSnapshotWorkspacePaths(
  shouldRefreshSnapshot,
  environment = process.env,
) {
  return shouldRefreshSnapshot || environment.TECH_CC_HUB_DEV_REMAP_SNAPSHOT_WORKSPACE_PATHS === "1";
}
