import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const pluginRoot = path.resolve(__dirname, "..");
export const uiDir = path.join(pluginRoot, "io.tech-cc-hub", "ui");

export function resolveDataDir() {
  const fromEnv = process.env.TASK_BOARD_DATA_DIR?.trim()
    || process.env.TECH_CC_HUB_PLUGIN_DATA?.trim();
  if (fromEnv) return path.resolve(fromEnv);
  return path.join(pluginRoot, ".data");
}
