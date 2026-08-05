import type { LoginStateBridge } from "./login-bridge.js";

let bridge: LoginStateBridge | null = null;

export function setLoginStateBridge(value: LoginStateBridge): void {
  bridge = value;
}

export function getLoginStateBridge(): LoginStateBridge | null {
  return bridge;
}
