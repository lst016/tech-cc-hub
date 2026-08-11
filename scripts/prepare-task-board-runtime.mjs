#!/usr/bin/env node

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const projectRoot = process.cwd();
const sourceModulesRoot = path.join(projectRoot, "node_modules");
const targetModulesRoot = path.join(projectRoot, "plugins", "task-board", "node_modules");
const copiedPackages = new Set();

function packagePath(packageName, fromRoot = projectRoot) {
  let current = fromRoot;
  while (true) {
    const candidate = path.join(current, "node_modules", packageName);
    if (existsSync(path.join(candidate, "package.json"))) return candidate;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.join(sourceModulesRoot, packageName);
}

function readPackageJson(packageName, fromRoot) {
  const packageRoot = packagePath(packageName, fromRoot);
  const manifestPath = path.join(packageRoot, "package.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`Missing runtime dependency ${packageName} at ${manifestPath}`);
  }
  return {
    root: packageRoot,
    manifest: JSON.parse(readFileSync(manifestPath, "utf8")),
  };
}

function collectDependencyNames(manifest) {
  const names = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.optionalDependencies ?? {}),
  ]);
  for (const peerName of Object.keys(manifest.peerDependencies ?? {})) {
    const optional = manifest.peerDependenciesMeta?.[peerName]?.optional === true;
    if (!optional) names.add(peerName);
  }
  return names;
}

function copyDependency(packageName, fromRoot = projectRoot) {
  if (copiedPackages.has(packageName)) return;

  const { root, manifest } = readPackageJson(packageName, fromRoot);
  copiedPackages.add(packageName);
  const target = path.join(targetModulesRoot, packageName);
  mkdirSync(path.dirname(target), { recursive: true });
  cpSync(root, target, { recursive: true });

  for (const dependencyName of collectDependencyNames(manifest)) {
    try {
      copyDependency(dependencyName, root);
    } catch (error) {
      if (manifest.optionalDependencies && dependencyName in manifest.optionalDependencies) continue;
      throw error;
    }
  }
}

rmSync(targetModulesRoot, { recursive: true, force: true });
mkdirSync(targetModulesRoot, { recursive: true });
copyDependency("@modelcontextprotocol/sdk");
console.log(`[task-board-runtime] staged ${copiedPackages.size} production packages`);
