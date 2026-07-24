import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Database,
  Info,
  Link2,
  LoaderCircle,
  Plus,
  Table2,
  Trash2,
} from "lucide-react";

import type {
  BackendDataset,
  BackendDatasetField,
  BackendDatasetOverview,
  BackendDatasetRelation,
  DatasetConfigLaunch,
} from "../../../shared/backend-config";
import { resolveBackendDatasetProjectId } from "../../../shared/backend-config";
import type {
  WooMetadataEntity,
  WooMetadataFolder,
  WooMetadataRepository,
} from "../../../electron/libs/mcp-tools/woo/client";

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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

export function BackendDatasetConfigCard({
  launch,
  onConfirmed,
  onCancelled,
}: {
  launch: DatasetConfigLaunch;
  onConfirmed: (dataset: BackendDataset) => void;
  onCancelled: () => void;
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

  const patchSource = (sourceId: string, patch: Partial<SourceDraft>) => {
    setSources((current) => current.map((source) => source.id === sourceId ? { ...source, ...patch } : source));
  };

  useEffect(() => {
    let disposed = false;
    void window.electron.invoke<BackendDatasetOverview>("backend-dataset:overview")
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
    void window.electron.invoke<WooMetadataRepository[]>("backend-dataset:list-repositories", { projectId })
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
    void window.electron.invoke<WooMetadataEntity[]>("backend-dataset:list-entities", { projectId, folderId })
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
    void window.electron.invoke<EntityDetailResult>("backend-dataset:entity-detail", { projectId, entityId })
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
    patchSource(activeSource.id, {
      fields: activeSource.fields.map((field, fieldIndex) => fieldIndex === index ? { ...field, ...patch } : field),
    });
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

  const confirm = async () => {
    if (!selectedProject || !canConfirm) {
      setError("请至少完成一张数据表及字段配置。");
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const primarySource = sources.find((source) => source.id === primarySourceId) ?? sources[0]!;
      const dataset = await window.electron.invoke<BackendDataset>("backend-dataset:save", {
        name: sources.length === 1 ? primarySource.entityName : `${primarySource.entityName} 等 ${sources.length} 张表`,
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
      });
      setConfirmed(dataset);
      onConfirmed(dataset);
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
              <label>
                <span className="mb-1 block text-[11px] font-semibold text-[#5c6570]">表或视图</span>
                <select disabled={!activeSource.folderId || busy === "entities"} value={activeSource.entityId} onChange={(event) => changeEntity(event.target.value)} className="h-9 w-full rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-xs disabled:bg-[#f5f6f8]">
                  <option value="">{busy === "entities" ? "正在读取…" : "请选择"}</option>
                  {activeSource.entityOptions.map((entity) => <option key={entity.id} value={entity.id}>{entity.displayComment || entity.entityName}</option>)}
                </select>
              </label>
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
              <span className="text-xs font-semibold text-[#30363d]">当前表字段</span>
              <span className="text-[11px] text-[#818995]">{activeSource.fields.length} 个字段</span>
            </div>
            <div className="overflow-hidden rounded-lg border border-[#dfe3e8]">
              <table className="w-full table-fixed text-left text-xs">
                <thead className="bg-[#f7f8fa] text-[11px] font-semibold text-[#59616b]">
                  <tr><th className="w-[36%] px-3 py-2">字段</th><th className="w-[24%] px-3 py-2">类型</th><th className="px-2 py-2 text-center">显示</th><th className="px-2 py-2 text-center">筛选</th><th className="px-2 py-2 text-center">排序</th></tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f2] text-[#343a42]">
                  {activeSource.fields.map((field, index) => (
                    <tr key={field.key} className="hover:bg-[#fafbfc]">
                      <td className="truncate px-3 py-2" title={field.label}>{field.label}<span className="ml-1.5 text-[10px] text-[#9097a0]">{field.key}</span></td>
                      <td className="truncate px-3 py-2 font-mono text-[11px] text-[#66707b]">{field.dataType}</td>
                      <td className="px-2 py-2 text-center"><FieldToggle label={`${activeSource.alias}.${field.key} 显示`} checked={field.visible} onChange={(visible) => updateField(index, { visible })} /></td>
                      <td className="px-2 py-2 text-center"><FieldToggle label={`${activeSource.alias}.${field.key} 筛选`} checked={field.filterable} onChange={(filterable) => updateField(index, { filterable })} /></td>
                      <td className="px-2 py-2 text-center"><FieldToggle label={`${activeSource.alias}.${field.key} 排序`} checked={field.sortable} onChange={(sortable) => updateField(index, { sortable })} /></td>
                    </tr>
                  ))}
                  {activeSource.fields.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-xs text-[#8a929c]">选择表或视图后显示字段</td></tr>}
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

      {error && <div role="alert" className="mx-4 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      <footer className="flex flex-col gap-3 border-t border-[#e7eaee] bg-[#fbfcfd] px-4 py-3 sm:flex-row sm:items-center">
        <div className="inline-flex min-w-0 flex-1 items-start gap-2 text-[11px] leading-5 text-[#737c87]"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />当前 Woo 接口只读取元数据，不会修改线上数据或表结构。</div>
        <div className="flex shrink-0 items-center justify-end gap-2">
          <button type="button" disabled={Boolean(busy)} onClick={() => { setCancelled(true); onCancelled(); }} className="inline-flex h-9 items-center justify-center rounded-lg border border-[#d5dae0] bg-white px-3 text-xs font-semibold text-[#59616b] transition hover:bg-[#f5f7f9] disabled:opacity-45">取消</button>
          <button type="button" title={!canConfirm ? "请至少完成一张数据表及字段配置" : undefined} disabled={Boolean(busy) || !canConfirm} onClick={() => void confirm()} className="inline-flex h-9 items-center justify-center rounded-lg bg-[#4f6ef7] px-4 text-xs font-semibold text-white transition hover:bg-[#405fdc] disabled:cursor-not-allowed disabled:opacity-45">
            确认并交给 Agent
          </button>
        </div>
      </footer>
    </section>
  );
}
