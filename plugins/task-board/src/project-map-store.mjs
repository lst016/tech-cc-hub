import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { resolveDataDir } from "./paths.mjs";
import { exportHostProjectBindings } from "./hub-transport.mjs";

function now() {
  return Date.now();
}

function basenamePath(cwd) {
  const parts = String(cwd || "").replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || cwd;
}

export class ProjectMapStore {
  #filePath;
  #state = { bindings: [] };
  #loaded = false;

  constructor(dataDir = resolveDataDir()) {
    this.#filePath = path.join(dataDir, "project-workspace-map.json");
  }

  async ensureLoaded() {
    if (this.#loaded) return;
    try {
      const raw = await readFile(this.#filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.bindings)) this.#state = parsed;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      const imported = await this.#importFromHost();
      if (imported) await this.#persist();
    }
    this.#loaded = true;
  }

  async #importFromHost() {
    const hostBindings = await exportHostProjectBindings();
    if (!Array.isArray(hostBindings) || hostBindings.length === 0) return false;
    this.#state = {
      bindings: hostBindings.map((binding) => ({
        bindingId: binding.bindingId || randomUUID(),
        displayName: binding.displayName,
        refs: Array.isArray(binding.refs) ? binding.refs : [],
        workspaces: Array.isArray(binding.workspaces) ? binding.workspaces.map((workspace) => ({
          id: workspace.id || randomUUID(),
          bindingId: binding.bindingId,
          projectId: workspace.projectId,
          projectName: workspace.projectName,
          workspaceCwd: workspace.workspaceCwd,
          label: workspace.label,
          isDefault: Boolean(workspace.isDefault),
          createdAt: workspace.createdAt || now(),
          updatedAt: workspace.updatedAt || now(),
        })) : [],
      })),
    };
    return true;
  }

  async #persist() {
    await mkdir(path.dirname(this.#filePath), { recursive: true });
    await writeFile(this.#filePath, JSON.stringify(this.#state, null, 2), "utf8");
  }

  async listBindings() {
    await this.ensureLoaded();
    return structuredClone(this.#state.bindings);
  }

  async listMapsForProject({ provider = "tb", projectId }) {
    await this.ensureLoaded();
    const id = String(projectId || "").trim();
    if (!id) return [];
    const maps = [];
    for (const binding of this.#state.bindings) {
      const matched = (binding.refs || []).some((ref) => (
        ref.provider === provider && String(ref.projectId) === id
      ));
      if (!matched) continue;
      for (const workspace of binding.workspaces || []) maps.push({ ...workspace, bindingId: binding.bindingId });
    }
    return maps;
  }

  async upsertMap(input) {
    await this.ensureLoaded();
    const provider = input.provider || "tb";
    const projectId = String(input.projectId || "").trim();
    const workspaceCwd = String(input.workspaceCwd || "").trim();
    if (!projectId || !workspaceCwd) throw new Error("projectId and workspaceCwd are required");

    let binding = this.#state.bindings.find((item) => (
      (item.refs || []).some((ref) => ref.provider === provider && String(ref.projectId) === projectId)
    ));
    if (!binding && input.bindingId) {
      binding = this.#state.bindings.find((item) => item.bindingId === input.bindingId);
    }
    if (!binding) {
      binding = {
        bindingId: randomUUID(),
        displayName: input.projectName,
        refs: [{ provider, projectId, projectName: input.projectName }],
        workspaces: [],
      };
      this.#state.bindings.push(binding);
    } else if (!(binding.refs || []).some((ref) => ref.provider === provider && String(ref.projectId) === projectId)) {
      binding.refs = [...(binding.refs || []), { provider, projectId, projectName: input.projectName }];
    }

    const label = String(input.label || "").trim() || basenamePath(workspaceCwd);
    const isDefault = input.isDefault !== false;
    if (isDefault) {
      for (const workspace of binding.workspaces) workspace.isDefault = false;
    }

    const existing = binding.workspaces.find((workspace) => workspace.workspaceCwd === workspaceCwd);
    const stamp = now();
    if (existing) {
      existing.projectId = projectId;
      existing.projectName = input.projectName;
      existing.label = label;
      existing.isDefault = isDefault || existing.isDefault;
      existing.updatedAt = stamp;
    } else {
      binding.workspaces.push({
        id: randomUUID(),
        bindingId: binding.bindingId,
        projectId,
        projectName: input.projectName,
        workspaceCwd,
        label,
        isDefault: isDefault || binding.workspaces.length === 0,
        createdAt: stamp,
        updatedAt: stamp,
      });
    }

    await this.#persist();
    return this.listBindings();
  }

  async removeMap(mapId) {
    await this.ensureLoaded();
    for (const binding of this.#state.bindings) {
      const before = binding.workspaces.length;
      binding.workspaces = binding.workspaces.filter((workspace) => workspace.id !== mapId);
      if (binding.workspaces.length !== before && binding.workspaces.length > 0 && !binding.workspaces.some((item) => item.isDefault)) {
        binding.workspaces[0].isDefault = true;
      }
    }
    this.#state.bindings = this.#state.bindings.filter((binding) => (
      binding.workspaces.length > 0 || (binding.refs || []).length > 0
    ));
    await this.#persist();
    return this.listBindings();
  }

  async setDefault(mapId) {
    await this.ensureLoaded();
    const id = String(mapId || "").trim();
    if (!id) return this.listBindings();
    for (const binding of this.#state.bindings) {
      const selected = binding.workspaces.find((workspace) => workspace.id === id);
      if (!selected) continue;
      for (const workspace of binding.workspaces) {
        workspace.isDefault = workspace.id === id;
        workspace.updatedAt = now();
      }
      await this.#persist();
      return this.listBindings();
    }
    return this.listBindings();
  }

  async linkRef(input) {
    await this.ensureLoaded();
    const bindingId = String(input.bindingId || "").trim();
    const provider = input.provider === "feishu-project" ? "feishu-project" : "tb";
    const projectId = String(input.projectId || "").trim();
    if (!bindingId || !projectId) throw new Error("bindingId and projectId are required");

    const binding = this.#state.bindings.find((item) => item.bindingId === bindingId);
    if (!binding) throw new Error("绑定不存在");
    const existing = this.#state.bindings.find((item) => (
      item.bindingId !== bindingId
      && (item.refs || []).some((ref) => ref.provider === provider && String(ref.projectId) === projectId)
    ));
    if (existing) throw new Error("该项目已关联到其他映射，请先解除后再关联");
    if (!(binding.refs || []).some((ref) => ref.provider === provider && String(ref.projectId) === projectId)) {
      binding.refs = [...(binding.refs || []), {
        provider,
        projectId,
        projectName: String(input.projectName || "").trim() || undefined,
      }];
      await this.#persist();
    }
    return this.listBindings();
  }
}

let singleton = null;
export function getProjectMapStore() {
  if (!singleton) singleton = new ProjectMapStore();
  return singleton;
}
