import { z } from "zod";

export const BACKEND_DATASET_UI_KIND = "techcc-dataset-config";

const idSchema = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const dateTimeSchema = z.string().datetime({ offset: true });

export const datasetFieldSearchSchema = z.object({
  /** How the backend should interpret a value supplied in the query form. */
  match: z.enum(["exact", "fuzzy", "range"]),
  /** The control a user sees in the query form. */
  control: z.enum(["input", "select", "date-range", "number-range"]),
}).strict().superRefine((value, context) => {
  if (value.match === "fuzzy" && value.control !== "input") {
    context.addIssue({ code: "custom", path: ["control"], message: "模糊搜索只能使用输入框。" });
  }
  if (value.match === "range" && !["date-range", "number-range"].includes(value.control)) {
    context.addIssue({ code: "custom", path: ["control"], message: "范围搜索必须使用日期范围或数值范围控件。" });
  }
  if (value.match !== "range" && ["date-range", "number-range"].includes(value.control)) {
    context.addIssue({ code: "custom", path: ["control"], message: "范围控件必须使用范围搜索。" });
  }
});

export type BackendDatasetFieldSearch = z.infer<typeof datasetFieldSearchSchema>;

export const datasetFieldValueMappingSchema = z.object({
  key: z.string().trim().min(1).max(160),
  value: z.string().trim().min(1).max(160),
}).strict();

export type BackendDatasetFieldValueMapping = z.infer<typeof datasetFieldValueMappingSchema>;

export const DEFAULT_DATASET_FIELD_SEARCH: BackendDatasetFieldSearch = {
  match: "exact",
  control: "input",
};

export const datasetFieldSchema = z.object({
  key: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(160),
  dataType: z.string().trim().min(1).max(80),
  visible: z.boolean(),
  filterable: z.boolean(),
  sortable: z.boolean(),
  required: z.boolean(),
  /** Whether the field's stored values are resolved to user-provided labels. */
  valueMappingEnabled: z.boolean().default(false),
  /** Code-to-label rules, for example: [{ key: "1", value: "启用" }]. */
  valueMappings: z.array(datasetFieldValueMappingSchema).max(100).default([]),
  // Older saved datasets did not record the presentation of a query field.
  // Keep them readable and make the non-destructive default explicit on parse.
  search: datasetFieldSearchSchema.default(DEFAULT_DATASET_FIELD_SEARCH),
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
  provenance: z.enum(["woo", "user-confirmed", "suggested"]).default("suggested"),
}).strict();

export type BackendDatasetRelation = z.output<typeof backendDatasetRelationSchema>;

export const backendDatasetPageSchema = z.object({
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

export type BackendDatasetPage = z.infer<typeof backendDatasetPageSchema>;

const backendDatasetV2Schema = z.object({
  schemaVersion: z.literal(2),
  id: idSchema,
  name: z.string().trim().min(1).max(120),
  projectId: idSchema,
  projectName: z.string().trim().min(1).max(120),
  primarySourceId: idSchema,
  sources: z.array(backendDatasetSourceSchema).min(1).max(20),
  relations: z.array(backendDatasetRelationSchema).max(50),
  page: backendDatasetPageSchema.optional(),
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
  const primarySource = dataset.sources.find((source) => source.id === dataset.primarySourceId);
  if (!primarySource) {
    context.addIssue({ code: "custom", path: ["primarySourceId"], message: "主表必须属于当前数据集。" });
  }
  if (dataset.page?.sortField && !primarySource?.fields.some((field) => (
    field.key === dataset.page?.sortField && field.sortable
  ))) {
    context.addIssue({ code: "custom", path: ["page", "sortField"], message: "默认排序字段必须属于主表且允许排序。" });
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

export type BackendDatasetPromptBlock = {
  requestId?: string;
  dataset: BackendDataset;
  raw: string;
};

export type BackendDatasetPromptExtraction = {
  visiblePrompt: string;
  datasets: BackendDatasetPromptBlock[];
};

const backendDatasetPromptPattern = /<techcc_dataset\b([^>]*)>([\s\S]*?)<\/techcc_dataset>/gi;
const backendDatasetRequestIdPattern = /\brequest_id\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i;

export function extractBackendDatasetPrompt(input: string): BackendDatasetPromptExtraction {
  const datasets: BackendDatasetPromptBlock[] = [];
  const visiblePrompt = input.replace(
    backendDatasetPromptPattern,
    (raw, attributes: string, payload: string) => {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(payload.trim()) as unknown;
      } catch {
        return raw;
      }

      const parsedDataset = backendDatasetSchema.safeParse(parsedJson);
      if (!parsedDataset.success) return raw;

      const requestIdMatch = attributes.match(backendDatasetRequestIdPattern);
      datasets.push({
        requestId: requestIdMatch?.[1] || requestIdMatch?.[2] || requestIdMatch?.[3],
        dataset: parsedDataset.data,
        raw,
      });
      return "";
    },
  );

  return {
    visiblePrompt: visiblePrompt.replace(/\n{3,}/g, "\n\n").trim(),
    datasets,
  };
}

export const datasetConfigLaunchSchema = z.object({
  ui: z.literal(BACKEND_DATASET_UI_KIND),
  requestId: idSchema,
  projectId: z.string().trim().min(1).max(512).optional(),
  title: z.string().trim().min(1).max(100).default("数据集配置"),
}).strict();

export type DatasetConfigLaunch = z.infer<typeof datasetConfigLaunchSchema>;

export function parseDatasetConfigLaunch(value: unknown): DatasetConfigLaunch | null {
  const seen = new WeakSet<object>();

  const parseCandidate = (candidateValue: unknown): DatasetConfigLaunch | null => {
    if (typeof candidateValue === "string") {
      const text = candidateValue.trim();
      try {
        return parseCandidate(JSON.parse(text) as unknown);
      } catch {
        const objectStart = text.indexOf("{");
        const objectEnd = text.lastIndexOf("}");
        if (objectStart < 0 || objectEnd <= objectStart) return null;
        try {
          return parseCandidate(JSON.parse(text.slice(objectStart, objectEnd + 1)) as unknown);
        } catch {
          return null;
        }
      }
    }
    if (!candidateValue || typeof candidateValue !== "object") return null;
    if (seen.has(candidateValue)) return null;
    seen.add(candidateValue);

    if (Array.isArray(candidateValue)) {
      for (const item of candidateValue) {
        const parsed = parseCandidate(item);
        if (parsed) return parsed;
      }
      return null;
    }

    const record = candidateValue as Record<string, unknown>;
    if (record.type === "text" && typeof record.text === "string") {
      return parseCandidate(record.text);
    }
    const parsed = datasetConfigLaunchSchema.safeParse({
      ui: record.ui,
      requestId: record.requestId,
      projectId: record.projectId,
      title: record.title,
    });
    if (parsed.success) return parsed.data;

    for (const key of ["content", "structuredContent", "result"] as const) {
      if (record[key] === undefined) continue;
      const nested = parseCandidate(record[key]);
      if (nested) return nested;
    }
    return null;
  };

  return parseCandidate(value);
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
