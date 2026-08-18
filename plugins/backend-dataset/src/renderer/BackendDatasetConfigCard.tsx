import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Database,
  Info,
  Link2,
  LoaderCircle,
  Plus,
  Search,
  Table2,
  Trash2,
} from "lucide-react";

import type {
  BackendDataset,
  BackendDatasetField,
  BackendDatasetOverview,
  BackendDatasetPage,
  BackendDatasetRelation,
  DatasetConfigLaunch,
} from "../../../../src/shared/backend-config";
import { resolveBackendDatasetProjectId } from "../../../../src/shared/backend-config";
import type {
  WooMetadataEntity,
  WooMetadataFolder,
  WooMetadataRepository,
} from "../../../../src/electron/libs/mcp-tools/woo/client";
import {
  getModelSelectMenuLayout,
  type ModelSelectMenuLayout,
} from "../../../../src/ui/components/models/model-select-layout.js";
import { PROMPT_FOCUS_EVENT, PROMPT_SUBMIT_EVENT } from "../../../../src/ui/events";
import { useAppStore } from "../../../../src/ui/store/useAppStore";
import { filterBackendEntities } from "./backend-entity-search.js";

type FolderOption = WooMetadataFolder & {
  repositoryId: string;
  repositoryKey: string;
  label: string;
};

type EntityDetailResult = {
  fields: BackendDatasetField[];
};

type SourceDraft = {
  id: string;
  alias: string;
  repositoryId: string;
  repositoryKey: string;
  folderId: string;
  folderKey: string;
  entityId: string;
  entityName: string;
  entityKind: "table" | "view" | "unknown";
  fields: BackendDatasetField[];
  entityOptions: WooMetadataEntity[];
  entityOptionsKey: string;
  detailKey: string;
};

const SEARCH_PRESENTATIONS = [
  { value: "fuzzy:input", label: "输入框 · 模糊搜索（包含）" },
  { value: "exact:input", label: "输入框 · 精确搜索（=）" },
  { value: "exact:select", label: "下拉框 · 精确搜索（=）" },
  { value: "range:date-range", label: "日期范围 · 范围搜索" },
  { value: "range:number-range", label: "数值范围 · 范围搜索" },
] as const;

function searchPresentationValue(field: BackendDatasetField): string {
  return `${field.search.match}:${field.search.control}`;
}

function parseSearchPresentation(value: string): BackendDatasetField["search"] {
  const [match, control] = value.split(":");
  if (match === "fuzzy" && control === "input") return { match, control };
  if (match === "exact" && (control === "input" || control === "select")) return { match, control };
  if (match === "range" && (control === "date-range" || control === "number-range")) return { match, control };
  return { match: "exact", control: "input" };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function invokeBackendDatasetPlugin<T>(channel: string, payload?: unknown): Promise<T> {
  const result = await window.electron.pluginHost.invoke("techcc-backend-dataset", channel, payload);
  if (!result.ok) throw new Error(result.error.message);
  return result.value as T;
}

function flattenFolders(repository: WooMetadataRepository): FolderOption[] {
  const result: FolderOption[] = [];
  const visit = (folder: WooMetadataFolder, parents: string[]) => {
    const path = [...parents, folder.folderKey];
    result.push({
      ...folder,
      repositoryId: repository.id,
      repositoryKey: repository.repoKey,
      label: path.join(" / "),
    });
    folder.children.forEach((child) => visit(child, path));
  };
  repository.folders.forEach((folder) => visit(folder, []));
  return result;
}

function nextAlias(entityName: string, sources: SourceDraft[], currentSourceId: string): string {
  const base = entityName.trim() || "table";
  const used = new Set(sources.filter((source) => source.id !== currentSourceId).map((source) => source.alias));
  if (!used.has(base)) return base;
  let index = 2;
  while (used.has(`${base}_${index}`)) index += 1;
  return `${base}_${index}`;
}

function createSourceDraft(id: string, repositories: WooMetadataRepository[]): SourceDraft {
  const repository = repositories[0];
  const folder = repository ? flattenFolders(repository)[0] : undefined;
  return {
    id,
    alias: id,
    repositoryId: repository?.id ?? "",
    repositoryKey: repository?.repoKey ?? "",
    folderId: folder?.id ?? "",
    folderKey: folder?.folderKey ?? "",
    entityId: "",
    entityName: "",
    entityKind: "unknown",
    fields: [],
    entityOptions: [],
    entityOptionsKey: "",
    detailKey: "",
  };
}

function FieldToggle({ checked, label, onChange }: {
  checked: boolean;
  label: string;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        checked={checked}
        aria-label={label}
        onChange={(event) => onChange(event.target.checked)}
        className="h-4 w-4 rounded border-[#cbd1d8] accent-[#4f6ef7]"
      />
    </label>
  );
}

function entityLabel(entity: WooMetadataEntity): string {
  return entity.displayComment?.trim() || entity.entityName;
}

function entityKindLabel(entity: WooMetadataEntity): string {
  if (entity.entityKind === "table") return "表";
  if (entity.entityKind === "view") return "视图";
  return "其他";
}

function BackendEntitySelect({
  options,
  value,
  disabled = false,
  loading = false,
  onChange,
}: {
  options: WooMetadataEntity[];
  value: string;
  disabled?: boolean;
  loading?: boolean;
  onChange: (value: string) => void;
}) {
  const labelId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuLayout, setMenuLayout] = useState<ModelSelectMenuLayout | null>(null);
  const selectedEntity = options.find((entity) => entity.id === value);
  const filteredOptions = useMemo(() => filterBackendEntities(options, query), [options, query]);
  const safeActiveIndex = filteredOptions.length > 0
    ? Math.min(activeIndex, filteredOptions.length - 1)
    : -1;

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  useEffect(() => {
    if (!open || disabled) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!containerRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        closeMenu();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu(true);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [closeMenu, disabled, open]);

  useLayoutEffect(() => {
    if (!open || disabled) return;

    const updateMenuLayout = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      setMenuLayout(getModelSelectMenuLayout(
        trigger.getBoundingClientRect(),
        window.innerWidth,
        window.innerHeight,
        "bottom",
        false,
      ));
    };

    updateMenuLayout();
    window.addEventListener("resize", updateMenuLayout, { passive: true });
    window.addEventListener("scroll", updateMenuLayout, { capture: true, passive: true });
    return () => {
      window.removeEventListener("resize", updateMenuLayout);
      window.removeEventListener("scroll", updateMenuLayout, true);
    };
  }, [disabled, open]);

  useEffect(() => {
    menuRef.current
      ?.querySelector<HTMLElement>('[data-active="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [safeActiveIndex]);

  const selectEntity = (entity: WooMetadataEntity) => {
    onChange(entity.id);
    closeMenu(true);
  };

  const moveActiveOption = (nextIndex: number) => {
    if (filteredOptions.length === 0) return;
    setActiveIndex(Math.min(Math.max(nextIndex, 0), filteredOptions.length - 1));
  };

  const openMenu = () => {
    const selectedIndex = filteredOptions.findIndex((entity) => entity.id === value);
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
    window.requestAnimationFrame(() => searchRef.current?.focus());
  };

  return (
    <div ref={containerRef} className="min-w-0">
      <span id={labelId} className="mb-1 block text-[11px] font-semibold text-[#5c6570]">
        表或视图
      </span>
      <button
        ref={triggerRef}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open && !disabled}
        aria-controls={open && !disabled ? listboxId : undefined}
        aria-labelledby={labelId}
        disabled={disabled}
        title={selectedEntity ? `${entityLabel(selectedEntity)} · ${selectedEntity.entityName}` : undefined}
        onClick={() => open ? closeMenu() : openMenu()}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && !open) {
            event.preventDefault();
            openMenu();
          }
        }}
        className={`flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-lg border bg-white px-2.5 text-left text-xs outline-none transition ${
          open
            ? "border-[#6b7ff5] ring-2 ring-[#6b7ff5]/15"
            : "border-[#cfd5dc] hover:border-[#aab4c0]"
        } disabled:cursor-not-allowed disabled:border-[#dfe3e8] disabled:bg-[#f5f6f8] disabled:text-[#9aa1aa]`}
      >
        <span className={`min-w-0 flex-1 truncate ${selectedEntity ? "text-[#30363d]" : "text-[#8a929c]"}`}>
          {loading ? "正在读取…" : selectedEntity ? entityLabel(selectedEntity) : "请选择"}
        </span>
        {loading
          ? <LoaderCircle className="h-3.5 w-3.5 shrink-0 animate-spin text-[#6b7ff5]" aria-hidden="true" />
          : <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[#818995] transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />}
      </button>

      {open && !disabled && typeof document !== "undefined"
        ? createPortal(
          <div
            ref={menuRef}
            className={`fixed z-[50000] overflow-hidden rounded-2xl border border-[#dfe3e8] bg-white shadow-[0_18px_48px_rgba(24,32,46,0.18)] ${!menuLayout ? "invisible" : ""}`}
            style={menuLayout
              ? {
                  left: menuLayout.left,
                  width: menuLayout.width,
                  ...(menuLayout.direction === "top"
                    ? { bottom: menuLayout.bottom }
                    : { top: menuLayout.top }),
                }
              : undefined}
          >
            <div className="border-b border-[#edf0f2] p-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8a929c]" aria-hidden="true" />
                <input
                  ref={searchRef}
                  autoFocus
                  type="search"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActiveIndex(0);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "ArrowDown") {
                      event.preventDefault();
                      moveActiveOption(safeActiveIndex + 1);
                    } else if (event.key === "ArrowUp") {
                      event.preventDefault();
                      moveActiveOption(safeActiveIndex - 1);
                    } else if (event.key === "Home") {
                      event.preventDefault();
                      moveActiveOption(0);
                    } else if (event.key === "End") {
                      event.preventDefault();
                      moveActiveOption(filteredOptions.length - 1);
                    } else if (event.key === "Enter" && filteredOptions[safeActiveIndex]) {
                      event.preventDefault();
                      selectEntity(filteredOptions[safeActiveIndex]);
                    }
                  }}
                  placeholder="搜索中文名或表名"
                  aria-label="搜索中文名或表名"
                  aria-controls={listboxId}
                  aria-activedescendant={filteredOptions[safeActiveIndex] ? `${listboxId}-option-${safeActiveIndex}` : undefined}
                  className="h-8 w-full rounded-lg border border-[#dfe3e8] bg-[#f7f8fa] pl-8 pr-2.5 text-xs text-[#30363d] outline-none transition placeholder:text-[#9aa1aa] focus:border-[#8c9bf7] focus:bg-white focus:ring-2 focus:ring-[#6b7ff5]/10"
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between px-1 text-[10px] text-[#8a929c]">
                <span>{query ? "搜索结果" : "当前文件夹"}</span>
                <span>{filteredOptions.length} 项</span>
              </div>
            </div>
            <div id={listboxId} role="listbox" aria-labelledby={labelId} className="max-h-64 overflow-y-auto p-1.5">
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-8 text-center text-xs text-[#8a929c]">没有匹配的表或视图</div>
              ) : filteredOptions.map((entity, index) => {
                const selected = entity.id === value;
                const active = index === safeActiveIndex;
                const label = entityLabel(entity);
                const showTechnicalName = label !== entity.entityName;
                return (
                  <button
                    key={entity.id}
                    id={`${listboxId}-option-${index}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-active={active}
                    title={`${label} · ${entity.entityName}`}
                    onPointerMove={() => setActiveIndex(index)}
                    onClick={() => selectEntity(entity)}
                    className={`flex min-h-11 w-full min-w-0 items-center gap-2 rounded-xl px-3 py-2 text-left transition-colors ${
                      selected
                        ? "bg-[#eef1ff] text-[#4f6ef7]"
                        : active
                          ? "bg-[#f5f7fb] text-[#252b33]"
                          : "text-[#30363d] hover:bg-[#f5f7fb]"
                    }`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-medium">{label}</span>
                      {showTechnicalName && (
                        <span className={`mt-0.5 block truncate font-mono text-[10px] ${selected ? "text-[#6b7ff5]" : "text-[#8a929c]"}`}>
                          {entity.entityName}
                        </span>
                      )}
                    </span>
                    <span className={`shrink-0 rounded-md px-1.5 py-0.5 text-[9px] font-semibold ${
                      selected ? "bg-white/70 text-[#4f6ef7]" : "bg-[#f0f2f5] text-[#747d88]"
                    }`}>
                      {entityKindLabel(entity)}
                    </span>
                    {selected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )
        : null}
    </div>
  );
}

const appendPluginPrompt = (text: string) => {
  const { prompt, setPrompt } = useAppStore.getState();
  setPrompt(prompt.trim() ? `${prompt.trim()}\n\n${text.trim()}` : text.trim());
  window.dispatchEvent(new CustomEvent(PROMPT_FOCUS_EVENT));
  window.setTimeout(() => {
    const submit = () => window.dispatchEvent(new CustomEvent(PROMPT_SUBMIT_EVENT));
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(submit);
      return;
    }
    submit();
  }, 0);
};

const submitConfirmedDataset = async (dataset: BackendDataset, requestId: string) => {
  const result = await window.electron.pluginHost.invoke("techcc-backend-dataset", "workflow:confirm", {
    dataset,
    requestId,
  });
  if (!result.ok) throw new Error(result.error.message);
  const prompt = (result.value as { prompt?: unknown }).prompt;
  if (typeof prompt !== "string" || !prompt.trim()) throw new Error("Backend dataset plugin returned an empty prompt.");
  appendPluginPrompt(prompt);
};

export function BackendDatasetConfigCard({
  launch,
}: {
  launch: DatasetConfigLaunch;
}) {
  const sourceSequence = useRef(1);
  const relationSequence = useRef(1);
  const [overview, setOverview] = useState<BackendDatasetOverview | null>(null);
  const [projectId, setProjectId] = useState(launch.projectId ?? "");
  const [repositories, setRepositories] = useState<WooMetadataRepository[]>([]);
  const [sources, setSources] = useState<SourceDraft[]>([]);
  const [activeSourceId, setActiveSourceId] = useState("");
  const [primarySourceId, setPrimarySourceId] = useState("");
  const [relations, setRelations] = useState<BackendDatasetRelation[]>([]);
  const [step, setStep] = useState<"dataset" | "page">("dataset");
  const [page, setPage] = useState<BackendDatasetPage>({
    type: "crud",
    name: "",
    sortDirection: "asc",
    operations: { detail: true, create: true, update: true, remove: true, export: true },
  });
  const [busy, setBusy] = useState<"overview" | "repositories" | "entities" | "detail" | "save" | null>("overview");
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<BackendDataset | null>(null);
  const [cancelled, setCancelled] = useState(false);

  const projects = overview?.projects ?? [];
  const selectedProject = projects.find((project) => project.id === projectId);
  const activeSource = sources.find((source) => source.id === activeSourceId);
  const selectedRepository = repositories.find((repository) => repository.id === activeSource?.repositoryId);
  const folderOptions = useMemo(
    () => selectedRepository ? flattenFolders(selectedRepository) : [],
    [selectedRepository],
  );
  const sourceConfigurationComplete = sources.length > 0 && sources.every((source) => (
    source.repositoryId
    && source.folderId
    && source.entityId
    && source.fields.length > 0
  ));
  const canConfirm = Boolean(selectedProject && sourceConfigurationComplete && primarySourceId);
  const primarySource = sources.find((source) => source.id === primarySourceId);
  const pageFields = primarySource?.fields ?? [];
  const canConfirmPage = Boolean(canConfirm && page.name.trim());

  const patchSource = (sourceId: string, patch: Partial<SourceDraft>) => {
    setSources((current) => current.map((source) => source.id === sourceId ? { ...source, ...patch } : source));
  };

  useEffect(() => {
    let disposed = false;
    void invokeBackendDatasetPlugin<BackendDatasetOverview>("backend-dataset:overview")
      .then((nextOverview) => {
        if (disposed) return;
        setOverview(nextOverview);
        setProjectId(resolveBackendDatasetProjectId(nextOverview.projects, launch.projectId));
      })
      .catch((reason: unknown) => !disposed && setError(errorMessage(reason)))
      .finally(() => !disposed && setBusy(null));
    return () => { disposed = true; };
  }, [launch.projectId]);

  useEffect(() => {
    if (!overview || !projectId) {
      setRepositories([]);
      setSources([]);
      setActiveSourceId("");
      setPrimarySourceId("");
      return;
    }
    let disposed = false;
    setBusy("repositories");
    setError(null);
    void invokeBackendDatasetPlugin<WooMetadataRepository[]>("backend-dataset:list-repositories", { projectId })
      .then((items) => {
        if (disposed) return;
        sourceSequence.current = 2;
        relationSequence.current = 1;
        const firstSource = createSourceDraft("source-1", items);
        setRepositories(items);
        setSources([firstSource]);
        setActiveSourceId(firstSource.id);
        setPrimarySourceId(firstSource.id);
        setRelations([]);
        if (items.length === 0) {
          setError("当前 Woo 项目未返回可用的数据仓库。请在 Woo 为该项目配置元数据仓库及访问权限。");
        }
      })
      .catch((reason: unknown) => !disposed && setError(errorMessage(reason)))
      .finally(() => !disposed && setBusy(null));
    return () => { disposed = true; };
  }, [overview, projectId]);

  useEffect(() => {
    if (!projectId || !activeSource?.folderId) return;
    const optionsKey = `${projectId}:${activeSource.folderId}`;
    if (activeSource.entityOptionsKey === optionsKey) return;
    let disposed = false;
    const sourceId = activeSource.id;
    const folderId = activeSource.folderId;
    setBusy("entities");
    setError(null);
    void invokeBackendDatasetPlugin<WooMetadataEntity[]>("backend-dataset:list-entities", { projectId, folderId })
      .then((items) => {
        if (disposed) return;
        setSources((current) => current.map((source) => {
          if (source.id !== sourceId || source.folderId !== folderId) return source;
          const entity = items.find((item) => item.id === source.entityId) ?? items[0];
          const entityChanged = entity?.id !== source.entityId;
          return {
            ...source,
            entityOptions: items,
            entityOptionsKey: optionsKey,
            entityId: entity?.id ?? "",
            entityName: entity?.entityName ?? "",
            entityKind: entity?.entityKind ?? "unknown",
            alias: entity ? nextAlias(entity.entityName, current, source.id) : source.alias,
            fields: entityChanged ? [] : source.fields,
            detailKey: entityChanged ? "" : source.detailKey,
          };
        }));
      })
      .catch((reason: unknown) => !disposed && setError(errorMessage(reason)))
      .finally(() => !disposed && setBusy(null));
    return () => { disposed = true; };
  }, [activeSource?.entityOptionsKey, activeSource?.folderId, activeSource?.id, projectId]);

  useEffect(() => {
    if (!projectId || !activeSource?.entityId) return;
    const detailKey = `${projectId}:${activeSource.entityId}`;
    if (activeSource.detailKey === detailKey) return;
    let disposed = false;
    const sourceId = activeSource.id;
    const entityId = activeSource.entityId;
    setBusy("detail");
    setError(null);
    void invokeBackendDatasetPlugin<EntityDetailResult>("backend-dataset:entity-detail", { projectId, entityId })
      .then((result) => {
        if (disposed) return;
        setSources((current) => current.map((source) => (
          source.id === sourceId && source.entityId === entityId
            ? { ...source, fields: result.fields, detailKey }
            : source
        )));
      })
      .catch((reason: unknown) => !disposed && setError(errorMessage(reason)))
      .finally(() => !disposed && setBusy(null));
    return () => { disposed = true; };
  }, [activeSource?.detailKey, activeSource?.entityId, activeSource?.id, projectId]);

  const changeProject = (nextProjectId: string) => {
    setProjectId(nextProjectId);
    setRepositories([]);
    setSources([]);
    setActiveSourceId("");
    setPrimarySourceId("");
    setRelations([]);
    setError(null);
  };

  const changeRepository = (nextRepositoryId: string) => {
    if (!activeSource) return;
    const repository = repositories.find((item) => item.id === nextRepositoryId);
    const folder = repository ? flattenFolders(repository)[0] : undefined;
    setRelations((current) => current.filter((relation) => (
      relation.fromSourceId !== activeSource.id && relation.toSourceId !== activeSource.id
    )));
    patchSource(activeSource.id, {
      repositoryId: repository?.id ?? "",
      repositoryKey: repository?.repoKey ?? "",
      folderId: folder?.id ?? "",
      folderKey: folder?.folderKey ?? "",
      entityId: "",
      entityName: "",
      entityKind: "unknown",
      fields: [],
      entityOptions: [],
      entityOptionsKey: "",
      detailKey: "",
    });
  };

  const changeFolder = (nextFolderId: string) => {
    if (!activeSource) return;
    const folder = folderOptions.find((item) => item.id === nextFolderId);
    setRelations((current) => current.filter((relation) => (
      relation.fromSourceId !== activeSource.id && relation.toSourceId !== activeSource.id
    )));
    patchSource(activeSource.id, {
      folderId: folder?.id ?? "",
      folderKey: folder?.folderKey ?? "",
      entityId: "",
      entityName: "",
      entityKind: "unknown",
      fields: [],
      entityOptions: [],
      entityOptionsKey: "",
      detailKey: "",
    });
  };

  const changeEntity = (nextEntityId: string) => {
    if (!activeSource) return;
    const entity = activeSource.entityOptions.find((item) => item.id === nextEntityId);
    setRelations((current) => current.filter((relation) => (
      relation.fromSourceId !== activeSource.id && relation.toSourceId !== activeSource.id
    )));
    patchSource(activeSource.id, {
      entityId: entity?.id ?? "",
      entityName: entity?.entityName ?? "",
      entityKind: entity?.entityKind ?? "unknown",
      alias: entity ? nextAlias(entity.entityName, sources, activeSource.id) : activeSource.alias,
      fields: [],
      detailKey: "",
    });
  };

  const updateField = (index: number, patch: Partial<BackendDatasetField>) => {
    if (!activeSource) return;
    updateSourceField(activeSource.id, activeSource.fields[index]?.key ?? "", patch);
  };

  const updateFieldValueMapping = (
    fieldIndex: number,
    mappingIndex: number,
    patch: Partial<BackendDatasetField["valueMappings"][number]>,
  ) => {
    if (!activeSource) return;
    const field = activeSource.fields[fieldIndex];
    if (!field) return;
    updateField(fieldIndex, {
      valueMappings: field.valueMappings.map((mapping, index) => (
        index === mappingIndex ? { ...mapping, ...patch } : mapping
      )),
    });
  };

  const updateSourceField = (sourceId: string, fieldKey: string, patch: Partial<BackendDatasetField>) => {
    setSources((current) => current.map((source) => source.id !== sourceId ? source : {
      ...source,
      fields: source.fields.map((field) => field.key === fieldKey ? { ...field, ...patch } : field),
    }));
  };

  const addSource = () => {
    if (sources.length >= 20) {
      setError("一个数据集最多配置 20 张表。");
      return;
    }
    const source = createSourceDraft(`source-${sourceSequence.current++}`, repositories);
    setSources((current) => [...current, source]);
    setActiveSourceId(source.id);
    setError(null);
  };

  const removeSource = (sourceId: string) => {
    if (sources.length === 1) return;
    const remaining = sources.filter((source) => source.id !== sourceId);
    setSources(remaining);
    setRelations((current) => current.filter((relation) => (
      relation.fromSourceId !== sourceId && relation.toSourceId !== sourceId
    )));
    if (activeSourceId === sourceId) setActiveSourceId(remaining[0]?.id ?? "");
    if (primarySourceId === sourceId) setPrimarySourceId(remaining[0]?.id ?? "");
  };

  const addRelation = () => {
    if (sources.length < 2) return;
    const fromSource = sources.find((source) => source.id === primarySourceId) ?? sources[0];
    const toSource = sources.find((source) => source.id !== fromSource?.id);
    if (!fromSource?.fields[0] || !toSource?.fields[0]) {
      setError("请先完成两张表的字段读取，再添加关联。");
      return;
    }
    setRelations((current) => [...current, {
      id: `relation-${relationSequence.current++}`,
      fromSourceId: fromSource.id,
      fromField: fromSource.fields[0]!.key,
      toSourceId: toSource.id,
      toField: toSource.fields[0]!.key,
      joinType: "left",
    }]);
    setError(null);
  };

  const updateRelation = (relationId: string, patch: Partial<BackendDatasetRelation>) => {
    setRelations((current) => current.map((relation) => {
      if (relation.id !== relationId) return relation;
      const next = { ...relation, ...patch };
      if (patch.fromSourceId) {
        const source = sources.find((item) => item.id === patch.fromSourceId);
        next.fromField = source?.fields[0]?.key ?? "";
        if (next.toSourceId === patch.fromSourceId) {
          const alternative = sources.find((item) => item.id !== patch.fromSourceId);
          next.toSourceId = alternative?.id ?? "";
          next.toField = alternative?.fields[0]?.key ?? "";
        }
      }
      if (patch.toSourceId) {
        const source = sources.find((item) => item.id === patch.toSourceId);
        next.toField = source?.fields[0]?.key ?? "";
      }
      return next;
    }));
  };

  const continueToPageConfiguration = () => {
    if (!canConfirm || !primarySource) {
      setError("请至少完成一张数据表及字段配置。");
      return;
    }
    setPage((current) => ({
      ...current,
      name: current.name || `${primarySource.entityName} 管理`,
      sortField: current.sortField && pageFields.some((field) => (
        field.key === current.sortField && field.sortable
      ))
        ? current.sortField
        : undefined,
    }));
    setError(null);
    setStep("page");
  };

  const saveCurrentDataset = async (): Promise<BackendDataset> => {
    if (!selectedProject || !canConfirm) {
      throw new Error("请至少完成一张数据表及字段配置。");
    }
    const primary = sources.find((source) => source.id === primarySourceId) ?? sources[0]!;
    for (const source of sources) {
      for (const field of source.fields) {
        if (!field.valueMappingEnabled) continue;
        if (field.valueMappings.length === 0) {
          throw new Error(`字段“${field.label}”已开启解析，请至少添加一条 Key / Value 映射。`);
        }
        const keys = new Set<string>();
        for (const mapping of field.valueMappings) {
          if (!mapping.key.trim() || !mapping.value.trim()) {
            throw new Error(`字段“${field.label}”的解析 Key 和 Value 都必须填写。`);
          }
          if (keys.has(mapping.key.trim())) {
            throw new Error(`字段“${field.label}”的解析 Key 不能重复：${mapping.key.trim()}。`);
          }
          keys.add(mapping.key.trim());
        }
      }
    }
    const dataset = await invokeBackendDatasetPlugin<BackendDataset>("backend-dataset:save", {
      name: sources.length === 1 ? primary.entityName : `${primary.entityName} 等 ${sources.length} 张表`,
      projectId,
      projectName: selectedProject.name,
      primarySourceId,
      sources: sources.map((source) => ({
        id: source.id,
        alias: source.alias,
        repositoryId: source.repositoryId,
        repositoryKey: source.repositoryKey,
        folderId: source.folderId,
        folderKey: source.folderKey,
        entityId: source.entityId,
        entityName: source.entityName,
        entityKind: source.entityKind,
        fields: source.fields,
      })),
      relations,
      page,
    });
    return dataset;
  };

  const confirm = async () => {
    if (!canConfirmPage) {
      setError("请先填写页面名称并完成页面配置。");
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const dataset = await saveCurrentDataset();
      await submitConfirmedDataset(dataset, launch.requestId);
      setConfirmed(dataset);
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(null);
    }
  };

  if (confirmed) {
    return (
      <section className="mt-3 rounded-[16px] border border-emerald-200 bg-white px-4 py-3" data-techcc-dataset-config={launch.requestId}>
        <div className="flex items-center gap-3">
          <CheckCircle2 className="h-5 w-5 text-emerald-600" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-[#20242a]">数据集已交给 Agent</div>
            <div className="mt-0.5 truncate text-xs text-[#69717c]">
              {confirmed.projectName} · {confirmed.sources.length} 张表 · {confirmed.relations.length} 条关联
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (cancelled) {
    return (
      <section className="mt-3 rounded-[16px] border border-[#dfe3e8] bg-white px-4 py-3" data-techcc-dataset-config={launch.requestId}>
        <div className="flex items-center gap-3">
          <Database className="h-5 w-5 text-[#8a929c]" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-[#353b43]">已取消数据集配置</div>
            <div className="mt-0.5 text-xs text-[#7b838d]">Agent 已收到取消结果，不会使用未确认的配置。</div>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mt-3 overflow-hidden rounded-[16px] border border-[#dfe3e8] bg-white shadow-[0_2px_8px_rgba(30,38,52,0.04)]" data-techcc-dataset-config={launch.requestId}>
      <header className="flex items-center gap-3 border-b border-[#e7eaee] px-4 py-3">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-emerald-50 text-emerald-700"><Database className="h-4 w-4" /></span>
        <div className="min-w-0 flex-1">
          <h3 className="text-[15px] font-semibold text-[#20242a]">{launch.title}</h3>
          <p className="text-[11px] text-[#7a828c]">从 Woo 选择一张或多张表，确认后直接返回当前 Agent</p>
        </div>
        {busy ? <LoaderCircle className="h-4 w-4 animate-spin text-[#667085]" /> : null}
      </header>

      {step === "dataset" ? <>
      <div className="border-b border-[#e7eaee] bg-[#fbfcfd] px-4 py-3">
        <label className="block max-w-[320px]">
          <span className="mb-1 block text-[11px] font-semibold text-[#5c6570]">Woo 项目</span>
          <select value={projectId} onChange={(event) => changeProject(event.target.value)} className="h-9 w-full rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-xs text-[#252a31] outline-none focus:border-[#6b7ff5]">
            <option value="">请选择项目</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
        <div role="status" className="mt-2 text-[11px] text-emerald-700">
          数据仓库、表和字段直接从 Woo 读取；数据集只保存结构，不保存接口地址。
        </div>
      </div>

      <div className="border-b border-[#e7eaee] px-4 py-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="text-xs font-semibold text-[#30363d]">数据表</div>
            <div className="mt-0.5 text-[11px] text-[#818995]">第一张表默认为主表，可以添加多张表独立使用或建立关联。</div>
          </div>
          <button type="button" disabled={!repositories.length || sources.length >= 20} onClick={addSource} className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-[11px] font-semibold text-[#39414b] hover:bg-[#f5f7f9] disabled:opacity-45">
            <Plus className="h-3.5 w-3.5" /> 添加表
          </button>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {sources.map((source, index) => {
            const active = source.id === activeSourceId;
            const primary = source.id === primarySourceId;
            return (
              <div key={source.id} className={`flex shrink-0 items-center overflow-hidden rounded-lg border ${active ? "border-[#6b7ff5] bg-[#f5f6ff]" : "border-[#dfe3e8] bg-white"}`}>
                <button type="button" onClick={() => setActiveSourceId(source.id)} className="inline-flex h-9 items-center gap-1.5 px-2.5 text-xs text-[#30363d]">
                  <Table2 className="h-3.5 w-3.5" />
                  <span className="max-w-[150px] truncate">{source.entityName || `数据表 ${index + 1}`}</span>
                  {primary && <span className="rounded bg-emerald-100 px-1 py-0.5 text-[9px] font-semibold text-emerald-700">主表</span>}
                </button>
                {sources.length > 1 && (
                  <button type="button" aria-label={`删除 ${source.entityName || `数据表 ${index + 1}`}`} onClick={() => removeSource(source.id)} className="grid h-9 w-8 place-items-center border-l border-inherit text-[#8a929c] hover:bg-red-50 hover:text-red-600">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {activeSource && (
        <>
          <div className="border-b border-[#e7eaee] px-4 py-3">
            <div className="grid gap-3 md:grid-cols-3">
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-[#5c6570]">数据仓库</span>
                <select disabled={!projectId || busy === "repositories"} value={activeSource.repositoryId} onChange={(event) => changeRepository(event.target.value)} className="h-9 w-full rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-xs disabled:cursor-wait disabled:bg-[#f5f6f8]">
                  <option value="">{busy === "repositories" ? "正在读取 Woo 数据仓库…" : "请选择"}</option>
                  {repositories.map((repository) => <option key={repository.id} value={repository.id}>{repository.repoKey}</option>)}
                </select>
              </label>
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-[#5c6570]">文件夹</span>
                <select disabled={!activeSource.repositoryId} value={activeSource.folderId} onChange={(event) => changeFolder(event.target.value)} className="h-9 w-full rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-xs disabled:bg-[#f5f6f8]">
                  <option value="">请选择</option>
                  {folderOptions.map((folder) => <option key={folder.id} value={folder.id}>{folder.label}</option>)}
                </select>
              </label>
              <BackendEntitySelect
                options={activeSource.entityOptions}
                value={activeSource.entityId}
                disabled={!activeSource.folderId || busy === "entities"}
                loading={busy === "entities"}
                onChange={changeEntity}
              />
            </div>
            <div className="mt-2 flex items-center justify-between gap-3">
              <span className="text-[11px] text-[#818995]">别名：{activeSource.alias}</span>
              {activeSource.id !== primarySourceId && (
                <button type="button" onClick={() => setPrimarySourceId(activeSource.id)} className="text-[11px] font-semibold text-[#4f6ef7] hover:underline">设为主表</button>
              )}
            </div>
          </div>

          <div className="max-h-[280px] overflow-auto px-4 py-3">
            <div className="mb-2 flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-[#30363d]">当前表字段</span>
                <p className="mt-0.5 text-[11px] text-[#818995]">只勾选需要出现在页面查询区的字段；状态/枚举字段可勾选“解析”，再维护 Key / Value 映射。</p>
              </div>
              <span className="text-[11px] text-[#818995]">{activeSource.fields.length} 个字段</span>
            </div>
            <div className="overflow-hidden rounded-lg border border-[#dfe3e8]">
              <table className="w-full table-fixed text-left text-xs">
                <thead className="bg-[#f7f8fa] text-[11px] font-semibold text-[#59616b]">
                  <tr><th className="w-[34%] px-3 py-2">字段</th><th className="w-[20%] px-3 py-2">类型</th><th className="px-2 py-2 text-center">显示</th><th className="px-2 py-2 text-center">搜索</th><th className="px-2 py-2 text-center">排序</th><th className="px-2 py-2 text-center">解析</th></tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f2] text-[#343a42]">
                  {activeSource.fields.map((field, index) => (
                    <Fragment key={field.key}>
                    <tr className="hover:bg-[#fafbfc]">
                      <td className="truncate px-3 py-2" title={field.label}>{field.label}<span className="ml-1.5 text-[10px] text-[#9097a0]">{field.key}</span></td>
                      <td className="truncate px-3 py-2 font-mono text-[11px] text-[#66707b]">{field.dataType}</td>
                      <td className="px-2 py-2 text-center"><FieldToggle label={`${activeSource.alias}.${field.key} 显示`} checked={field.visible} onChange={(visible) => updateField(index, { visible })} /></td>
                      <td className="px-2 py-2 text-center"><FieldToggle label={`${activeSource.alias}.${field.key} 作为搜索条件`} checked={field.filterable} onChange={(filterable) => updateField(index, {
                        filterable,
                        search: filterable && field.valueMappingEnabled ? { match: "exact", control: "select" } : field.search,
                      })} /></td>
                      <td className="px-2 py-2 text-center"><FieldToggle label={`${activeSource.alias}.${field.key} 排序`} checked={field.sortable} onChange={(sortable) => updateField(index, { sortable })} /></td>
                      <td className="px-2 py-2 text-center"><FieldToggle label={`${activeSource.alias}.${field.key} 解析`} checked={field.valueMappingEnabled} onChange={(valueMappingEnabled) => updateField(index, {
                        valueMappingEnabled,
                        valueMappings: valueMappingEnabled ? field.valueMappings : [],
                        search: valueMappingEnabled && field.filterable ? { match: "exact", control: "select" } : field.search,
                      })} /></td>
                    </tr>
                    {field.valueMappingEnabled && <tr className="bg-[#fafbfc]">
                      <td colSpan={6} className="px-3 pb-3 pt-2">
                        <div className="rounded-md border border-[#d9dde3] bg-white p-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold text-[#59616b]">解析映射（列表显示 Value；搜索下拉展示 Value、提交 Key）</span>
                            <button type="button" onClick={() => updateField(index, { valueMappings: [...field.valueMappings, { key: "", value: "" }] })} className="inline-flex h-7 items-center gap-1 rounded-md border border-[#cfd5dc] px-2 text-[11px] font-semibold text-[#39414b] hover:bg-[#f5f7f9]"><Plus className="h-3.5 w-3.5" />新增</button>
                          </div>
                          <div className="mt-2 space-y-2">
                            {field.valueMappings.map((mapping, mappingIndex) => <div key={`${mappingIndex}:${mapping.key}`} className="items-center" style={{
                              display: "grid",
                              gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) 28px",
                              gap: "0.5rem",
                            }}>
                              <input aria-label={`${field.label} 解析 Key ${mappingIndex + 1}`} value={mapping.key} onChange={(event) => updateFieldValueMapping(index, mappingIndex, { key: event.target.value })} placeholder="Key，例如 1" className="h-8 rounded-md border border-[#cfd5dc] px-2 text-[11px] outline-none focus:border-[#6b7ff5]" />
                              <input aria-label={`${field.label} 解析 Value ${mappingIndex + 1}`} value={mapping.value} onChange={(event) => updateFieldValueMapping(index, mappingIndex, { value: event.target.value })} placeholder="Value，例如 状态A" className="h-8 rounded-md border border-[#cfd5dc] px-2 text-[11px] outline-none focus:border-[#6b7ff5]" />
                              <button type="button" aria-label={`删除 ${field.label} 解析映射 ${mappingIndex + 1}`} onClick={() => updateField(index, { valueMappings: field.valueMappings.filter((_, itemIndex) => itemIndex !== mappingIndex) })} className="grid h-7 w-7 place-items-center rounded-md text-[#8a929c] hover:bg-red-50 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>
                            </div>)}
                            {field.valueMappings.length === 0 && <p className="text-[11px] text-[#818995]">点击“新增”添加 Key / Value，例如 Key：1，Value：状态A。</p>}
                          </div>
                        </div>
                      </td>
                    </tr>}
                  </Fragment>
                  ))}
                  {activeSource.fields.length === 0 && <tr><td colSpan={6} className="px-3 py-8 text-center text-xs text-[#8a929c]">选择表或视图后显示字段</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <div className="border-t border-[#e7eaee] px-4 py-3">
        <div className="mb-2 flex items-center justify-between gap-2">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#30363d]"><Link2 className="h-3.5 w-3.5" />表关联（可选）</div>
            <div className="mt-0.5 text-[11px] text-[#818995]">不添加关联时，各表作为独立数据源交给 Agent。</div>
          </div>
          <button type="button" disabled={sources.length < 2} onClick={addRelation} className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-[11px] font-semibold text-[#39414b] hover:bg-[#f5f7f9] disabled:opacity-45">
            <Plus className="h-3.5 w-3.5" /> 添加关联
          </button>
        </div>
        {relations.length > 0 && (
          <div className="space-y-2">
            {relations.map((relation, index) => {
              const fromSource = sources.find((source) => source.id === relation.fromSourceId);
              const toSource = sources.find((source) => source.id === relation.toSourceId);
              return (
                <div key={relation.id} className="grid gap-2 rounded-lg bg-[#f7f8fa] p-2 md:grid-cols-[1fr_1fr_auto_1fr_1fr_auto]">
                  <select aria-label={`关联 ${index + 1} 左表`} value={relation.fromSourceId} onChange={(event) => updateRelation(relation.id, { fromSourceId: event.target.value })} className="h-8 rounded-md border border-[#cfd5dc] bg-white px-2 text-[11px]">
                    {sources.map((source) => <option key={source.id} value={source.id}>{source.alias}</option>)}
                  </select>
                  <select aria-label={`关联 ${index + 1} 左字段`} value={relation.fromField} onChange={(event) => updateRelation(relation.id, { fromField: event.target.value })} className="h-8 rounded-md border border-[#cfd5dc] bg-white px-2 text-[11px]">
                    {fromSource?.fields.map((field) => <option key={field.key} value={field.key}>{field.key}</option>)}
                  </select>
                  <select aria-label={`关联 ${index + 1} 类型`} value={relation.joinType} onChange={(event) => updateRelation(relation.id, { joinType: event.target.value as "left" | "inner" })} className="h-8 rounded-md border border-[#cfd5dc] bg-white px-2 text-[11px]">
                    <option value="left">左连接</option>
                    <option value="inner">内连接</option>
                  </select>
                  <select aria-label={`关联 ${index + 1} 右表`} value={relation.toSourceId} onChange={(event) => updateRelation(relation.id, { toSourceId: event.target.value })} className="h-8 rounded-md border border-[#cfd5dc] bg-white px-2 text-[11px]">
                    {sources.filter((source) => source.id !== relation.fromSourceId).map((source) => <option key={source.id} value={source.id}>{source.alias}</option>)}
                  </select>
                  <select aria-label={`关联 ${index + 1} 右字段`} value={relation.toField} onChange={(event) => updateRelation(relation.id, { toField: event.target.value })} className="h-8 rounded-md border border-[#cfd5dc] bg-white px-2 text-[11px]">
                    {toSource?.fields.map((field) => <option key={field.key} value={field.key}>{field.key}</option>)}
                  </select>
                  <button type="button" aria-label={`删除关联 ${index + 1}`} onClick={() => setRelations((current) => current.filter((item) => item.id !== relation.id))} className="grid h-8 w-8 place-items-center rounded-md text-[#8a929c] hover:bg-red-50 hover:text-red-600">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
      </> : <div className="space-y-4 bg-bg-100/45 px-4 py-4">
        <div>
          <div className="text-sm font-semibold text-ink-900">选择页面类型</div>
          <p className="mt-1 text-xs text-muted">数据集已准备好，请确认此页面按何种方式生成。</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            ["crud", "标准 CRUD 表格", "生成列表、筛选、排序和已选操作的后台页面。"],
            ["custom", "自定义页面", "把数据集与页面名称交给 Agent，由其按需求规划专用界面。"],
          ] as const).map(([type, title, description]) => (
            <button
              key={type}
              type="button"
              onClick={() => setPage((current) => ({ ...current, type }))}
              aria-pressed={page.type === type}
              className={`group rounded-xl border px-3.5 py-3 text-left outline-none transition duration-150 focus-visible:border-accent/50 focus-visible:ring-2 focus-visible:ring-accent/15 ${page.type === type ? "border-accent/30 bg-accent-subtle shadow-[0_1px_3px_rgba(68,48,38,0.06)]" : "border-ink-900/8 bg-white hover:border-ink-900/14 hover:bg-surface-secondary/60"}`}
            >
              <div className="flex items-center gap-2.5 text-sm font-semibold text-ink-800">
                <span className={`grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full border transition ${page.type === type ? "border-accent bg-accent text-white" : "border-ink-900/20 bg-white group-hover:border-ink-900/30"}`}>
                  {page.type === type ? <Check className="h-3 w-3" strokeWidth={2.5} /> : null}
                </span>
                {title}
              </div>
              <p className="mt-2 pl-7 text-xs leading-5 text-muted">{description}</p>
            </button>
          ))}
        </div>

        <div className="rounded-xl border border-ink-900/8 bg-white p-3.5 shadow-[0_1px_3px_rgba(22,24,29,0.03)]">
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className="mb-1 block text-[11px] font-semibold text-ink-600">页面名称</span>
              <input value={page.name} onChange={(event) => setPage((current) => ({ ...current, name: event.target.value }))} className="h-9 w-full rounded-lg border border-black/10 bg-white px-2.5 text-xs text-ink-800 outline-none focus:border-accent" />
            </label>
            <label>
              <span className="mb-1 block text-[11px] font-semibold text-ink-600">默认排序</span>
              <select value={page.sortField ?? ""} onChange={(event) => setPage((current) => ({ ...current, sortField: event.target.value || undefined }))} className="h-9 w-full rounded-lg border border-black/10 bg-white px-2.5 text-xs text-ink-800 outline-none focus:border-accent">
                <option value="">不设置</option>
                {pageFields.filter((field) => field.sortable).map((field) => <option key={field.key} value={field.key}>{field.label}</option>)}
              </select>
            </label>
          </div>
          {page.sortField ? <label className="mt-3 block max-w-[calc(50%-6px)]">
            <span className="mb-1 block text-[11px] font-semibold text-ink-600">排序方向</span>
            <select value={page.sortDirection} onChange={(event) => setPage((current) => ({ ...current, sortDirection: event.target.value as "asc" | "desc" }))} className="h-9 w-full rounded-lg border border-black/10 bg-white px-2.5 text-xs text-ink-800 outline-none focus:border-accent"><option value="asc">升序</option><option value="desc">降序</option></select>
          </label> : null}
          {page.type === "crud" ? <fieldset className="mt-4">
            <legend className="text-[11px] font-semibold text-ink-600">页面操作</legend>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
              {([ ["detail", "详情"], ["create", "新增"], ["update", "编辑"], ["remove", "删除"], ["export", "导出"] ] as const).map(([key, label]) => <label key={key} className="inline-flex items-center gap-1.5 text-xs text-ink-700"><input type="checkbox" checked={page.operations[key]} onChange={(event) => setPage((current) => ({ ...current, operations: { ...current.operations, [key]: event.target.checked } }))} className="h-3.5 w-3.5 accent-accent" />{label}</label>)}
            </div>
          </fieldset> : null}
          <fieldset className="mt-4 border-t border-ink-900/8 pt-4">
            <legend className="text-[11px] font-semibold text-ink-600">查询条件配置</legend>
            <p className="mt-1 text-[11px] leading-5 text-muted">这里决定预览中的搜索条件；预览成功后可按最终页面生成需求文档。</p>
            <div className="mt-2 space-y-2">
              {pageFields.filter((field) => field.filterable).map((field) => (
                <label key={field.key} className="grid items-center gap-2 rounded-lg border border-ink-900/8 bg-surface-secondary/40 px-2.5 py-2 sm:grid-cols-[minmax(0,1fr)_220px]">
                  <span className="min-w-0 text-xs text-ink-800"><span className="font-medium">{field.label}</span><span className="ml-1.5 font-mono text-[10px] text-muted">{field.key} · {field.dataType}</span></span>
                  <select value={searchPresentationValue(field)} onChange={(event) => primarySource && updateSourceField(primarySource.id, field.key, { search: parseSearchPresentation(event.target.value) })} className="h-8 w-full rounded-md border border-black/10 bg-white px-2 text-[11px] text-ink-800 outline-none focus:border-accent">
                    {SEARCH_PRESENTATIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
              ))}
              {pageFields.filter((field) => field.filterable).length === 0 && <p className="rounded-lg bg-surface-secondary px-3 py-2 text-xs text-muted">主表暂未勾选搜索字段。请返回“数据集”步骤，在字段表中勾选需要作为搜索条件的字段。</p>}
            </div>
          </fieldset>
        </div>
      </div>}

      {error && <div role="alert" className="mx-4 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      <footer className="flex flex-col gap-3 border-t border-ink-900/8 bg-surface-secondary/45 px-4 py-3 sm:flex-row sm:items-center">
        <div className="inline-flex min-w-0 flex-1 items-start gap-2 text-[11px] leading-5 text-[#737c87]"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />{step === "dataset" ? "当前 Woo 接口只读取元数据，不会修改线上数据或表结构。" : "确认后会将数据集和页面配置一起交给当前 Agent。"}</div>
        <div className="flex shrink-0 items-center justify-end gap-2">
          {step === "page" ? <button type="button" disabled={Boolean(busy)} onClick={() => setStep("dataset")} className="inline-flex h-9 items-center justify-center rounded-lg border border-black/10 bg-white px-3 text-xs font-semibold text-ink-700 transition hover:bg-surface-secondary disabled:opacity-45">返回重选数据集</button> : null}
          <button type="button" disabled={Boolean(busy)} onClick={() => { setCancelled(true); appendPluginPrompt(`我取消了本次数据集配置（request_id: ${launch.requestId}），请不要使用未确认的数据集。`); }} className="inline-flex h-9 items-center justify-center rounded-lg border border-[#d5dae0] bg-white px-3 text-xs font-semibold text-[#59616b] transition hover:bg-[#f5f7f9] disabled:opacity-45">取消</button>
          {step === "dataset" ? <button type="button" title={!canConfirm ? "请至少完成一张数据表及字段配置" : undefined} disabled={Boolean(busy) || !canConfirm} onClick={continueToPageConfiguration} className="inline-flex h-9 items-center justify-center rounded-lg bg-accent px-4 text-xs font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45">下一步：选择页面类型</button> : <button type="button" title={!canConfirmPage ? "请填写页面名称" : undefined} disabled={Boolean(busy) || !canConfirmPage} onClick={() => void confirm()} className="inline-flex h-9 items-center justify-center rounded-lg bg-accent px-4 text-xs font-semibold text-white transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45">确认页面配置并交给 Agent</button>}
        </div>
      </footer>
    </section>
  );
}
