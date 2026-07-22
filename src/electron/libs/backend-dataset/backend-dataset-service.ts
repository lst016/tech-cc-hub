import { randomUUID } from "node:crypto";
import { join } from "node:path";

import {
  backendDatasetSchema,
  datasetFieldSchema,
  type BackendDataset,
  type BackendDatasetConnectionResult,
  type BackendDatasetField,
  type BackendDatasetOverview,
} from "../../../shared/backend-config.js";
import { WooMetadataClient, type WooMetadataClientPort } from "../mcp-tools/woo/client.js";
import { DEFAULT_WOO_AUTH_CONFIG } from "../woo/woo-auth-manager.js";
import { fetchBackendDatasetDiscovery, type FetchLike } from "./backend-dataset-discovery.js";
import { BackendDatasetStore } from "./backend-dataset-store.js";

export const DEFAULT_BACKEND_DATASET_PROJECT = Object.freeze({
  id: DEFAULT_WOO_AUTH_CONFIG.metadataProjectId,
  name: "Ligu",
});

type EntityFieldInput = {
  key: string;
  label?: string;
  dataType?: string;
  visible?: boolean;
  filterable?: boolean;
  sortable?: boolean;
  required?: boolean;
};

type SaveDatasetInput = {
  id?: string;
  name: string;
  projectId: string;
  repositoryId: string;
  repositoryKey: string;
  folderId: string;
  folderKey: string;
  entityId: string;
  entityName: string;
  entityKind: "table" | "view" | "unknown";
  fields: EntityFieldInput[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function firstString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

function firstBoolean(record: Record<string, unknown>, keys: string[]): boolean | undefined {
  for (const key of keys) {
    if (typeof record[key] === "boolean") return record[key] as boolean;
  }
  return undefined;
}

function findFieldArray(detail: Record<string, unknown>): unknown[] {
  for (const key of ["fields", "columns", "fieldList", "columnList"]) {
    if (Array.isArray(detail[key])) return detail[key] as unknown[];
  }
  return [];
}

function supportsFilter(dataType: string): boolean {
  return !/(?:blob|binary|image|json|text|clob)/i.test(dataType);
}

export function normalizeWooEntityFields(detail: Record<string, unknown>): BackendDatasetField[] {
  return findFieldArray(detail).flatMap((value) => {
    const field = asRecord(value);
    if (!field) return [];
    const key = firstString(field, ["fieldName", "columnName", "name", "key"]);
    if (!key) return [];
    const dataType = firstString(field, ["fieldType", "columnType", "dataType", "type"]) ?? "unknown";
    const nullable = firstBoolean(field, ["nullable", "ifNullable", "isNullable"]);
    const primary = firstBoolean(field, ["primaryKey", "ifPrimary", "isPrimaryKey"]) ?? false;
    return [datasetFieldSchema.parse({
      key,
      label: firstString(field, ["displayComment", "fieldComment", "columnComment", "comment", "label"]) ?? key,
      dataType,
      visible: true,
      filterable: supportsFilter(dataType),
      sortable: supportsFilter(dataType),
      required: primary || nullable === false,
    })];
  });
}

export class BackendDatasetService {
  readonly #store: BackendDatasetStore;
  readonly #fetchImpl?: FetchLike;
  readonly #createWooClient: (projectId: string) => WooMetadataClientPort;

  constructor(options: {
    userDataPath: string;
    fetchImpl?: FetchLike;
    createWooClient?: (projectId: string) => WooMetadataClientPort;
    store?: BackendDatasetStore;
  }) {
    this.#store = options.store ?? new BackendDatasetStore(join(options.userDataPath, "backend-datasets.json"));
    this.#fetchImpl = options.fetchImpl;
    this.#createWooClient = options.createWooClient ?? ((projectId) => new WooMetadataClient(undefined, projectId));
  }

  async overview(): Promise<BackendDatasetOverview> {
    const overview = await this.#store.overview();
    if (!overview.projects.some((project) => project.id === DEFAULT_BACKEND_DATASET_PROJECT.id)) {
      overview.projects.unshift({
        id: DEFAULT_BACKEND_DATASET_PROJECT.id,
        name: DEFAULT_BACKEND_DATASET_PROJECT.name,
        source: "default",
      });
    }
    return overview;
  }

  async testAndSaveConnection(input: { projectId: string; testBaseUrl: string }): Promise<BackendDatasetConnectionResult> {
    const projectId = input.projectId?.trim();
    if (!projectId) throw new Error("请先选择 Woo 项目。");
    const { testBaseUrl, discovery } = await fetchBackendDatasetDiscovery({
      projectId,
      testBaseUrl: input.testBaseUrl ?? "",
      fetchImpl: this.#fetchImpl,
    });
    const binding = {
      projectId,
      projectName: discovery.projectName,
      testBaseUrl,
      verifiedAt: new Date().toISOString(),
    };
    await this.#store.setBinding(binding);
    return { binding, discovery };
  }

  async listRepositories(projectId: string) {
    return await this.#createWooClient(projectId.trim()).listRepositories();
  }

  async listEntities(projectId: string, folderId: string) {
    return await this.#createWooClient(projectId.trim()).listEntities(folderId.trim());
  }

  async getEntityDetail(projectId: string, entityId: string) {
    const entity = await this.#createWooClient(projectId.trim()).getEntityDetail(entityId.trim());
    return { entity, fields: normalizeWooEntityFields(entity) };
  }

  async saveDataset(input: SaveDatasetInput): Promise<BackendDataset> {
    const binding = await this.#store.getBinding(input.projectId);
    if (!binding) throw new Error("请先测试并保存当前 Woo 项目的测试地址。");
    const dataset = backendDatasetSchema.parse({
      schemaVersion: 1,
      id: input.id?.trim() || `dataset-${randomUUID()}`,
      name: input.name,
      projectId: input.projectId,
      projectName: binding.projectName,
      testBaseUrl: binding.testBaseUrl,
      repositoryId: input.repositoryId,
      repositoryKey: input.repositoryKey,
      folderId: input.folderId,
      folderKey: input.folderKey,
      entityId: input.entityId,
      entityName: input.entityName,
      entityKind: input.entityKind,
      fields: input.fields.map((field) => datasetFieldSchema.parse({
        key: field.key,
        label: field.label || field.key,
        dataType: field.dataType || "unknown",
        visible: field.visible !== false,
        filterable: field.filterable === true,
        sortable: field.sortable === true,
        required: field.required === true,
      })),
      updatedAt: new Date().toISOString(),
    });
    await this.#store.saveDataset(dataset);
    return dataset;
  }
}
