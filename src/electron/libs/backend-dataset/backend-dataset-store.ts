import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import {
  backendDatasetSchema,
  projectEndpointBindingSchema,
  type BackendDataset,
  type BackendDatasetOverview,
  type ProjectEndpointBinding,
} from "../../../shared/backend-config.js";

type StoreFile = {
  schemaVersion: 1;
  bindings: ProjectEndpointBinding[];
  datasets: BackendDataset[];
};

const EMPTY_STORE: StoreFile = { schemaVersion: 1, bindings: [], datasets: [] };

function isMissing(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export class BackendDatasetStore {
  readonly #filePath: string;
  #writes: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.#filePath = filePath;
  }

  async overview(): Promise<BackendDatasetOverview> {
    const store = await this.#readAfterWrites();
    return {
      projects: store.bindings.map((binding) => ({
        id: binding.projectId,
        name: binding.projectName,
        source: "configured" as const,
        testBaseUrl: binding.testBaseUrl,
        verifiedAt: binding.verifiedAt,
      })),
      datasets: clone(store.datasets),
    };
  }

  async getBinding(projectId: string): Promise<ProjectEndpointBinding | null> {
    const store = await this.#readAfterWrites();
    const binding = store.bindings.find((item) => item.projectId === projectId);
    return binding ? clone(binding) : null;
  }

  setBinding(binding: ProjectEndpointBinding): Promise<void> {
    const normalized = projectEndpointBindingSchema.parse(binding);
    return this.#enqueue(async () => {
      const store = await this.#read();
      store.bindings = store.bindings.filter((item) => item.projectId !== normalized.projectId);
      store.bindings.push(normalized);
      await this.#write(store);
    });
  }

  saveDataset(dataset: BackendDataset): Promise<void> {
    const normalized = backendDatasetSchema.parse(dataset);
    return this.#enqueue(async () => {
      const store = await this.#read();
      store.datasets = store.datasets.filter((item) => item.id !== normalized.id);
      store.datasets.push(normalized);
      await this.#write(store);
    });
  }

  #enqueue(operation: () => Promise<void>): Promise<void> {
    const result = this.#writes.then(operation, operation);
    this.#writes = result.then(() => undefined, () => undefined);
    return result;
  }

  async #readAfterWrites(): Promise<StoreFile> {
    await this.#writes;
    return await this.#read();
  }

  async #read(): Promise<StoreFile> {
    let source: string;
    try {
      source = await readFile(this.#filePath, "utf8");
    } catch (error) {
      if (isMissing(error)) return clone(EMPTY_STORE);
      throw error;
    }

    const value = JSON.parse(source) as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("数据集配置文件格式无效。");
    const record = value as Record<string, unknown>;
    if (record.schemaVersion !== 1 || !Array.isArray(record.bindings) || !Array.isArray(record.datasets)) {
      throw new Error("数据集配置文件版本无效。");
    }
    const bindings = record.bindings.map((item) => projectEndpointBindingSchema.parse(item));
    const datasets = record.datasets.map((item) => backendDatasetSchema.parse(item));
    if (new Set(bindings.map((item) => item.projectId)).size !== bindings.length) {
      throw new Error("同一个 Woo 项目配置了多个测试地址。");
    }
    return { schemaVersion: 1, bindings, datasets };
  }

  async #write(store: StoreFile): Promise<void> {
    const normalized: StoreFile = {
      schemaVersion: 1,
      bindings: [...store.bindings].sort((left, right) => left.projectId.localeCompare(right.projectId, "en")),
      datasets: [...store.datasets].sort((left, right) => left.updatedAt.localeCompare(right.updatedAt)),
    };
    const directory = dirname(this.#filePath);
    const tempPath = `${this.#filePath}.tmp-${process.pid}-${randomUUID()}`;
    await mkdir(directory, { recursive: true });
    try {
      await writeFile(tempPath, `${JSON.stringify(normalized, null, 2)}\n`, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      });
      await rename(tempPath, this.#filePath);
    } finally {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }
  }
}
