#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const cwd = process.cwd();
const distDir = path.join(cwd, "dist");
const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
const noSignEnv = {
  CSC_IDENTITY_AUTO_DISCOVERY: "false",
  SIGNTOOL_PATH: "",
  WCT_CSC_KEY_PASSWORD: "",
};
const packagedSqliteRelativePath = path.join(
  "resources",
  "app.asar.unpacked",
  "node_modules",
  "better-sqlite3",
  "build",
  "Release",
  "better_sqlite3.node",
);

function log(message) {
  console.log(`[tech-cc-hub-packager] ${message}`);
}

function failPackaging(message) {
  log(`error: ${message}`);
  process.exit(1);
}

function run(cmd, args, options = {}) {
  const useShell = shouldUseShellForCommand(cmd);
  log(`run: ${cmd} ${args.join(" ")}`);
  const result = spawnSync(cmd, args, {
    cwd: options.cwd ?? cwd,
    stdio: "inherit",
    env: { ...process.env, ...options.env },
    shell: useShell,
  });
  if (result.error) {
    log(`failed to start ${cmd}: ${result.error.message}`);
    return { ok: false, error: result.error };
  }
  return { ok: result.status === 0, status: result.status };
}

function shouldUseShellForCommand(cmd) {
  return process.platform === "win32" && (cmd === "npm" || cmd === "npx");
}

function getElectronVersion() {
  const electronPackagePath = path.join(cwd, "node_modules", "electron", "package.json");
  if (!existsSync(electronPackagePath)) {
    failPackaging("Electron package metadata is missing; cannot rebuild native SQLite dependency");
  }

  const version = JSON.parse(readFileSync(electronPackagePath, "utf8")).version;
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+/.test(version)) {
    failPackaging("Electron package metadata does not declare a valid version");
  }
  return version;
}

function canReuseExistingSqliteForPackagedElectron() {
  const electronExecutable = path.join(cwd, "node_modules", "electron", "dist", "electron.exe");
  const nativeModule = path.join(cwd, "node_modules", "better-sqlite3", "build", "Release", "better_sqlite3.node");
  if (!existsSync(electronExecutable) || !existsSync(nativeModule)) return false;

  const result = run(electronExecutable, ["-e", "require(process.argv[1]);", nativeModule], {
    env: { ELECTRON_RUN_AS_NODE: "1" },
  });
  if (result.ok) {
    log("reusing existing better-sqlite3 binary that loads in the bundled Electron runtime");
    return true;
  }

  log("existing better-sqlite3 binary is incompatible with the bundled Electron runtime; rebuilding it");
  return false;
}

function rebuildSqliteForPackagedElectron() {
  if (canReuseExistingSqliteForPackagedElectron()) return;

  const electronVersion = getElectronVersion();
  const prebuiltResult = run("npx", [
    "prebuild-install",
    "--runtime",
    "electron",
    "--target",
    electronVersion,
    "--arch",
    "x64",
    "--platform",
    "win32",
    "--force",
  ], {
    cwd: path.join(cwd, "node_modules", "better-sqlite3"),
  });
  if (prebuiltResult.ok) {
    log(`installed better-sqlite3 prebuilt binary for Electron ${electronVersion}`);
    return;
  }

  log(`Electron ${electronVersion} prebuilt SQLite binary was unavailable; rebuilding from source`);
  const sourceResult = run("npx", [
    "electron-rebuild",
    "--force",
    "--build-from-source",
    "--version",
    electronVersion,
    "--arch",
    "x64",
    "--which-module",
    "better-sqlite3",
  ]);
  if (!sourceResult.ok) {
    failPackaging(`failed to rebuild better-sqlite3 for Electron ${electronVersion}`);
  }
  log(`rebuilt better-sqlite3 for Electron ${electronVersion}`);
}

function validatePackagedSqliteNativeModule() {
  const appExecutable = path.join(distDir, "win-unpacked", "tech-cc-hub.exe");
  const nativeModule = path.join(distDir, "win-unpacked", packagedSqliteRelativePath);
  assertNonEmptyFile(appExecutable, "packaged Electron executable");
  assertNonEmptyFile(nativeModule, "packaged SQLite native module");

  const probe = [
    "try {",
    "  require(process.argv[1]);",
    "  console.log(`[tech-cc-hub-packager] SQLite native module loaded for Electron ABI ${process.versions.modules}`);",
    "} catch (error) {",
    "  console.error(`[tech-cc-hub-packager] SQLite native module failed to load: ${error instanceof Error ? error.message : String(error)}`);",
    "  process.exitCode = 1;",
    "}",
  ].join("\n");
  const result = run(appExecutable, ["-e", probe, nativeModule], {
    env: { ELECTRON_RUN_AS_NODE: "1" },
  });
  if (!result.ok) {
    failPackaging("packaged SQLite native module is incompatible with the bundled Electron runtime");
  }
}

function cleanOldArtifacts() {
  if (existsSync(distDir)) {
    for (const file of readdirSync(distDir)) {
      if (file === "win-unpacked" && existsSync(path.join(distDir, file))) {
        try {
          rmSync(path.join(distDir, file), { recursive: true, force: true });
        } catch (error) {
          log(`warn: failed to remove win-unpacked, keeping it for fallback: ${String(error?.message ?? error)}`);
        }
      }
      if (file === ".icon-ico" && existsSync(path.join(distDir, file))) {
        try {
          rmSync(path.join(distDir, file), { recursive: true, force: true });
        } catch (error) {
          log(`warn: failed to remove cached Windows icons, keeping existing cache: ${String(error?.message ?? error)}`);
        }
      }
      if (
        /^tech-cc-hub(?!-ui\b)/i.test(file) &&
        (file.endsWith(".exe") || file.endsWith(".zip") || file.endsWith(".blockmap"))
      ) {
        try {
          rmSync(path.join(distDir, file), { force: true });
        } catch (error) {
          log(`warn: failed to remove prior artifact, keeping it for fallback: ${String(error?.message ?? error)}`);
        }
      }
    }
  }
}

function findExeArtifact() {
  if (!existsSync(distDir)) return null;
  const candidates = readdirSync(distDir).filter((f) => f.endsWith(".exe"));
  const matched = candidates.find((f) => /^tech-cc-hub/i.test(f));
  return matched ? path.join(distDir, matched) : null;
}

function normalizeLatestArtifactName(value) {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  let artifactName = trimmed;
  try {
    const parsedUrl = new URL(trimmed);
    artifactName = decodeURIComponent(path.basename(parsedUrl.pathname));
  } catch {
    artifactName = path.basename(decodeURIComponent(trimmed));
  }

  if (!artifactName || artifactName === "." || artifactName === "..") return null;
  if (path.isAbsolute(artifactName) || artifactName.includes("/") || artifactName.includes("\\") || artifactName.includes("..")) {
    failPackaging(`latest.yml declares an unsafe artifact path: ${value}`);
  }
  return artifactName;
}

function readLatestInstallerName() {
  const latestPath = path.join(distDir, "latest.yml");
  if (!existsSync(latestPath)) return null;
  const latestContent = readFileSync(latestPath, "utf8");
  const pathMatch = latestContent.match(/^path:\s*['"]?(.+?)['"]?\s*$/m);
  return normalizeLatestArtifactName(pathMatch?.[1]);
}

function readLatestInstallerUrls() {
  const latestPath = path.join(distDir, "latest.yml");
  if (!existsSync(latestPath)) return [];
  const latestContent = readFileSync(latestPath, "utf8");
  return [...latestContent.matchAll(/^\s*-\s+url:\s*['"]?(.+?)['"]?\s*$/gm)]
    .map((match) => normalizeLatestArtifactName(match[1]))
    .filter(Boolean);
}

function assertNonEmptyFile(filePath, label) {
  if (!existsSync(filePath)) {
    failPackaging(`${label} is missing: ${path.relative(cwd, filePath)}`);
  }
  const size = statSync(filePath).size;
  if (size <= 0) {
    failPackaging(`${label} is empty: ${path.relative(cwd, filePath)}`);
  }
}

function normalizeArtifactName(name) {
  return name.toLowerCase().replace(/[\s-]+/g, "");
}

function findSourceInstallerForAlias(aliasName) {
  if (!existsSync(distDir)) return null;
  const normalizedAlias = normalizeArtifactName(aliasName);
  const candidates = readdirSync(distDir)
    .filter((file) => file.endsWith(".exe"))
    .filter((file) => !file.includes("__uninstaller"))
    .filter((file) => !/^tech-cc-hub-win-x64-/i.test(file));
  const matched = candidates.find((file) => normalizeArtifactName(file) === normalizedAlias)
    ?? candidates.find((file) => /^tech-cc-hub/i.test(file) && /Setup/i.test(file));
  return matched ? path.join(distDir, matched) : null;
}

function ensureUpdaterMetadataAliases() {
  const latestInstallerName = readLatestInstallerName();
  if (!latestInstallerName) return;

  const aliasExePath = path.join(distDir, latestInstallerName);
  const sourceExePath = existsSync(aliasExePath)
    ? aliasExePath
    : findSourceInstallerForAlias(latestInstallerName);
  if (!sourceExePath || !existsSync(sourceExePath)) {
    failPackaging(`latest.yml points to ${latestInstallerName}, but no matching installer was found`);
  }

  if (sourceExePath !== aliasExePath) {
    copyFileSync(sourceExePath, aliasExePath);
    log(`created updater installer alias: ${path.relative(cwd, aliasExePath)}`);
  }

  const sourceBlockmapPath = `${sourceExePath}.blockmap`;
  const aliasBlockmapPath = `${aliasExePath}.blockmap`;
  if (existsSync(sourceBlockmapPath) && sourceBlockmapPath !== aliasBlockmapPath) {
    copyFileSync(sourceBlockmapPath, aliasBlockmapPath);
    log(`created updater blockmap alias: ${path.relative(cwd, aliasBlockmapPath)}`);
  }
}

function validateUpdaterArtifacts() {
  const latestPath = path.join(distDir, "latest.yml");
  assertNonEmptyFile(latestPath, "updater metadata");

  const latestInstallerName = readLatestInstallerName();
  if (!latestInstallerName) {
    failPackaging("latest.yml does not declare an installer path");
  }

  const latestUrls = readLatestInstallerUrls();
  const installerNames = [...new Set([latestInstallerName, ...latestUrls].filter(Boolean))];
  for (const installerName of installerNames) {
    assertNonEmptyFile(path.join(distDir, installerName), `updater installer asset ${installerName}`);
  }

  assertNonEmptyFile(path.join(distDir, `${latestInstallerName}.blockmap`), "updater blockmap asset");
}

function validatePackagedCodeGraphRuntime() {
  const codegraphRuntimeRoot = path.join(
    distDir,
    "win-unpacked",
    "resources",
    "app.asar.unpacked",
    "node_modules",
    "@colbymchenry",
    "codegraph-win32-x64",
  );

  assertNonEmptyFile(path.join(codegraphRuntimeRoot, "node.exe"), "CodeGraph bundled Node runtime");
  assertNonEmptyFile(path.join(codegraphRuntimeRoot, "lib", "dist", "index.js"), "CodeGraph library entry");
  assertNonEmptyFile(
    path.join(codegraphRuntimeRoot, "lib", "node_modules", "web-tree-sitter", "tree-sitter.cjs"),
    "CodeGraph web-tree-sitter runtime dependency",
  );
  assertNonEmptyFile(
    path.join(codegraphRuntimeRoot, "lib", "node_modules", "tree-sitter-wasms", "package.json"),
    "CodeGraph tree-sitter-wasms runtime dependency",
  );
}

function syncPackagedCodeGraphRuntimeDeps() {
  const sourceDeps = path.join(
    cwd,
    "node_modules",
    "@colbymchenry",
    "codegraph-win32-x64",
    "lib",
    "node_modules",
  );
  const targetDeps = path.join(
    distDir,
    "win-unpacked",
    "resources",
    "app.asar.unpacked",
    "node_modules",
    "@colbymchenry",
    "codegraph-win32-x64",
    "lib",
    "node_modules",
  );

  if (!existsSync(sourceDeps)) {
    failPackaging(`CodeGraph bundled runtime dependencies are missing from node_modules: ${path.relative(cwd, sourceDeps)}`);
  }

  mkdirSync(path.dirname(targetDeps), { recursive: true });
  rmSync(targetDeps, { recursive: true, force: true });
  cpSync(sourceDeps, targetDeps, { recursive: true });
  log(`synced CodeGraph bundled runtime deps: ${path.relative(cwd, targetDeps)}`);
}

function syncPackagedTaskBoardRuntimeDeps() {
  const sourceDeps = path.join(cwd, "plugins", "task-board", "node_modules");
  const targetDeps = path.join(
    distDir,
    "win-unpacked",
    "resources",
    "plugins",
    "task-board",
    "node_modules",
  );

  if (!existsSync(sourceDeps)) {
    failPackaging(`task-board runtime dependencies are missing from source: ${path.relative(cwd, sourceDeps)}`);
  }

  mkdirSync(path.dirname(targetDeps), { recursive: true });
  rmSync(targetDeps, { recursive: true, force: true });
  cpSync(sourceDeps, targetDeps, { recursive: true });
  log(`synced task-board runtime deps: ${path.relative(cwd, targetDeps)}`);
}

function validatePackagedTaskBoardRuntime() {
  assertNonEmptyFile(
    path.join(
      distDir,
      "win-unpacked",
      "resources",
      "plugins",
      "task-board",
      "node_modules",
      "@modelcontextprotocol",
      "sdk",
      "dist",
      "esm",
      "client",
      "index.js",
    ),
    "task-board MCP SDK runtime",
  );
}

function validatePackagedCanvasRuntime() {
  const canvasRoot = path.join(distDir, "win-unpacked", "resources", "plugins", "codex-canvas");
  assertNonEmptyFile(path.join(canvasRoot, "dist", "codex-canvas.mjs"), "Canvas bundled runtime entry");
  if (existsSync(path.join(canvasRoot, "node_modules"))) {
    failPackaging("Canvas runtime must use the host-built bundle instead of packaged private node_modules");
  }
}

function validatePackagedCodexLoginRuntime() {
  const runtimeRoot = path.join(
    distDir,
    "win-unpacked",
    "resources",
    "app.asar.unpacked",
    "node_modules",
    "@openai",
    "codex",
    "node_modules",
    "@openai",
    "codex",
    "vendor",
    "x86_64-pc-windows-msvc",
  );
  assertNonEmptyFile(path.join(runtimeRoot, "bin", "codex.exe"), "Codex bundled login runtime");
  assertNonEmptyFile(path.join(runtimeRoot, "codex-path", "rg.exe"), "Codex bundled search runtime");
}

function ensureWindowsAppUpdateConfig() {
  const resourcesDir = path.join(distDir, "win-unpacked", "resources");
  if (!existsSync(resourcesDir)) return;

  const appUpdatePath = path.join(resourcesDir, "app-update.yml");
  const content = [
    "provider: github",
    "owner: lst016",
    "repo: tech-cc-hub",
    "updaterCacheDirName: tech-cc-hub-updater",
    "",
  ].join("\n");
  mkdirSync(resourcesDir, { recursive: true });
  writeFileSync(appUpdatePath, content, "utf8");
  log(`wrote updater app config: ${path.relative(cwd, appUpdatePath)}`);
}

function hasUnpackedArtifact() {
  return existsSync(path.join(distDir, "win-unpacked"));
}

function makeZipFromFile(sourcePath, targetPath) {
  const result = run("tar", ["-a", "-c", "-f", targetPath, "-C", path.dirname(sourcePath), path.basename(sourcePath)]);
  return result.ok;
}

function makeZipFromDir(sourceDir, targetPath) {
  const result = run("tar", ["-a", "-c", "-f", targetPath, "-C", sourceDir, "."]);
  return result.ok;
}

function createStableOutputs() {
  const exePath = findExeArtifact();
  const unpackedPath = path.join(distDir, "win-unpacked");
  const outputs = [];

  if (existsSync(distDir)) {
    const stableExe = path.join(distDir, `tech-cc-hub-win-x64-${stamp}.exe`);
    if (exePath && existsSync(exePath) && exePath !== stableExe) {
      copyFileSync(exePath, stableExe);
      outputs.push(stableExe);
    }

    // Preserve the installer before creating the much larger unpacked archive,
    // so a later archive failure cannot leave us without a portable artifact.
    const portableZip = path.join(distDir, `tech-cc-hub-win-x64-${stamp}.zip`);
    if (existsSync(stableExe)) {
      rmSync(portableZip, { force: true });
      if (makeZipFromFile(stableExe, portableZip)) {
        outputs.push(portableZip);
      }
    }

    const unpackedZip = path.join(distDir, `tech-cc-hub-win-unpacked-${stamp}.zip`);
    if (hasUnpackedArtifact()) {
      rmSync(unpackedZip, { force: true });
      if (makeZipFromDir(unpackedPath, unpackedZip)) {
        outputs.push(unpackedZip);
      }
    }
  }

  if (outputs.length > 0) {
    log("outputs:");
    for (const output of outputs) {
      log(`- ${path.relative(cwd, output)}`);
    }
  } else {
    log("warning: no stable outputs were produced in this step");
  }
}

function runWithFallback(strategyLabel, commands) {
  log(`strategy: ${strategyLabel}`);
  for (const command of commands) {
    const result = run(command[0], command.slice(1), {
      env: {
        ...noSignEnv,
        ...process.env,
        CSC_IDENTITY_AUTO_DISCOVERY: "false",
      },
    });
    if (!result.ok) {
      log(`failed: ${strategyLabel} (status=${result.status ?? "n/a"})`);
      return false;
    }
    if (command.includes("--dir")) {
      ensureWindowsAppUpdateConfig();
      syncPackagedCodeGraphRuntimeDeps();
      syncPackagedTaskBoardRuntimeDeps();
      validatePackagedCodeGraphRuntime();
      validatePackagedTaskBoardRuntime();
      validatePackagedCanvasRuntime();
      validatePackagedCodexLoginRuntime();
    }
  }

  log(`success: ${strategyLabel}`);
  return true;
}

async function main() {
  cleanOldArtifacts();

  // electron-builder may retain the host Node prebuilt binary. Rebuild against
  // the exact packaged Electron version first, then explicitly prevent its
  // non-source rebuild from replacing that binary during staging.
  rebuildSqliteForPackagedElectron();

  const pluginRuntime = run("npm", ["run", "prepare:workspace-plugins"]);
  if (!pluginRuntime.ok) {
    log("workspace plugin runtime preparation failed, stop.");
    process.exit(1);
  }

  const preBuild = run("npm", ["run", "transpile:electron"]);
  if (!preBuild.ok) {
    log("transpile failed, stop.");
    process.exit(1);
  }

  const build = run("npm", ["run", "build"]);
  if (!build.ok) {
    log("build failed, stop.");
    process.exit(1);
  }

  const strategies = [
    [
      "Primary-dir-prepackaged",
      [
        ["npx", "electron-builder", "--win", "--x64", "--dir", "--config.win.forceCodeSigning=false", "--config.win.signAndEditExecutable=false", "--config.npmRebuild=false"],
        ["npx", "electron-builder", "--win", "--x64", "--prepackaged", path.join("dist", "win-unpacked"), "--config.win.forceCodeSigning=false", "--config.win.signAndEditExecutable=false", "--config.npmRebuild=false"],
      ],
    ],
    ["Fallback-dir", [["npx", "electron-builder", "--win", "--x64", "--dir", "--config.win.forceCodeSigning=false", "--config.win.signAndEditExecutable=false", "--config.npmRebuild=false"]]],
    ["Fallback-no-sign-flag", [["npx", "electron-builder", "--win", "--x64", "--dir", "--config.asar=true", "--config.npmRebuild=false"]]],
  ];

  let built = false;
  for (const [label, cmd] of strategies) {
    if (runWithFallback(label, cmd)) {
      built = true;
      break;
    }
  }

  if (!built) {
    log("warning: all electron-builder strategies failed, checking for partial artifacts.");
  }

  const hasOutputs =
    findExeArtifact() !== null ||
    hasUnpackedArtifact();

  if (!hasOutputs) {
    log("packaging failed, no usable artifact found.");
    process.exit(1);
  }

  createStableOutputs();
  ensureUpdaterMetadataAliases();
  validateUpdaterArtifacts();
  validatePackagedCodeGraphRuntime();
  validatePackagedCanvasRuntime();
  validatePackagedSqliteNativeModule();
  log("packaging done.");
}

main();
