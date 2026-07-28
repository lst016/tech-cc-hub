function readPort(name: string, fallback: number): number {
  const value = Number.parseInt(process.env[name]?.trim() ?? "", 10);
  return Number.isInteger(value) && value > 0 && value <= 65_535 ? value : fallback;
}

export const DEV_PORT = readPort("TECH_CC_HUB_DEV_PORT", 4173);

const DEV_ALLOWED_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isAllowedDevFrameUrl(frameUrl: string): boolean {
  try {
    const url = new URL(frameUrl);
    return DEV_ALLOWED_HOSTNAMES.has(url.hostname) && url.port === String(DEV_PORT);
  } catch {
    return false;
  }
}
