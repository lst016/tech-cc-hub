import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export type PluginEnablementStoreWarning = "ENABLEMENT_STORE_INVALID";

export type PluginEnablementSnapshot = {
  disabledPluginIds: string[];
  warnings: PluginEnablementStoreWarning[];
};

export type PluginEnablementStoreOptions = {
  filePath: string;
};

function isMissingFileError(error: unknown): boolean {
  return typeof error === "object"
    && error !== null
    && "code" in error
    && error.code === "ENOENT";
}

function normalizePluginId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const pluginId = value.trim();
  return pluginId || null;
}

function uniqueSorted(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort((left, right) => left.localeCompare(right, "en"));
}

export class PluginEnablementStore {
  readonly #filePath: string;
  #writes: Promise<void> = Promise.resolve();

  constructor(options: PluginEnablementStoreOptions) {
    this.#filePath = options.filePath;
  }

  async list(): Promise<PluginEnablementSnapshot> {
    await this.#writes;
    return await this.#read();
  }

  async isEnabled(pluginId: string): Promise<boolean> {
    const normalized = normalizePluginId(pluginId);
    if (!normalized) return true;
    const snapshot = await this.list();
    return !snapshot.disabledPluginIds.includes(normalized);
  }

  setEnabled(pluginId: string, enabled: boolean): Promise<boolean> {
    const normalized = normalizePluginId(pluginId);
    if (!normalized) return Promise.reject(new TypeError("Invalid plugin id"));

    return this.#enqueue(async () => {
      const snapshot = await this.#read();
      const disabled = new Set(snapshot.disabledPluginIds);
      if (enabled) disabled.delete(normalized);
      else disabled.add(normalized);
      const next = uniqueSorted([...disabled]);
      const changed = next.length !== snapshot.disabledPluginIds.length
        || next.some((id, index) => id !== snapshot.disabledPluginIds[index]);
      if (!changed) return enabled;
      await this.#write(next);
      return enabled;
    });
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#writes.then(operation, operation);
    this.#writes = result.then(() => undefined, () => undefined);
    return result;
  }

  async #read(): Promise<PluginEnablementSnapshot> {
    let source: string;
    try {
      source = await readFile(this.#filePath, "utf8");
    } catch (error) {
      if (isMissingFileError(error)) return { disabledPluginIds: [], warnings: [] };
      return { disabledPluginIds: [], warnings: ["ENABLEMENT_STORE_INVALID"] };
    }

    try {
      const value = JSON.parse(source) as unknown;
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid store");
      const store = value as Record<string, unknown>;
      if (store.schemaVersion !== 1 || !Array.isArray(store.disabledPluginIds)) {
        throw new Error("invalid store");
      }
      const disabledPluginIds = uniqueSorted(
        store.disabledPluginIds
          .map(normalizePluginId)
          .filter((pluginId): pluginId is string => Boolean(pluginId)),
      );
      return { disabledPluginIds, warnings: [] };
    } catch {
      return { disabledPluginIds: [], warnings: ["ENABLEMENT_STORE_INVALID"] };
    }
  }

  async #write(disabledPluginIds: readonly string[]): Promise<void> {
    const directory = dirname(this.#filePath);
    const tempPath = `${this.#filePath}.tmp-${process.pid}-${randomUUID()}`;
    await mkdir(directory, { recursive: true });
    try {
      await writeFile(
        tempPath,
        `${JSON.stringify({ schemaVersion: 1, disabledPluginIds: [...disabledPluginIds] }, null, 2)}\n`,
        "utf8",
      );
      await rename(tempPath, this.#filePath);
    } catch (error) {
      await rm(tempPath, { force: true }).catch(() => undefined);
      throw error;
    }
  }
}
