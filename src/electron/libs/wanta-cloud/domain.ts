// Copied from Wanta's electron/domain.ts. This integration intentionally uses
// Wanta's production OOMOL endpoint instead of introducing a second backend.
export const ooEndpoint = "oomol.com"
export const consoleBaseUrl = `https://console.${ooEndpoint}`
export const apiBaseUrl = `https://api.${ooEndpoint}`
export const connectorBaseUrl = `https://connector.${ooEndpoint}`
export const teamControlBaseUrl = `https://org-control.${ooEndpoint}`
// The current OOMOL launcher returns oomol://signin even when a third-party
// protocol is supplied. Keep the actual server callback as the source of truth.
export const oomolCallbackScheme = "oomol"
