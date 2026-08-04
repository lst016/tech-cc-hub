import type { OpenConnectorRuntime, OpenConnectorRuntimeManager } from "./openconnector-runtime.js";

let runtimeManager: OpenConnectorRuntimeManager | null = null;

export function setOpenConnectorRuntimeManager(manager: OpenConnectorRuntimeManager): void {
  runtimeManager = manager;
}

export async function getOpenConnectorRuntime(): Promise<OpenConnectorRuntime | null> {
  return await runtimeManager?.getRuntime() ?? null;
}
