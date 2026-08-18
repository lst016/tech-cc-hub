import { randomUUID } from "node:crypto";
import { join } from "node:path";

import {
  backendDatasetSchema,
  DEFAULT_DATASET_FIELD_SEARCH,
  datasetFieldSchema,
  type BackendDataset,
  type BackendDatasetField,
  type BackendDatasetOverview,
  type BackendDatasetPage,
} from "../../../shared/backend-config.js";
import { WooMetadataClient, type WooMetadataClientPort } from "../mcp-tools/woo/client.js";
import { DEFAULT_WOO_AUTH_CONFIG } from "../woo/woo-auth-manager.js";
import { BackendDatasetStore } from "./backend-dataset-store.js";

export const DEFAULT_BACKEND_DATASET_PROJECTS = Object.freeze([
  {
    id: DEFAULT_WOO_AUTH_CONFIG.metadataProjectId,
    name: "Ligu",
  },
  {
    id: "7bc3b6d7bab847c79e06d440326e055e",
    name: "BossDomino",
  },
]);

type EntityFieldInput = {
  key: string;
  label?: string;
  dataType?: string;
  visible?: boolean;
  filterable?: boolean;
  sortable?: boolean;
  required?: boolean;
  valueMappingEnabled?: boolean;
  valueMappings?: BackendDatasetField["valueMappings"];
  search?: BackendDatasetField["search"];
};

type SaveDatasetInput = {
  id?: string;
  name: string;
  projectId: string;
  projectName: string;
  primarySourceId: string;
  sources: Array<{
    id: string;
    alias: string;
    repositoryId: string;
    repositoryKey: string;
    folderId: string;
    folderKey: string;
    entityId: string;
    entityName: string;
    entityKind: "table" | "view" | "unknown";
    fields: EntityFieldInput[];
  }>;
  relations: Array<{
    id: string;
    fromSourceId: string;
    fromField: string;
    toSourceId: string;
    toField: string;
    joinType: "left" | "inner";
  }>;
  page?: BackendDatasetPage;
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

function defaultFieldSearch(dataType: string): BackendDatasetField["search"] {
  if (/(?:date|time)/i.test(dataType)) return { match: "range", control: "date-range" };
  if (/(?:int|decimal|numeric|number|float|double)/i.test(dataType)) {
    return { match: "exact", control: "input" };
  }
  if (/(?:bool|bit)/i.test(dataType)) return { match: "exact", control: "select" };
  if (/(?:char|string|text|varchar)/i.test(dataType)) return { match: "fuzzy", control: "input" };
  return DEFAULT_DATASET_FIELD_SEARCH;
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
      // Searching is a product decision, not a schema capability. Keep every
      // newly loaded field out of the query area until the user explicitly
      // selects it in the configurator.
      filterable: false,
      sortable: supportsFilter(dataType),
      required: primary || nullable === false,
      search: defaultFieldSearch(dataType),
    })];
  });
}

export class BackendDatasetService {
  readonly #store: BackendDatasetStore;
  readonly #createWooClient: (projectId: string) => WooMetadataClientPort;

  constructor(options: {
    userDataPath: string;
    createWooClient?: (projectId: string) => WooMetadataClientPort;
    store?: BackendDatasetStore;
  }) {
    this.#store = options.store ?? new BackendDatasetStore(join(options.userDataPath, "backend-datasets.json"));
    this.#createWooClient = options.createWooClient ?? ((projectId) => new WooMetadataClient(undefined, projectId));
  }

  async overview(): Promise<BackendDatasetOverview> {
    const overview = await this.#store.overview();
    const configuredProjectIds = new Set(overview.projects.map((project) => project.id));
    overview.projects.unshift(...DEFAULT_BACKEND_DATASET_PROJECTS
      .filter((project) => !configuredProjectIds.has(project.id))
      .map((project) => ({ ...project, source: "default" as const })));
    return overview;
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
    const dataset = backendDatasetSchema.parse({
      schemaVersion: 2,
      id: input.id?.trim() || `dataset-${randomUUID()}`,
      name: input.name,
      projectId: input.projectId,
      projectName: input.projectName,
      primarySourceId: input.primarySourceId,
      sources: input.sources.map((source) => ({
        ...source,
        fields: source.fields.map((field) => datasetFieldSchema.parse({
          key: field.key,
          label: field.label || field.key,
          dataType: field.dataType || "unknown",
          visible: field.visible !== false,
          filterable: field.filterable === true,
          sortable: field.sortable === true,
          required: field.required === true,
          valueMappingEnabled: field.valueMappingEnabled === true,
          valueMappings: field.valueMappings ?? [],
          search: field.search ?? defaultFieldSearch(field.dataType || "unknown"),
        })),
      })),
      relations: input.relations,
      page: input.page,
      updatedAt: new Date().toISOString(),
    });
    await this.#store.saveDataset(dataset);
    return dataset;
  }

}
