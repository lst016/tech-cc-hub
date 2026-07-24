import { z } from "zod";

export const BACKEND_DATASET_UI_KIND = "techcc-dataset-config";

const idSchema = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const dateTimeSchema = z.string().datetime({ offset: true });

export const datasetFieldSchema = z.object({
  key: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(160),
  dataType: z.string().trim().min(1).max(80),
  visible: z.boolean(),
  filterable: z.boolean(),
  sortable: z.boolean(),
  required: z.boolean(),
}).strict();

export type BackendDatasetField = z.infer<typeof datasetFieldSchema>;

export const backendDatasetSourceSchema = z.object({
  id: idSchema,
  alias: idSchema,
  repositoryId: idSchema,
  repositoryKey: z.string().trim().min(1).max(160),
  folderId: idSchema,
  folderKey: z.string().trim().min(1).max(160),
  entityId: idSchema,
  entityName: z.string().trim().min(1).max(160),
  entityKind: z.enum(["table", "view", "unknown"]),
  fields: z.array(datasetFieldSchema).min(1).max(500),
}).strict();

export type BackendDatasetSource = z.infer<typeof backendDatasetSourceSchema>;

export const backendDatasetRelationSchema = z.object({
  id: idSchema,
  fromSourceId: idSchema,
  fromField: z.string().trim().min(1).max(160),
  toSourceId: idSchema,
  toField: z.string().trim().min(1).max(160),
  joinType: z.enum(["left", "inner"]),
}).strict();

export type BackendDatasetRelation = z.infer<typeof backendDatasetRelationSchema>;

const backendDatasetV2Schema = z.object({
  schemaVersion: z.literal(2),
  id: idSchema,
  name: z.string().trim().min(1).max(120),
  projectId: idSchema,
  projectName: z.string().trim().min(1).max(120),
  primarySourceId: idSchema,
  sources: z.array(backendDatasetSourceSchema).min(1).max(20),
  relations: z.array(backendDatasetRelationSchema).max(50),
  updatedAt: dateTimeSchema,
}).strict().superRefine((dataset, context) => {
  const sourceIds = new Set(dataset.sources.map((source) => source.id));
  const aliases = new Set(dataset.sources.map((source) => source.alias));
  if (sourceIds.size !== dataset.sources.length) {
    context.addIssue({ code: "custom", path: ["sources"], message: "数据表 ID 不能重复。" });
  }
  if (aliases.size !== dataset.sources.length) {
    context.addIssue({ code: "custom", path: ["sources"], message: "数据表别名不能重复。" });
  }
  if (!sourceIds.has(dataset.primarySourceId)) {
    context.addIssue({ code: "custom", path: ["primarySourceId"], message: "主表必须属于当前数据集。" });
  }

  const relationIds = new Set<string>();
  dataset.relations.forEach((relation, index) => {
    if (relationIds.has(relation.id)) {
      context.addIssue({ code: "custom", path: ["relations", index, "id"], message: "关联 ID 不能重复。" });
    }
    relationIds.add(relation.id);
    const fromSource = dataset.sources.find((source) => source.id === relation.fromSourceId);
    const toSource = dataset.sources.find((source) => source.id === relation.toSourceId);
    if (!fromSource || !toSource || relation.fromSourceId === relation.toSourceId) {
      context.addIssue({ code: "custom", path: ["relations", index], message: "关联必须连接两张不同的数据表。" });
      return;
    }
    if (!fromSource.fields.some((field) => field.key === relation.fromField)) {
      context.addIssue({ code: "custom", path: ["relations", index, "fromField"], message: "关联左字段不存在。" });
    }
    if (!toSource.fields.some((field) => field.key === relation.toField)) {
      context.addIssue({ code: "custom", path: ["relations", index, "toField"], message: "关联右字段不存在。" });
    }
  });
});

function migrateLegacyDataset(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const legacy = value as Record<string, unknown>;
  if (legacy.schemaVersion !== 1) return value;
  return {
    schemaVersion: 2,
    id: legacy.id,
    name: legacy.name,
    projectId: legacy.projectId,
    projectName: legacy.projectName,
    primarySourceId: "source-1",
    sources: [{
      id: "source-1",
      alias: legacy.entityName,
      repositoryId: legacy.repositoryId,
      repositoryKey: legacy.repositoryKey,
      folderId: legacy.folderId,
      folderKey: legacy.folderKey,
      entityId: legacy.entityId,
      entityName: legacy.entityName,
      entityKind: legacy.entityKind,
      fields: legacy.fields,
    }],
    relations: [],
    updatedAt: legacy.updatedAt,
  };
}

export const backendDatasetSchema = z.preprocess(migrateLegacyDataset, backendDatasetV2Schema);

export type BackendDataset = z.infer<typeof backendDatasetV2Schema>;

export const datasetConfigLaunchSchema = z.object({
  ui: z.literal(BACKEND_DATASET_UI_KIND),
  requestId: idSchema,
  projectId: idSchema.optional(),
  title: z.string().trim().min(1).max(100).default("数据集配置"),
}).strict();

export type DatasetConfigLaunch = z.infer<typeof datasetConfigLaunchSchema>;

export function parseDatasetConfigLaunch(value: unknown): DatasetConfigLaunch | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const parsed = parseDatasetConfigLaunch(item);
      if (parsed) return parsed;
    }
    return null;
  }

  let candidate = value;
  if (typeof value === "string") {
    try {
      candidate = JSON.parse(value) as unknown;
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return null;
  const record = candidate as Record<string, unknown>;
  if (record.type === "text" && typeof record.text === "string") {
    return parseDatasetConfigLaunch(record.text);
  }
  const parsed = datasetConfigLaunchSchema.safeParse({
    ui: record.ui,
    requestId: record.requestId,
    projectId: record.projectId,
    title: record.title,
  });
  return parsed.success ? parsed.data : null;
}

export type BackendDatasetProjectOption = {
  id: string;
  name: string;
  source: "configured" | "default";
};

export type BackendDatasetOverview = {
  projects: BackendDatasetProjectOption[];
  datasets: BackendDataset[];
};

export function resolveBackendDatasetProjectId(
  projects: BackendDatasetProjectOption[],
  requestedProject: string | undefined,
): string {
  const requested = requestedProject?.trim().toLocaleLowerCase();
  if (!requested) return projects[0]?.id ?? "";
  const matched = projects.find((project) => (
    project.id.toLocaleLowerCase() === requested
    || project.name.toLocaleLowerCase() === requested
  ));
  return matched?.id ?? projects[0]?.id ?? "";
}

export type BackendDatasetConfirmedPayload = {
  requestId: string;
  dataset: BackendDataset;
};
