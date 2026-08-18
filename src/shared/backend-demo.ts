import { z } from "zod";

import {
  backendDatasetSourceSchema,
  type BackendDataset,
} from "./backend-config.js";

export const BACKEND_DEMO_PROTOCOL = "techcc.backend-demo.v1";
export const BACKEND_DEMO_MAX_QUERY_ROWS = 200;

const identifierSchema = z.string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const dateTimeSchema = z.string().datetime({ offset: true });
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/i);
const uniqueArray = <T>(values: T[]) => new Set(values).size === values.length;

export const datasetRelationBindingSchema = z.object({
  id: identifierSchema,
  fromSourceId: identifierSchema,
  fromField: z.string().trim().min(1).max(160),
  toSourceId: identifierSchema,
  toField: z.string().trim().min(1).max(160),
  joinType: z.enum(["inner", "left"]),
  provenance: z.enum(["woo", "user-confirmed", "suggested"]),
}).strict();

export const previewQuerySpecSchema = z.object({
  id: identifierSchema,
  executionScope: z.object({
    mode: z.literal("single-repository"),
    repositoryId: identifierSchema,
    dataSourceScope: z.literal("current-authenticated"),
  }).strict(),
  sourceIds: z.array(identifierSchema).min(1).max(20),
  relationIds: z.array(identifierSchema).max(50),
  select: z.array(z.object({
    sourceId: identifierSchema,
    fieldKey: z.string().trim().min(1).max(160),
    alias: identifierSchema.optional(),
  }).strict()).min(1).max(500),
  filters: z.array(z.object({
    sourceId: identifierSchema,
    fieldKey: z.string().trim().min(1).max(160),
    operator: z.enum(["eq", "ne", "contains", "gt", "gte", "lt", "lte", "in", "between"]),
    inputKey: identifierSchema,
  }).strict()).max(100),
  sort: z.array(z.object({
    sourceId: identifierSchema,
    fieldKey: z.string().trim().min(1).max(160),
    direction: z.enum(["asc", "desc"]),
  }).strict()).max(20),
  pagination: z.object({
    defaultPageSize: z.number().int().min(1).max(BACKEND_DEMO_MAX_QUERY_ROWS),
    allowedPageSizes: z.array(
      z.number().int().min(1).max(BACKEND_DEMO_MAX_QUERY_ROWS),
    ).min(1).max(10),
  }).strict(),
}).strict();

export const pageLayoutSpecSchema = z.object({
  type: z.enum(["single-column", "two-column", "tabs", "master-detail"]),
  sections: z.array(z.object({
    id: identifierSchema,
    title: z.string().trim().min(1).max(120).optional(),
    componentIds: z.array(identifierSchema).min(1).max(50),
  }).strict()).min(1).max(20),
}).strict();

const componentPropScalarSchema = z.union([
  z.string().max(2_000),
  z.number().finite(),
  z.boolean(),
  z.null(),
]);
const componentPropsSchema = z.record(identifierSchema, z.union([
  componentPropScalarSchema,
  z.array(componentPropScalarSchema).max(100),
])).superRefine((props, context) => {
  if (Object.keys(props).length > 50) {
    context.addIssue({ code: "custom", message: "Component props cannot exceed 50 entries." });
  }
  for (const key of Object.keys(props)) {
    if (/^(sql|script|html|url|endpoint)$/i.test(key)) {
      context.addIssue({ code: "custom", path: [key], message: "Executable or transport props are forbidden." });
    }
  }
});

const pageFieldOptionSchema = z.object({
  label: z.string().trim().min(1).max(120),
  value: z.union([
    z.string().max(200),
    z.number().finite(),
    z.boolean(),
  ]),
}).strict();

const pageFilterPresentationSchema = z.object({
  control: z.enum(["text", "number", "datetime", "date-range", "number-range", "select"]),
  placeholder: z.string().trim().max(160).optional(),
  options: z.array(pageFieldOptionSchema).max(100).default([]),
}).strict().superRefine((value, context) => {
  if (value.control === "select" && value.options.length === 0) {
    context.addIssue({ code: "custom", path: ["options"], message: "Select filters require options." });
  }
  if (value.control !== "select" && value.options.length > 0) {
    context.addIssue({ code: "custom", path: ["options"], message: "Only select filters accept options." });
  }
});

const pageFormValidationSchema = z.object({
  minLength: z.number().int().min(0).max(2_000).nullable(),
  maxLength: z.number().int().min(0).max(2_000).nullable(),
  min: z.number().finite().nullable(),
  max: z.number().finite().nullable(),
  message: z.string().trim().max(200),
}).strict().superRefine((value, context) => {
  if (value.minLength !== null && value.maxLength !== null && value.minLength > value.maxLength) {
    context.addIssue({ code: "custom", path: ["maxLength"], message: "Maximum length cannot be smaller than minimum length." });
  }
  if (value.min !== null && value.max !== null && value.min > value.max) {
    context.addIssue({ code: "custom", path: ["max"], message: "Maximum value cannot be smaller than minimum value." });
  }
});

const pageFormPresentationSchema = z.object({
  control: z.enum(["text", "textarea", "number", "datetime", "select"]),
  required: z.boolean(),
  options: z.array(pageFieldOptionSchema).max(100).default([]),
  validation: pageFormValidationSchema,
}).strict().superRefine((value, context) => {
  if (value.control === "select" && value.options.length === 0) {
    context.addIssue({ code: "custom", path: ["options"], message: "Select form fields require options." });
  }
  if (value.control !== "select" && value.options.length > 0) {
    context.addIssue({ code: "custom", path: ["options"], message: "Only select form fields accept options." });
  }
  if (!["text", "textarea"].includes(value.control)
    && (value.validation.minLength !== null || value.validation.maxLength !== null)) {
    context.addIssue({ code: "custom", path: ["validation"], message: "Length validation is only valid for text fields." });
  }
  if (value.control !== "number"
    && (value.validation.min !== null || value.validation.max !== null)) {
    context.addIssue({ code: "custom", path: ["validation"], message: "Numeric validation is only valid for number fields." });
  }
});

export const pageFieldConfigSchema = z.object({
  sourceId: identifierSchema,
  fieldKey: z.string().trim().min(1).max(160),
  label: z.string().trim().min(1).max(120),
  filter: pageFilterPresentationSchema.optional(),
  form: pageFormPresentationSchema.optional(),
}).strict();

export const pageComponentSpecSchema = z.object({
  id: identifierSchema,
  kind: identifierSchema,
  title: z.string().trim().min(1).max(120).optional(),
  queryId: identifierSchema.optional(),
  sourceId: identifierSchema.optional(),
  fieldKeys: z.array(z.string().trim().min(1).max(160)).max(500).optional(),
  fieldConfigs: z.array(pageFieldConfigSchema).max(500).optional(),
  childComponentIds: z.array(identifierSchema).max(50).optional(),
  props: componentPropsSchema.optional(),
  slots: z.array(z.object({
    name: z.string().trim().min(1).max(120),
    componentIds: z.array(identifierSchema).min(1).max(50),
  }).strict()).max(20).optional(),
  events: z.array(z.object({
    name: identifierSchema,
    actionId: identifierSchema,
  }).strict()).max(30).optional(),
  appearance: z.object({
    span: z.number().int().min(1).max(24).optional(),
    variant: z.enum(["plain", "card", "bordered"]).optional(),
    density: z.enum(["compact", "default", "comfortable"]).optional(),
  }).strict().optional(),
}).strict();

export const pageActionSpecSchema = z.object({
  id: identifierSchema,
  kind: z.enum(["query", "reset", "view", "create", "edit", "delete", "export"]),
  execution: z.enum(["read-only", "local-only"]),
  targetComponentId: identifierSchema.optional(),
}).strict();

const backendPageSpecBaseSchema = z.object({
  schemaVersion: z.literal(1),
  id: identifierSchema,
  revision: z.number().int().min(1),
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(2_000).optional(),
  project: z.object({
    backendProjectId: identifierSchema,
    wooMetadataProjectId: identifierSchema,
    runtimeId: identifierSchema,
    runtimeProtocol: z.literal(BACKEND_DEMO_PROTOCOL),
  }).strict(),
  pageType: z.enum(["crud", "custom"]),
  dataset: z.object({
    datasetId: identifierSchema,
    datasetSchemaVersion: z.literal(2),
    datasetUpdatedAt: dateTimeSchema,
    datasetHash: sha256Schema,
    primarySourceId: identifierSchema,
    sources: z.array(backendDatasetSourceSchema).min(1).max(20),
    relations: z.array(datasetRelationBindingSchema).max(50),
  }).strict(),
  queries: z.array(previewQuerySpecSchema).min(1).max(20),
  layout: pageLayoutSpecSchema,
  components: z.array(pageComponentSpecSchema).min(1).max(100),
  actions: z.array(pageActionSpecSchema).max(50),
  safety: z.object({
    dataAccess: z.literal("read-only"),
    mutationMode: z.literal("local-only"),
    maxRowsPerQuery: z.number().int().min(1).max(BACKEND_DEMO_MAX_QUERY_ROWS),
  }).strict(),
  handoffNotes: z.array(z.string().trim().min(1).max(1_000)).max(50).optional(),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
}).strict();

function fieldExists(
  source: z.infer<typeof backendDatasetSourceSchema> | undefined,
  fieldKey: string,
): boolean {
  return source?.fields.some((field) => field.key === fieldKey) === true;
}

export const backendPageSpecSchema = backendPageSpecBaseSchema.superRefine((pageSpec, context) => {
  const sources = new Map(pageSpec.dataset.sources.map((source) => [source.id, source]));
  const relations = new Map(pageSpec.dataset.relations.map((relation) => [relation.id, relation]));
  const queries = new Map(pageSpec.queries.map((query) => [query.id, query]));
  const components = new Map(pageSpec.components.map((component) => [component.id, component]));
  const actions = new Map(pageSpec.actions.map((action) => [action.id, action]));

  if (sources.size !== pageSpec.dataset.sources.length) {
    context.addIssue({ code: "custom", path: ["dataset", "sources"], message: "Source IDs must be unique." });
  }
  if (!sources.has(pageSpec.dataset.primarySourceId)) {
    context.addIssue({
      code: "custom",
      path: ["dataset", "primarySourceId"],
      message: "Primary source must belong to the dataset.",
    });
  }
  if (relations.size !== pageSpec.dataset.relations.length) {
    context.addIssue({ code: "custom", path: ["dataset", "relations"], message: "Relation IDs must be unique." });
  }
  if (queries.size !== pageSpec.queries.length) {
    context.addIssue({ code: "custom", path: ["queries"], message: "Query IDs must be unique." });
  }
  if (components.size !== pageSpec.components.length) {
    context.addIssue({ code: "custom", path: ["components"], message: "Component IDs must be unique." });
  }
  if (!uniqueArray(pageSpec.actions.map((action) => action.id))) {
    context.addIssue({ code: "custom", path: ["actions"], message: "Action IDs must be unique." });
  }

  pageSpec.dataset.relations.forEach((relation, relationIndex) => {
    const fromSource = sources.get(relation.fromSourceId);
    const toSource = sources.get(relation.toSourceId);
    if (!fromSource || !toSource || fromSource.id === toSource.id) {
      context.addIssue({
        code: "custom",
        path: ["dataset", "relations", relationIndex],
        message: "A relation must connect two dataset sources.",
      });
      return;
    }
    if (!fieldExists(fromSource, relation.fromField)) {
      context.addIssue({
        code: "custom",
        path: ["dataset", "relations", relationIndex, "fromField"],
        message: "Relation source field does not exist.",
      });
    }
    if (!fieldExists(toSource, relation.toField)) {
      context.addIssue({
        code: "custom",
        path: ["dataset", "relations", relationIndex, "toField"],
        message: "Relation target field does not exist.",
      });
    }
  });

  pageSpec.queries.forEach((query, queryIndex) => {
    const querySources = query.sourceIds.map((sourceId) => sources.get(sourceId));
    if (!uniqueArray(query.sourceIds)) {
      context.addIssue({
        code: "custom",
        path: ["queries", queryIndex, "sourceIds"],
        message: "Query source IDs must be unique.",
      });
    }
    if (querySources.some((source) => !source || source.entityKind === "unknown")) {
      context.addIssue({
        code: "custom",
        path: ["queries", queryIndex, "sourceIds"],
        message: "Query sources must resolve to a table or view.",
      });
    }
    if (querySources.some((source) => source?.repositoryId !== query.executionScope.repositoryId)) {
      context.addIssue({
        code: "custom",
        path: ["queries", queryIndex, "executionScope", "repositoryId"],
        message: "A query cannot cross repositories.",
      });
    }
    if (!uniqueArray(query.relationIds)) {
      context.addIssue({
        code: "custom",
        path: ["queries", queryIndex, "relationIds"],
        message: "Query relation IDs must be unique.",
      });
    }

    const executableRelations = query.relationIds.flatMap((relationId, relationIndex) => {
      const relation = relations.get(relationId);
      if (!relation) {
        context.addIssue({
          code: "custom",
          path: ["queries", queryIndex, "relationIds", relationIndex],
          message: "Query relation does not exist.",
        });
        return [];
      }
      if (relation.provenance === "suggested") {
        context.addIssue({
          code: "custom",
          path: ["queries", queryIndex, "relationIds", relationIndex],
          message: "Suggested relations must be confirmed before querying.",
        });
      }
      if (!query.sourceIds.includes(relation.fromSourceId)
        || !query.sourceIds.includes(relation.toSourceId)) {
        context.addIssue({
          code: "custom",
          path: ["queries", queryIndex, "relationIds", relationIndex],
          message: "Query relations must only connect query sources.",
        });
      }
      return [relation];
    });

    if (query.sourceIds.length > 1) {
      const reachable = new Set([query.sourceIds[0]]);
      let changed = true;
      while (changed) {
        changed = false;
        for (const relation of executableRelations) {
          if (reachable.has(relation.fromSourceId) && !reachable.has(relation.toSourceId)) {
            reachable.add(relation.toSourceId);
            changed = true;
          }
          if (reachable.has(relation.toSourceId) && !reachable.has(relation.fromSourceId)) {
            reachable.add(relation.fromSourceId);
            changed = true;
          }
        }
      }
      if (query.sourceIds.some((sourceId) => !reachable.has(sourceId))) {
        context.addIssue({
          code: "custom",
          path: ["queries", queryIndex, "relationIds"],
          message: "Multi-source queries require confirmed connected relations.",
        });
      }
    }

    const checkFieldReference = (
      reference: { sourceId: string; fieldKey: string },
      path: (string | number)[],
      capability?: "filterable" | "sortable",
    ) => {
      if (!query.sourceIds.includes(reference.sourceId)) {
        context.addIssue({ code: "custom", path, message: "Field source is not part of the query." });
        return;
      }
      const field = sources.get(reference.sourceId)?.fields.find((item) => item.key === reference.fieldKey);
      if (!field) {
        context.addIssue({ code: "custom", path, message: "Referenced field does not exist." });
      } else if (capability && field[capability] !== true) {
        context.addIssue({ code: "custom", path, message: `Field is not ${capability}.` });
      }
    };
    query.select.forEach((field, fieldIndex) => {
      checkFieldReference(field, ["queries", queryIndex, "select", fieldIndex]);
    });
    query.filters.forEach((field, fieldIndex) => {
      checkFieldReference(field, ["queries", queryIndex, "filters", fieldIndex], "filterable");
    });
    query.sort.forEach((field, fieldIndex) => {
      checkFieldReference(field, ["queries", queryIndex, "sort", fieldIndex], "sortable");
    });

    const selectAliases = query.select.map((selection) => (
      selection.alias ?? `${selection.sourceId}__${selection.fieldKey}`
    ));
    if (!uniqueArray(selectAliases)) {
      context.addIssue({
        code: "custom",
        path: ["queries", queryIndex, "select"],
        message: "Query output aliases must be unique.",
      });
    }
    if (!uniqueArray(query.pagination.allowedPageSizes)
      || !query.pagination.allowedPageSizes.includes(query.pagination.defaultPageSize)) {
      context.addIssue({
        code: "custom",
        path: ["queries", queryIndex, "pagination"],
        message: "Default page size must be one of the unique allowed sizes.",
      });
    }
    if (query.pagination.defaultPageSize > pageSpec.safety.maxRowsPerQuery
      || query.pagination.allowedPageSizes.some((size) => size > pageSpec.safety.maxRowsPerQuery)) {
      context.addIssue({
        code: "custom",
        path: ["queries", queryIndex, "pagination"],
        message: "Query page sizes cannot exceed the PageSpec safety limit.",
      });
    }
  });

  pageSpec.components.forEach((component, componentIndex) => {
    const componentQuery = component.queryId ? queries.get(component.queryId) : undefined;
    if (component.queryId && !componentQuery) {
      context.addIssue({
        code: "custom",
        path: ["components", componentIndex, "queryId"],
        message: "Component query does not exist.",
      });
    }
    const source = component.sourceId ? sources.get(component.sourceId) : undefined;
    if (component.sourceId && !source) {
      context.addIssue({
        code: "custom",
        path: ["components", componentIndex, "sourceId"],
        message: "Component source does not exist.",
      });
    }
    if (componentQuery && component.sourceId && !componentQuery.sourceIds.includes(component.sourceId)) {
      context.addIssue({
        code: "custom",
        path: ["components", componentIndex, "sourceId"],
        message: "Component source must belong to its referenced query.",
      });
    }
    component.fieldKeys?.forEach((fieldKey, fieldIndex) => {
      if (!fieldExists(source, fieldKey)) {
        context.addIssue({
          code: "custom",
          path: ["components", componentIndex, "fieldKeys", fieldIndex],
          message: "Component field does not exist.",
        });
      } else if (
        componentQuery
        && component.sourceId
        && !componentQuery.select.some((selection) => (
          selection.sourceId === component.sourceId && selection.fieldKey === fieldKey
        ))
      ) {
        context.addIssue({
          code: "custom",
          path: ["components", componentIndex, "fieldKeys", fieldIndex],
          message: "Component field must be selected by its referenced query.",
        });
      }
    });
    const fieldConfigIds = component.fieldConfigs?.map((field) => (
      `${field.sourceId}:${field.fieldKey}`
    )) ?? [];
    if (!uniqueArray(fieldConfigIds)) {
      context.addIssue({
        code: "custom",
        path: ["components", componentIndex, "fieldConfigs"],
        message: "Component field configurations must be unique.",
      });
    }
    component.fieldConfigs?.forEach((fieldConfig, fieldConfigIndex) => {
      const path = ["components", componentIndex, "fieldConfigs", fieldConfigIndex] as Array<string | number>;
      const source = sources.get(fieldConfig.sourceId);
      const field = source?.fields.find((item) => item.key === fieldConfig.fieldKey);
      if (!source || !field) {
        context.addIssue({ code: "custom", path, message: "Configured component field does not exist." });
        return;
      }
      if (component.sourceId && component.sourceId !== fieldConfig.sourceId) {
        context.addIssue({ code: "custom", path, message: "Configured field must belong to the component source." });
      }
      if (componentQuery && !componentQuery.sourceIds.includes(fieldConfig.sourceId)) {
        context.addIssue({ code: "custom", path, message: "Configured field must belong to the component query." });
      }
      if (fieldConfig.form && componentQuery && !componentQuery.select.some((selection) => (
        selection.sourceId === fieldConfig.sourceId && selection.fieldKey === fieldConfig.fieldKey
      ))) {
        context.addIssue({ code: "custom", path: [...path, "form"], message: "Form fields must be selected by the component query." });
      }
      if (fieldConfig.filter) {
        const queryFilter = componentQuery?.filters.find((filter) => (
          filter.sourceId === fieldConfig.sourceId && filter.fieldKey === fieldConfig.fieldKey
        ));
        if (!queryFilter) {
          context.addIssue({ code: "custom", path: [...path, "filter"], message: "Filter presentation requires a matching query filter." });
        } else if (["date-range", "number-range"].includes(fieldConfig.filter.control)
          && queryFilter.operator !== "between") {
          context.addIssue({ code: "custom", path: [...path, "filter", "control"], message: "Range controls require the between operator." });
        }
      }
    });
    component.childComponentIds?.forEach((childId, childIndex) => {
      if (!components.has(childId) || childId === component.id) {
        context.addIssue({
          code: "custom",
          path: ["components", componentIndex, "childComponentIds", childIndex],
          message: "Child component reference is invalid.",
        });
      }
    });
    component.slots?.forEach((slot, slotIndex) => {
      if (!uniqueArray(slot.componentIds)) {
        context.addIssue({
          code: "custom",
          path: ["components", componentIndex, "slots", slotIndex, "componentIds"],
          message: "Slot component IDs must be unique.",
        });
      }
      slot.componentIds.forEach((childId, childIndex) => {
        if (!components.has(childId) || childId === component.id) {
          context.addIssue({
            code: "custom",
            path: ["components", componentIndex, "slots", slotIndex, "componentIds", childIndex],
            message: "Slot component reference is invalid.",
          });
        }
      });
    });
    if (component.slots && !uniqueArray(component.slots.map((slot) => slot.name))) {
      context.addIssue({
        code: "custom",
        path: ["components", componentIndex, "slots"],
        message: "Component slot names must be unique.",
      });
    }
    component.events?.forEach((event, eventIndex) => {
      if (!actions.has(event.actionId)) {
        context.addIssue({
          code: "custom",
          path: ["components", componentIndex, "events", eventIndex, "actionId"],
          message: "Component event action does not exist.",
        });
      }
    });
    if (component.events && !uniqueArray(component.events.map((event) => event.name))) {
      context.addIssue({
        code: "custom",
        path: ["components", componentIndex, "events"],
        message: "Component event names must be unique.",
      });
    }
  });

  const childIds = (component: z.infer<typeof pageComponentSpecSchema>) => [
    ...(component.childComponentIds ?? []),
    ...(component.slots ?? []).flatMap((slot) => slot.componentIds),
  ];
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (componentId: string) => {
    if (visiting.has(componentId)) {
      context.addIssue({ code: "custom", path: ["components"], message: "Component nesting cannot contain a cycle." });
      return;
    }
    if (visited.has(componentId)) return;
    const component = components.get(componentId);
    if (!component) return;
    visiting.add(componentId);
    childIds(component).forEach(visit);
    visiting.delete(componentId);
    visited.add(componentId);
  };
  pageSpec.components.forEach((component) => visit(component.id));

  pageSpec.layout.sections.forEach((section, sectionIndex) => {
    if (!uniqueArray(section.componentIds)) {
      context.addIssue({
        code: "custom",
        path: ["layout", "sections", sectionIndex, "componentIds"],
        message: "Section component IDs must be unique.",
      });
    }
    section.componentIds.forEach((componentId, componentIndex) => {
      if (!components.has(componentId)) {
        context.addIssue({
          code: "custom",
          path: ["layout", "sections", sectionIndex, "componentIds", componentIndex],
          message: "Layout component does not exist.",
        });
      }
    });
  });

  pageSpec.actions.forEach((action, actionIndex) => {
    const mutation = action.kind === "create" || action.kind === "edit" || action.kind === "delete";
    const expectedExecution = mutation ? "local-only" : "read-only";
    if (action.execution !== expectedExecution) {
      context.addIssue({
        code: "custom",
        path: ["actions", actionIndex, "execution"],
        message: `${action.kind} actions must use ${expectedExecution} execution.`,
      });
    }
    if (action.targetComponentId && !components.has(action.targetComponentId)) {
      context.addIssue({
        code: "custom",
        path: ["actions", actionIndex, "targetComponentId"],
        message: "Action target component does not exist.",
      });
    }
  });
});

const relativeSkillPathSchema = z.string().trim().min(1).max(500).superRefine((value, context) => {
  if (
    value.startsWith("/")
    || value.includes("\\")
    || value.includes("?")
    || value.includes("#")
    || value.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    context.addIssue({ code: "custom", message: "Skill path must be a safe relative path." });
  }
});

const exactQueryPathSchema = z.string().trim().min(1).max(500).superRefine((value, context) => {
  if (
    !value.startsWith("/")
    || value.startsWith("//")
    || value.includes("\\")
    || value.includes("*")
    || value.includes("?")
    || value.includes("#")
    || value.split("/").some((part) => part === "." || part === "..")
  ) {
    context.addIssue({ code: "custom", message: "Query preview path must be an exact same-origin path." });
  }
});

export const runtimeManifestSchema = z.object({
  schemaVersion: z.literal(1),
  protocolVersion: z.literal(BACKEND_DEMO_PROTOCOL),
  backendProjectId: identifierSchema,
  displayName: z.string().trim().min(1).max(160),
  runtimeId: identifierSchema,
  demoUrl: z.url(),
  queryPreviewPath: exactQueryPathSchema,
  authentication: z.object({
    mode: z.literal("woo-sso-ticket"),
    exchangePath: exactQueryPathSchema,
  }).strict().optional(),
  skill: z.object({
    path: relativeSkillPathSchema,
    sha256: sha256Schema,
  }).strict(),
  capabilities: z.object({
    pageTypes: z.array(z.enum(["crud", "custom"])).min(1).max(2),
    components: z.array(identifierSchema).min(1).max(100),
    sameRepositoryJoin: z.boolean(),
    crossRepositoryJoin: z.boolean(),
    supportedJoinTypes: z.array(z.enum(["inner", "left"])).max(2),
  }).strict(),
}).strict().superRefine((manifest, context) => {
  if (!uniqueArray(manifest.capabilities.pageTypes)) {
    context.addIssue({
      code: "custom",
      path: ["capabilities", "pageTypes"],
      message: "Page type capabilities must be unique.",
    });
  }
  if (!uniqueArray(manifest.capabilities.components)) {
    context.addIssue({
      code: "custom",
      path: ["capabilities", "components"],
      message: "Component capabilities must be unique.",
    });
  }
  if (!uniqueArray(manifest.capabilities.supportedJoinTypes)) {
    context.addIssue({
      code: "custom",
      path: ["capabilities", "supportedJoinTypes"],
      message: "Join type capabilities must be unique.",
    });
  }
});

const previewScalarSchema = z.union([z.string(), z.number().finite(), z.boolean(), z.null()]);
const previewInputValueSchema = z.union([
  previewScalarSchema,
  z.array(previewScalarSchema).max(200),
]);

export const previewQueryRequestSchema = z.object({
  protocolVersion: z.literal(BACKEND_DEMO_PROTOCOL),
  pageSpecId: identifierSchema,
  revision: z.number().int().min(1),
  wooMetadataProjectId: identifierSchema,
  dataset: backendPageSpecBaseSchema.shape.dataset,
  query: previewQuerySpecSchema,
  inputs: z.record(identifierSchema, previewInputValueSchema),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(BACKEND_DEMO_MAX_QUERY_ROWS),
}).strict().superRefine((request, context) => {
  if (!request.query.pagination.allowedPageSizes.includes(request.pageSize)) {
    context.addIssue({
      code: "custom",
      path: ["pageSize"],
      message: "Preview page size must be declared by the query.",
    });
  }
  const inputKeys = new Set(Object.keys(request.inputs));
  request.query.filters.forEach((filter, index) => {
    if (!inputKeys.has(filter.inputKey)) {
      context.addIssue({
        code: "custom",
        path: ["inputs", filter.inputKey],
        message: `Missing input for query filter ${index}.`,
      });
    }
  });
});

export const previewQueryResultSchema = z.object({
  queryId: identifierSchema,
  queryRevision: z.string().trim().min(1).max(160),
  columns: z.array(z.object({
    sourceId: identifierSchema,
    fieldKey: z.string().trim().min(1).max(160),
    alias: identifierSchema,
    dataType: z.string().trim().min(1).max(80),
  }).strict()).max(500),
  rows: z.array(z.record(z.string(), previewScalarSchema)).max(BACKEND_DEMO_MAX_QUERY_ROWS),
  page: z.number().int().min(1),
  pageSize: z.number().int().min(1).max(BACKEND_DEMO_MAX_QUERY_ROWS),
  totalCount: z.number().int().min(0).nullable(),
  hasMore: z.boolean(),
  truncated: z.boolean(),
}).strict();

export type BackendPageSpec = z.infer<typeof backendPageSpecSchema>;
export type BackendRuntimeManifest = z.infer<typeof runtimeManifestSchema>;

export function createProtocolOnlyBackendRuntimeManifest(
  backendProjectId: string,
): BackendRuntimeManifest {
  return runtimeManifestSchema.parse({
    schemaVersion: 1,
    protocolVersion: BACKEND_DEMO_PROTOCOL,
    backendProjectId,
    displayName: `${backendProjectId} protocol-only`,
    runtimeId: "protocol-only",
    demoUrl: "http://localhost/",
    queryPreviewPath: "/api/techcc/backend-demo/query",
    skill: {
      path: "techcc/backend-demo/skill",
      sha256: "0".repeat(64),
    },
    capabilities: {
      pageTypes: ["crud", "custom"],
      components: ["table"],
      sameRepositoryJoin: false,
      crossRepositoryJoin: false,
      supportedJoinTypes: [],
    },
  });
}
export type PreviewQuerySpec = z.infer<typeof previewQuerySpecSchema>;
export type PreviewQueryRequest = z.infer<typeof previewQueryRequestSchema>;
export type PreviewQueryResult = z.infer<typeof previewQueryResultSchema>;

function previewSelectionAlias(selection: PreviewQuerySpec["select"][number]): string {
  return selection.alias ?? `${selection.sourceId}__${selection.fieldKey}`;
}

export function assertPreviewQueryResultMatchesQuery(
  result: PreviewQueryResult,
  query: PreviewQuerySpec,
): void {
  if (result.queryId !== query.id) {
    throw new Error("Preview result query ID does not match the query contract.");
  }
  if (!query.pagination.allowedPageSizes.includes(result.pageSize)) {
    throw new Error("Preview result page size is not allowed by the query contract.");
  }

  const expectedColumns = query.select.map((selection) => ({
    sourceId: selection.sourceId,
    fieldKey: selection.fieldKey,
    alias: previewSelectionAlias(selection),
  }));
  const resultAliases = result.columns.map((column) => column.alias);
  if (!uniqueArray(resultAliases)) {
    throw new Error("Preview result column aliases must be unique.");
  }
  if (
    result.columns.length !== expectedColumns.length
    || result.columns.some((column, index) => {
      const expected = expectedColumns[index];
      return !expected
        || column.sourceId !== expected.sourceId
        || column.fieldKey !== expected.fieldKey
        || column.alias !== expected.alias;
    })
  ) {
    throw new Error("Preview result columns do not match the selected query fields.");
  }

  const expectedAliases = new Set(expectedColumns.map((column) => column.alias));
  for (const row of result.rows) {
    const rowFields = Object.keys(row);
    if (
      rowFields.length !== expectedAliases.size
      || rowFields.some((field) => !expectedAliases.has(field))
    ) {
      throw new Error("Preview result row fields do not match the declared columns.");
    }
  }
}

export function assertBackendPageSpecCompatibleWithRuntime(
  pageSpec: BackendPageSpec,
  manifest: BackendRuntimeManifest,
): void {
  if (pageSpec.project.backendProjectId !== manifest.backendProjectId) {
    throw new Error("Backend project does not match the runtime manifest.");
  }
  if (pageSpec.project.runtimeId !== manifest.runtimeId) {
    throw new Error("Runtime ID does not match the runtime manifest.");
  }
  if (pageSpec.project.runtimeProtocol !== manifest.protocolVersion) {
    throw new Error("Runtime protocol does not match the runtime manifest.");
  }
  if (!manifest.capabilities.pageTypes.includes(pageSpec.pageType)) {
    throw new Error(`Page type "${pageSpec.pageType}" is not declared by the runtime.`);
  }
  for (const component of pageSpec.components) {
    if (!manifest.capabilities.components.includes(component.kind)) {
      throw new Error(`Page component "${component.kind}" is not declared by the runtime.`);
    }
  }
  for (const relation of pageSpec.dataset.relations) {
    if (!manifest.capabilities.supportedJoinTypes.includes(relation.joinType)) {
      throw new Error(`Join type "${relation.joinType}" is not declared by the runtime.`);
    }
  }
  if (!manifest.capabilities.sameRepositoryJoin
    && pageSpec.queries.some((query) => query.sourceIds.length > 1)) {
    throw new Error("The runtime does not support same-repository joins.");
  }
}

export type BackendPageSpecDatasetIdentity = {
  datasetId: string;
  datasetUpdatedAt: string;
  datasetHash: string;
};

function canonicalizeJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeJson);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, canonicalizeJson(entry)]),
  );
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createBackendPageSpecDatasetSnapshot(
  dataset: BackendDataset,
): Promise<BackendPageSpec["dataset"]> {
  const datasetHash = await sha256Hex(JSON.stringify(canonicalizeJson(dataset)));
  return {
    datasetId: dataset.id,
    datasetSchemaVersion: 2,
    datasetUpdatedAt: dataset.updatedAt,
    datasetHash,
    primarySourceId: dataset.primarySourceId,
    sources: dataset.sources,
    relations: dataset.relations.map((relation) => ({
      ...relation,
      provenance: "suggested" as const,
    })),
  };
}

export async function createBackendPageSpecTemplate(
  dataset: BackendDataset,
  manifest: BackendRuntimeManifest,
): Promise<BackendPageSpec> {
  const source = dataset.sources.find((candidate) => candidate.id === dataset.primarySourceId)
    ?? dataset.sources[0];
  if (!source) throw new Error("Backend dataset requires a primary source.");
  const usesConfigurationTemplate = manifest.capabilities.components.includes("configuration-template");
  if (!usesConfigurationTemplate && !manifest.capabilities.components.includes("table")) {
    throw new Error("Backend Demo runtime must support configuration-template or table.");
  }

  const pageType = dataset.page?.type ?? "crud";
  if (!manifest.capabilities.pageTypes.includes(pageType)) {
    throw new Error(`Backend Demo runtime does not support ${pageType} pages.`);
  }

  const visibleFields = source.fields.filter((field) => field.visible);
  const selectedFields = visibleFields.length > 0 ? visibleFields : source.fields;
  // Query fields may be intentionally hidden from the table, so do not derive
  // them from selectedFields. Their match rule comes from the dataset contract
  // rather than treating every filter as a text contains search.
  const filterFields = source.fields.filter((field) => field.filterable);
  const sortField = dataset.page?.sortField
    ? selectedFields.find((field) => field.key === dataset.page?.sortField && field.sortable)
    : selectedFields.find((field) => field.sortable);
  const queryId = "query-main";
  const tableId = "table-main";
  const componentIds: string[] = [];
  const components: BackendPageSpec["components"] = [];

  if (usesConfigurationTemplate) {
    componentIds.push(tableId);
    components.push({
      id: tableId,
      kind: "configuration-template",
      queryId,
      sourceId: source.id,
      fieldKeys: selectedFields.map((field) => field.key),
      props: {
        showView: dataset.page?.operations.detail !== false,
        showCreate: dataset.page?.operations.create === true,
        showEdit: dataset.page?.operations.update === true,
        showDelete: dataset.page?.operations.remove === true,
        showExport: dataset.page?.operations.export === true,
      },
    });
  } else if (filterFields.length > 0 && manifest.capabilities.components.includes("search-form")) {
    componentIds.push("search-main");
    components.push({
      id: "search-main",
      kind: "search-form",
      queryId,
      sourceId: source.id,
      fieldKeys: filterFields.map((field) => field.key),
    });
  }
  if (!usesConfigurationTemplate) {
    componentIds.push(tableId);
    components.push({
      id: tableId,
      kind: "table",
      queryId,
      sourceId: source.id,
      fieldKeys: selectedFields.map((field) => field.key),
    });
    if (manifest.capabilities.components.includes("pagination")) {
      componentIds.push("pagination-main");
      components.push({ id: "pagination-main", kind: "pagination", queryId });
    }
  }

  const operations = dataset.page?.operations;
  const actions: BackendPageSpec["actions"] = [
    { id: "query-main", kind: "query", execution: "read-only", targetComponentId: tableId },
    { id: "reset-main", kind: "reset", execution: "read-only", targetComponentId: tableId },
  ];
  if (operations?.detail !== false) actions.push({ id: "view-main", kind: "view", execution: "read-only", targetComponentId: tableId });
  if (operations?.create) actions.push({ id: "create-main", kind: "create", execution: "local-only", targetComponentId: tableId });
  if (operations?.update) actions.push({ id: "edit-main", kind: "edit", execution: "local-only", targetComponentId: tableId });
  if (operations?.remove) actions.push({ id: "delete-main", kind: "delete", execution: "local-only", targetComponentId: tableId });
  if (operations?.export) actions.push({ id: "export-main", kind: "export", execution: "read-only", targetComponentId: tableId });

  const timestamp = dataset.updatedAt;
  return backendPageSpecSchema.parse({
    schemaVersion: 1,
    id: `page-${dataset.id}`,
    revision: 1,
    title: dataset.page?.name || dataset.name,
    project: {
      backendProjectId: manifest.backendProjectId,
      wooMetadataProjectId: dataset.projectId,
      runtimeId: manifest.runtimeId,
      runtimeProtocol: BACKEND_DEMO_PROTOCOL,
    },
    pageType,
    dataset: await createBackendPageSpecDatasetSnapshot(dataset),
    queries: [{
      id: queryId,
      executionScope: {
        mode: "single-repository",
        repositoryId: source.repositoryId,
        dataSourceScope: "current-authenticated",
      },
      sourceIds: [source.id],
      relationIds: [],
      select: selectedFields.map((field) => ({ sourceId: source.id, fieldKey: field.key })),
      filters: filterFields.map((field, index) => ({
        sourceId: source.id,
        fieldKey: field.key,
        operator: field.search.match === "fuzzy"
          ? "contains" as const
          : field.search.match === "range"
            ? "between" as const
            : "eq" as const,
        inputKey: `filter-${index + 1}`,
      })),
      sort: sortField ? [{
        sourceId: source.id,
        fieldKey: sortField.key,
        direction: dataset.page?.sortDirection ?? "asc",
      }] : [],
      pagination: { defaultPageSize: 20, allowedPageSizes: [20, 50, 100] },
    }],
    layout: {
      type: "single-column",
      sections: [{ id: "section-main", componentIds }],
    },
    components,
    actions,
    safety: {
      dataAccess: "read-only",
      mutationMode: "local-only",
      maxRowsPerQuery: BACKEND_DEMO_MAX_QUERY_ROWS,
    },
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

export function isBackendPageSpecDatasetStale(
  pageSpec: BackendPageSpec,
  currentDataset: BackendPageSpecDatasetIdentity,
): boolean {
  return pageSpec.dataset.datasetId !== currentDataset.datasetId
    || pageSpec.dataset.datasetUpdatedAt !== currentDataset.datasetUpdatedAt
    || pageSpec.dataset.datasetHash.toLowerCase() !== currentDataset.datasetHash.toLowerCase();
}
