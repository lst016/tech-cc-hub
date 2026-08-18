import type { IpcMainInvokeEvent } from "electron";
import { z } from "zod";

import { ipcMainHandle } from "../../util.js";
import { BackendDatasetService } from "./backend-dataset-service.js";

const idSchema = z.string().trim().min(1).max(128);
const listEntitiesSchema = z.object({ projectId: idSchema, folderId: idSchema }).strict();
const entityDetailSchema = z.object({ projectId: idSchema, entityId: idSchema }).strict();
const fieldSchema = z.object({
  key: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(160).optional(),
  dataType: z.string().trim().min(1).max(80).optional(),
  visible: z.boolean().optional(),
  filterable: z.boolean().optional(),
  sortable: z.boolean().optional(),
  required: z.boolean().optional(),
  valueMappingEnabled: z.boolean().optional(),
  valueMappings: z.array(z.object({
    key: z.string().trim().min(1).max(160),
    value: z.string().trim().min(1).max(160),
  }).strict()).max(100).optional(),
  search: z.object({
    match: z.enum(["exact", "fuzzy", "range"]),
    control: z.enum(["input", "select", "date-range", "number-range"]),
  }).strict().optional(),
}).strict();
const pageSchema = z.object({
  type: z.enum(["crud", "custom"]),
  name: z.string().trim().min(1).max(120),
  sortField: z.string().trim().min(1).max(160).optional(),
  sortDirection: z.enum(["asc", "desc"]),
  operations: z.object({
    detail: z.boolean(),
    create: z.boolean(),
    update: z.boolean(),
    remove: z.boolean(),
    export: z.boolean(),
  }).strict(),
}).strict();
const saveDatasetSchema = z.object({
  id: idSchema.optional(),
  name: z.string().trim().min(1).max(120),
  projectId: idSchema,
  projectName: z.string().trim().min(1).max(120),
  primarySourceId: idSchema,
  sources: z.array(z.object({
    id: idSchema,
    alias: idSchema,
    repositoryId: idSchema,
    repositoryKey: z.string().trim().min(1).max(160),
    folderId: idSchema,
    folderKey: z.string().trim().min(1).max(160),
    entityId: idSchema,
    entityName: z.string().trim().min(1).max(160),
    entityKind: z.enum(["table", "view", "unknown"]),
    fields: z.array(fieldSchema).min(1).max(500),
  }).strict()).min(1).max(20),
  relations: z.array(z.object({
    id: idSchema,
    fromSourceId: idSchema,
    fromField: z.string().trim().min(1).max(160),
    toSourceId: idSchema,
    toField: z.string().trim().min(1).max(160),
    joinType: z.enum(["left", "inner"]),
  }).strict()).max(50),
  page: pageSchema.optional(),
}).strict();


export function registerBackendDatasetIpcHandlers(userDataPath: string): BackendDatasetService {
  const service = new BackendDatasetService({ userDataPath });

  ipcMainHandle("backend-dataset:overview", async () => await service.overview());
  ipcMainHandle("backend-dataset:list-repositories", async (_event: IpcMainInvokeEvent, input: unknown) => {
    const projectId = z.object({ projectId: idSchema }).strict().parse(input).projectId;
    return await service.listRepositories(projectId);
  });
  ipcMainHandle("backend-dataset:list-entities", async (_event: IpcMainInvokeEvent, input: unknown) => {
    const parsed = listEntitiesSchema.parse(input);
    return await service.listEntities(parsed.projectId, parsed.folderId);
  });
  ipcMainHandle("backend-dataset:entity-detail", async (_event: IpcMainInvokeEvent, input: unknown) => {
    const parsed = entityDetailSchema.parse(input);
    return await service.getEntityDetail(parsed.projectId, parsed.entityId);
  });
  ipcMainHandle("backend-dataset:save", async (_event: IpcMainInvokeEvent, input: unknown) => (
    await service.saveDataset(saveDatasetSchema.parse(input))
  ));
  return service;
}
