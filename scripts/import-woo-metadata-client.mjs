import {
  copyFileSync,
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

function parseProperties(source) {
  const values = {};
  for (const line of source.split(/\r?\n/)) {
    const normalized = line.trim();
    if (!normalized || normalized.startsWith("#")) continue;
    const separator = normalized.indexOf("=");
    if (separator < 1) continue;
    values[normalized.slice(0, separator).trim()] = normalized.slice(separator + 1).trim();
  }
  return values;
}

const sourcePath = path.resolve(process.env.WOO_METADATA_SOURCE_CONFIG?.trim() || "");
const targetPath = path.resolve(process.env.TECH_CC_HUB_RUNTIME_CONFIG?.trim() || "");
if (!process.env.WOO_METADATA_SOURCE_CONFIG?.trim() || !existsSync(sourcePath)) {
  throw new Error("WOO_METADATA_SOURCE_CONFIG must point to an existing project config file.");
}
if (!process.env.TECH_CC_HUB_RUNTIME_CONFIG?.trim() || !existsSync(targetPath)) {
  throw new Error("TECH_CC_HUB_RUNTIME_CONFIG must point to an existing agent-runtime.json.");
}

const source = parseProperties(readFileSync(sourcePath, "utf8"));
const baseUrl = source["woo.base-url"]?.replace(/\/$/, "");
const projectId = source["woo.client-id"];
const clientSecret = source["woo.client-secret"];
if (!baseUrl || !projectId || !clientSecret) {
  throw new Error("The source project config is missing woo.base-url, woo.client-id, or woo.client-secret.");
}

const current = JSON.parse(readFileSync(targetPath, "utf8"));
if (!current || typeof current !== "object" || Array.isArray(current)) {
  throw new Error("agent-runtime.json must contain an object.");
}
const env = current.env && typeof current.env === "object" && !Array.isArray(current.env)
  ? current.env
  : {};
const next = {
  ...current,
  env: {
    ...env,
    WOO_METADATA_PROJECT_ID: projectId,
    WOO_METADATA_CLIENT_SECRET: clientSecret,
  },
};
if (!next.env.WOO_BASE_URL) next.env.WOO_BASE_URL = baseUrl;

const backupPath = `${targetPath}.bak-woo-metadata`;
copyFileSync(targetPath, backupPath);
const temporaryPath = `${targetPath}.tmp-woo-metadata-${process.pid}`;
writeFileSync(temporaryPath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
renameSync(temporaryPath, targetPath);

console.log(`[woo-metadata] configured project ${projectId}; backup: ${backupPath}`);
