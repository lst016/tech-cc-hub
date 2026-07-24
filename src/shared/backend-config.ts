import { z } from "zod";

export const BACKEND_DATASET_DISCOVERY_PATH = ".well-known/techcc-dataset.json";
export const BACKEND_DATASET_UI_KIND = "techcc-dataset-config";

const idSchema = z.string().trim().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const dateTimeSchema = z.string().datetime({ offset: true });

export const backendDatasetDiscoverySchema = z.object({
  schemaVersion: z.literal(1),
  projectId: idSchema,
  projectName: z.string().trim().min(1).max(120),
}).strict();

export type BackendDatasetDiscovery = z.infer<typeof backendDatasetDiscoverySchema>;

export const projectEndpointBindingSchema = z.object({
  projectId: idSchema,
  testBaseUrl: z.string().url().max(2_048),
  projectName: z.string().trim().min(1).max(120),
  verifiedAt: dateTimeSchema,
}).strict();

export type ProjectEndpointBinding = z.infer<typeof projectEndpointBindingSchema>;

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

export const backendDatasetSchema = z.object({
  schemaVersion: z.literal(1),
  id: idSchema,
  name: z.string().trim().min(1).max(120),
  projectId: idSchema,
  projectName: z.string().trim().min(1).max(120),
  testBaseUrl: z.string().url().max(2_048),
  repositoryId: idSchema,
  repositoryKey: z.string().trim().min(1).max(160),
  folderId: idSchema,
  folderKey: z.string().trim().min(1).max(160),
  entityId: idSchema,
  entityName: z.string().trim().min(1).max(160),
  entityKind: z.enum(["table", "view", "unknown"]),
  fields: z.array(datasetFieldSchema).min(1).max(500),
  updatedAt: dateTimeSchema,
}).strict();

export type BackendDataset = z.infer<typeof backendDatasetSchema>;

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
  testBaseUrl?: string;
  verifiedAt?: string;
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

export type BackendDatasetConnectionResult = {
  binding: ProjectEndpointBinding;
  discovery: BackendDatasetDiscovery;
};

export type BackendDatasetConfirmedPayload = {
  requestId: string;
  dataset: BackendDataset;
};
