import { useEffect, useMemo, useState } from "react";
import { CheckCircle2, Database, Info, LoaderCircle, RefreshCw } from "lucide-react";

import type {
  BackendDataset,
  BackendDatasetField,
  BackendDatasetOverview,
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

function FieldToggle({ checked, label, onChange }: { checked: boolean; label: string; onChange: (value: boolean) => void }) {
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
  const [overview, setOverview] = useState<BackendDatasetOverview | null>(null);
  const [projectId, setProjectId] = useState(launch.projectId ?? "");
  const [testBaseUrl, setTestBaseUrl] = useState("");
  const [connectionVerified, setConnectionVerified] = useState(false);
  const [repositories, setRepositories] = useState<WooMetadataRepository[]>([]);
  const [repositoryId, setRepositoryId] = useState("");
  const [folderId, setFolderId] = useState("");
  const [entities, setEntities] = useState<WooMetadataEntity[]>([]);
  const [entityId, setEntityId] = useState("");
  const [fields, setFields] = useState<BackendDatasetField[]>([]);
  const [busy, setBusy] = useState<"overview" | "connection" | "repositories" | "entities" | "detail" | "save" | null>("overview");
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState<BackendDataset | null>(null);
  const [cancelled, setCancelled] = useState(false);

  const projects = overview?.projects ?? [];
  const overviewLoaded = overview !== null;
  const selectedProject = projects.find((project) => project.id === projectId);
  const selectedRepository = repositories.find((repository) => repository.id === repositoryId);
  const folderOptions = useMemo(
    () => selectedRepository ? flattenFolders(selectedRepository) : [],
    [selectedRepository],
  );
  const selectedFolder = folderOptions.find((folder) => folder.id === folderId);
  const selectedEntity = entities.find((entity) => entity.id === entityId);
  const canConfirm = connectionVerified
    && Boolean(selectedProject && selectedRepository && selectedFolder && selectedEntity)
    && fields.length > 0;

  useEffect(() => {
    let cancelled = false;
    void window.electron.invoke<BackendDatasetOverview>("backend-dataset:overview")
      .then((nextOverview) => {
        if (cancelled) return;
        setOverview(nextOverview);
        const nextProjectId = resolveBackendDatasetProjectId(nextOverview.projects, launch.projectId);
        setProjectId(nextProjectId);
        const project = nextOverview.projects.find((item) => item.id === nextProjectId);
        setTestBaseUrl(project?.testBaseUrl ?? "");
        setConnectionVerified(Boolean(project?.testBaseUrl));
      })
      .catch((reason: unknown) => !cancelled && setError(errorMessage(reason)))
      .finally(() => !cancelled && setBusy(null));
    return () => { cancelled = true; };
  }, [launch.projectId]);

  useEffect(() => {
    if (!overviewLoaded || !projectId) {
      setRepositories([]);
      setRepositoryId("");
      return;
    }
    let cancelled = false;
    setBusy("repositories");
    setError(null);
    void window.electron.invoke<WooMetadataRepository[]>("backend-dataset:list-repositories", { projectId })
      .then((items) => {
        if (cancelled) return;
        setRepositories(items);
        setRepositoryId((current) => items.some((item) => item.id === current) ? current : items[0]?.id ?? "");
      })
      .catch((reason: unknown) => !cancelled && setError(errorMessage(reason)))
      .finally(() => !cancelled && setBusy(null));
    return () => { cancelled = true; };
  }, [overviewLoaded, projectId]);

  useEffect(() => {
    setFolderId((current) => folderOptions.some((folder) => folder.id === current) ? current : folderOptions[0]?.id ?? "");
  }, [folderOptions]);

  useEffect(() => {
    if (!projectId || !folderId) {
      setEntities([]);
      setEntityId("");
      return;
    }
    let cancelled = false;
    setBusy("entities");
    setError(null);
    void window.electron.invoke<WooMetadataEntity[]>("backend-dataset:list-entities", { projectId, folderId })
      .then((items) => {
        if (cancelled) return;
        setEntities(items);
        setEntityId((current) => items.some((item) => item.id === current) ? current : items[0]?.id ?? "");
      })
      .catch((reason: unknown) => !cancelled && setError(errorMessage(reason)))
      .finally(() => !cancelled && setBusy(null));
    return () => { cancelled = true; };
  }, [folderId, projectId]);

  useEffect(() => {
    if (!projectId || !entityId) {
      setFields([]);
      return;
    }
    let cancelled = false;
    setBusy("detail");
    setError(null);
    void window.electron.invoke<EntityDetailResult>("backend-dataset:entity-detail", { projectId, entityId })
      .then((result) => !cancelled && setFields(result.fields))
      .catch((reason: unknown) => !cancelled && setError(errorMessage(reason)))
      .finally(() => !cancelled && setBusy(null));
    return () => { cancelled = true; };
  }, [entityId, projectId]);

  const changeProject = (nextProjectId: string) => {
    const project = overview?.projects.find((item) => item.id === nextProjectId);
    setProjectId(nextProjectId);
    setTestBaseUrl(project?.testBaseUrl ?? "");
    setConnectionVerified(Boolean(project?.testBaseUrl));
    setRepositories([]);
    setRepositoryId("");
    setEntities([]);
    setEntityId("");
    setFields([]);
    setError(null);
  };

  const testConnection = async () => {
    if (!projectId || !testBaseUrl.trim()) {
      setError("请选择 Woo 项目并填写测试地址。");
      return;
    }
    setBusy("connection");
    setError(null);
    try {
      const result = await window.electron.invoke<{ binding: { testBaseUrl: string; projectName: string } }>(
        "backend-dataset:test-connection",
        { projectId, testBaseUrl },
      );
      setTestBaseUrl(result.binding.testBaseUrl);
      setConnectionVerified(true);
      setOverview((current) => current ? {
        ...current,
        projects: current.projects.map((project) => project.id === projectId
          ? { ...project, name: result.binding.projectName, testBaseUrl: result.binding.testBaseUrl }
          : project),
      } : current);
    } catch (reason) {
      setConnectionVerified(false);
      setError(errorMessage(reason));
    } finally {
      setBusy(null);
    }
  };

  const updateField = (index: number, patch: Partial<BackendDatasetField>) => {
    setFields((current) => current.map((field, fieldIndex) => fieldIndex === index ? { ...field, ...patch } : field));
  };

  const confirm = async () => {
    if (!connectionVerified || !selectedProject || !selectedRepository || !selectedFolder || !selectedEntity || fields.length === 0) {
      setError("请先完成测试地址、实体和字段配置。");
      return;
    }
    setBusy("save");
    setError(null);
    try {
      const dataset = await window.electron.invoke<BackendDataset>("backend-dataset:save", {
        name: selectedEntity.displayComment || selectedEntity.entityName,
        projectId,
        repositoryId: selectedRepository.id,
        repositoryKey: selectedRepository.repoKey,
        folderId: selectedFolder.id,
        folderKey: selectedFolder.folderKey,
        entityId: selectedEntity.id,
        entityName: selectedEntity.entityName,
        entityKind: selectedEntity.entityKind,
        fields,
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
            <div className="mt-0.5 truncate text-xs text-[#69717c]">{confirmed.projectName} · {confirmed.entityName} · {confirmed.fields.length} 个字段</div>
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
          <p className="text-[11px] text-[#7a828c]">选择 Woo 元数据，确认后直接返回当前 Agent</p>
        </div>
        {busy ? <LoaderCircle className="h-4 w-4 animate-spin text-[#667085]" /> : connectionVerified ? (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" /> Woo 已连接</span>
        ) : null}
      </header>

      <div className="grid gap-3 border-b border-[#e7eaee] bg-[#fbfcfd] px-4 py-3 lg:grid-cols-[minmax(180px,0.8fr)_minmax(260px,1.5fr)_auto]">
        <label className="min-w-0">
          <span className="mb-1 block text-[11px] font-semibold text-[#5c6570]">Woo 项目</span>
          <select value={projectId} onChange={(event) => changeProject(event.target.value)} className="h-9 w-full rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-xs text-[#252a31] outline-none focus:border-[#6b7ff5]">
            <option value="">请选择项目</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
        </label>
        <label className="min-w-0">
          <span className="mb-1 block text-[11px] font-semibold text-[#5c6570]">测试地址</span>
          <input
            value={testBaseUrl}
            onChange={(event) => { setTestBaseUrl(event.target.value); setConnectionVerified(false); }}
            placeholder="https://test.example.com"
            className="h-9 w-full rounded-lg border border-[#cfd5dc] bg-white px-3 text-xs text-[#252a31] outline-none placeholder:text-[#a0a7b0] focus:border-[#6b7ff5]"
          />
        </label>
        <button type="button" disabled={busy === "connection"} onClick={() => void testConnection()} className="mt-[19px] inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#cfd5dc] bg-white px-3 text-xs font-semibold text-[#39414b] transition hover:bg-[#f5f7f9] disabled:opacity-50">
          <RefreshCw className="h-3.5 w-3.5" /> 测试并保存
        </button>
      </div>

      <div className="border-b border-[#e7eaee] px-4 py-3">
        <div className="grid gap-3 md:grid-cols-3">
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-[#5c6570]">数据仓库</span>
            <select disabled={!projectId || busy === "repositories"} value={repositoryId} onChange={(event) => setRepositoryId(event.target.value)} className="h-9 w-full rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-xs disabled:cursor-wait disabled:bg-[#f5f6f8]">
              <option value="">{busy === "repositories" ? "正在读取 Woo 数据仓库…" : repositories.length === 0 ? "暂无数据仓库" : "请选择"}</option>
              {repositories.map((repository) => <option key={repository.id} value={repository.id}>{repository.repoKey}</option>)}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-[#5c6570]">文件夹</span>
            <select disabled={!repositoryId} value={folderId} onChange={(event) => setFolderId(event.target.value)} className="h-9 w-full rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-xs disabled:bg-[#f5f6f8]">
              <option value="">请选择</option>
              {folderOptions.map((folder) => <option key={folder.id} value={folder.id}>{folder.label}</option>)}
            </select>
          </label>
          <label>
            <span className="mb-1 block text-[11px] font-semibold text-[#5c6570]">实体</span>
            <select disabled={!folderId} value={entityId} onChange={(event) => setEntityId(event.target.value)} className="h-9 w-full rounded-lg border border-[#cfd5dc] bg-white px-2.5 text-xs disabled:bg-[#f5f6f8]">
              <option value="">请选择</option>
              {entities.map((entity) => <option key={entity.id} value={entity.id}>{entity.displayComment || entity.entityName}</option>)}
            </select>
          </label>
        </div>
        <div role="status" className={`mt-2 text-[11px] ${connectionVerified ? "text-emerald-700" : "text-amber-700"}`}>
          {connectionVerified
            ? "测试地址已保存，可以选择数据源并提交。"
            : "数据源目录直接从 Woo 读取；提交给 Agent 前，请填写测试地址并点击“测试并保存”。"}
        </div>
      </div>

      <div className="max-h-[320px] overflow-auto px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold text-[#30363d]">字段配置</span>
          <span className="text-[11px] text-[#818995]">{fields.length} 个字段</span>
        </div>
        <div className="overflow-hidden rounded-lg border border-[#dfe3e8]">
          <table className="w-full table-fixed text-left text-xs">
            <thead className="bg-[#f7f8fa] text-[11px] font-semibold text-[#59616b]">
              <tr><th className="w-[36%] px-3 py-2">字段</th><th className="w-[24%] px-3 py-2">类型</th><th className="px-2 py-2 text-center">显示</th><th className="px-2 py-2 text-center">筛选</th><th className="px-2 py-2 text-center">排序</th></tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f2] text-[#343a42]">
              {fields.map((field, index) => (
                <tr key={field.key} className="hover:bg-[#fafbfc]">
                  <td className="truncate px-3 py-2" title={field.label}>{field.label}<span className="ml-1.5 text-[10px] text-[#9097a0]">{field.key}</span></td>
                  <td className="truncate px-3 py-2 font-mono text-[11px] text-[#66707b]">{field.dataType}</td>
                  <td className="px-2 py-2 text-center"><FieldToggle label={`${field.key} 显示`} checked={field.visible} onChange={(visible) => updateField(index, { visible })} /></td>
                  <td className="px-2 py-2 text-center"><FieldToggle label={`${field.key} 筛选`} checked={field.filterable} onChange={(filterable) => updateField(index, { filterable })} /></td>
                  <td className="px-2 py-2 text-center"><FieldToggle label={`${field.key} 排序`} checked={field.sortable} onChange={(sortable) => updateField(index, { sortable })} /></td>
                </tr>
              ))}
              {fields.length === 0 && <tr><td colSpan={5} className="px-3 py-8 text-center text-xs text-[#8a929c]">选择实体后显示字段</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {error && <div role="alert" className="mx-4 mb-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
      <footer className="flex flex-col gap-3 border-t border-[#e7eaee] bg-[#fbfcfd] px-4 py-3 sm:flex-row sm:items-center">
        <div className="inline-flex min-w-0 flex-1 items-start gap-2 text-[11px] leading-5 text-[#737c87]"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />当前 Woo 接口只读取元数据，不会修改线上数据或表结构。</div>
        <div className="flex shrink-0 items-center justify-end gap-2">
          <button type="button" disabled={Boolean(busy)} onClick={() => { setCancelled(true); onCancelled(); }} className="inline-flex h-9 items-center justify-center rounded-lg border border-[#d5dae0] bg-white px-3 text-xs font-semibold text-[#59616b] transition hover:bg-[#f5f7f9] disabled:opacity-45">取消</button>
          <button type="button" title={!connectionVerified ? "请先测试并保存测试地址" : !canConfirm ? "请先选择实体并确认字段" : undefined} disabled={Boolean(busy) || !canConfirm} onClick={() => void confirm()} className="inline-flex h-9 items-center justify-center rounded-lg bg-[#4f6ef7] px-4 text-xs font-semibold text-white transition hover:bg-[#405fdc] disabled:cursor-not-allowed disabled:opacity-45">
            确认并交给 Agent
          </button>
        </div>
      </footer>
    </section>
  );
}
