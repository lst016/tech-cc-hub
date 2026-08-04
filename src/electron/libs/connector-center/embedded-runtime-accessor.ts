import type { EmbeddedConnectorRuntimeManager } from "./embedded-runtime-manager.js";

let manager: EmbeddedConnectorRuntimeManager | null = null;

export function setEmbeddedConnectorRuntimeManager(value: EmbeddedConnectorRuntimeManager): void {
  manager = value;
}

export function getEmbeddedConnectorRuntimeManager(): EmbeddedConnectorRuntimeManager | null {
  return manager;
}
