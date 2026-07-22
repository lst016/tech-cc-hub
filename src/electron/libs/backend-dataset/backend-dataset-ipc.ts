import type { IpcMainInvokeEvent } from "electron";
import { z } from "zod";

import { ipcMainHandle } from "../../util.js";
import { BackendDatasetService } from "./backend-dataset-service.js";

const idSchema = z.string().trim().min(1).max(128);
const testConnectionSchema = z.object({
  projectId: idSchema,
  testBaseUrl: z.string().trim().min(1).max(2_048),
}).strict();
const listEntitiesSchema = z.object({ projectId: idSchema, folderId: idSchema }).strict();
const entityDetailSchema = z.object({ projectId: idSchema, entityId: idSchema }).strict();
const saveDatasetSchema = z.object({
  id: idSchema.optional(),
  name: z.string().trim().min(1).max(120),
  projectId: idSchema,
  repositoryId: idSchema,
  repositoryKey: z.string().trim().min(1).max(160),
  folderId: idSchema,
  folderKey: z.string().trim().min(1).max(160),
  entityId: idSchema,
  entityName: z.string().trim().min(1).max(160),
  entityKind: z.enum(["table", "view", "unknown"]),
  fields: z.array(z.object({
    key: z.string().trim().min(1).max(160),
    label: z.string().trim().min(1).max(160).optional(),
    dataType: z.string().trim().min(1).max(80).optional(),
    visible: z.boolean().optional(),
    filterable: z.boolean().optional(),
    sortable: z.boolean().optional(),
    required: z.boolean().optional(),
  }).strict()).min(1).max(500),
}).strict();

export function registerBackendDatasetIpcHandlers(userDataPath: string): BackendDatasetService {
  const service = new BackendDatasetService({ userDataPath });

  ipcMainHandle("backend-dataset:overview", async () => await service.overview());
  ipcMainHandle("backend-dataset:test-connection", async (_event: IpcMainInvokeEvent, input: unknown) => (
    await service.testAndSaveConnection(testConnectionSchema.parse(input))
  ));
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
