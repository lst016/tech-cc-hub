import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import {
  backendDatasetSchema,
  type BackendDataset,
  type BackendDatasetOverview,
} from "../../../shared/backend-config.js";

type StoreFile = {
  schemaVersion: 2;
  datasets: BackendDataset[];
};

const EMPTY_STORE: StoreFile = { schemaVersion: 2, datasets: [] };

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
      projects: [],
      datasets: clone(store.datasets),
    };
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
    const supportedVersion = record.schemaVersion === 1 || record.schemaVersion === 2;
    if (!supportedVersion || !Array.isArray(record.datasets)) {
      throw new Error("数据集配置文件版本无效。");
    }
    const datasets = record.datasets.map((item) => backendDatasetSchema.parse(item));
    return { schemaVersion: 2, datasets };
  }

  async #write(store: StoreFile): Promise<void> {
    const normalized: StoreFile = {
      schemaVersion: 2,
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
