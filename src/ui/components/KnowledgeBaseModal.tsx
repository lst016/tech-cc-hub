// 上游来源：src/renderer/pages/knowledge/KnowledgePage.tsx 与 panels/dataSource/*；这里只做本项目 IPC、样式 token 和页面壳适配。
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  CircleAlert,
  FileText,
  FlaskConical,
  Folder,
  Link2,
  Loader2,
  NotebookPen,
  Plus,
  Search,
  Settings2,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { AppModalOverlay } from "./AppModalOverlay";
import { KnowledgeEmbeddingModelSelect } from "./knowledge-base/KnowledgeEmbeddingModelSelect";
import {
  KnowledgeFilePreview,
  type KnowledgeFilePreviewValue,
} from "./knowledge-base/KnowledgeFilePreview";
import {
  KnowledgeChunkPreview,
  type KnowledgeChunk,
  type KnowledgeChunkPreviewValue,
} from "./knowledge-base/KnowledgeChunkPreview";
import { KnowledgeRowActionsMenu } from "./knowledge-base/KnowledgeRowActionsMenu";
import { KnowledgeRagConfigPanel } from "./knowledge-base/KnowledgeRagConfigPanel";

type Base = {
  id: string;
  name: string;
  itemCount: number;
  updatedAt: string;
  embeddingModelId: string | null;
  rerankModelId?: string | null;
  fileProcessorId?: string | null;
  chunkStrategy?: "structured" | "delimiter";
  chunkSeparator?: string;
  chunkSize: number;
  chunkOverlap: number;
  threshold?: number;
  documentCount?: number;
};
type Item = {
  id: string;
  name: string;
  type: "file" | "directory" | "url" | "note";
  status: string;
  error: string | null;
  createdAt: string;
  lastSyncedAt?: string | null;
  browsePath?: string;
  virtual?: boolean;
};
type DirectoryView = {
  baseId: string;
  rootId: string;
  rootName: string;
  browsePath: string;
};
type Hit = { itemId: string; name: string; text: string; score: number };
type FailedRetryResult = {
  total: number;
  succeeded: number;
  failed: number;
  errors: Array<{ itemId: string; name: string; error: string }>;
};
type Tab = "sources" | "recall";
type SourceType = "file" | "directory" | "url" | "note";
const invoke = <T,>(channel: string, ...args: unknown[]): Promise<T> =>
  window.electron.invoke(channel, ...args) as Promise<T>;

function ItemStatus({ item }: { item: Item }) {
  if (item.status === "processing")
    return (
      <span className="inline-flex items-center gap-1 text-warning">
        <Loader2 className="h-4 w-4 animate-spin" />
        处理中
      </span>
    );
  if (item.status === "failed")
    return (
      <span
        title={item.error ?? "处理失败"}
        className="inline-flex items-center gap-1 text-error"
      >
        <CircleAlert className="h-4 w-4" />
        失败
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-success">
      <CheckCircle2 className="h-4 w-4" />
      已完成
    </span>
  );
}

function Dialog({
  title,
  children,
  footer,
  onClose,
}: {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[40100] grid place-items-center bg-ink-900/45 p-5"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="w-full max-w-[520px] rounded-2xl border border-black/8 bg-white p-6 shadow-2xl"
        role="dialog"
        aria-modal="true"
      >
        <header className="flex items-center gap-3">
          <h2 className="flex-1 text-xl font-bold text-ink-900">{title}</h2>
          <button
            onClick={onClose}
            className="rounded-lg p-2 text-muted hover:bg-surface-secondary"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="mt-5 space-y-4">{children}</div>
        <footer className="mt-6 flex justify-end gap-2">{footer}</footer>
      </section>
    </div>
  );
}

function CreateBaseDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (base: Base) => void;
}) {
  const [name, setName] = useState("");
  const [model, setModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      onCreated(
        await invoke<Base>("knowledge-base:create", {
          name: name.trim(),
          embeddingModelId: model || null,
        }),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="新建知识库"
      onClose={onClose}
      footer={
        <>
          <button
            onClick={onClose}
            className="rounded-lg border border-black/8 px-4 py-2 text-sm"
          >
            取消
          </button>
          <button
            disabled={!name.trim() || busy}
            onClick={() => void create()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >
            {busy ? "创建中…" : "创建"}
          </button>
        </>
      }
    >
      <label className="block text-sm font-medium">
        名称
        <input
          autoFocus
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          placeholder="名称"
          className="mt-2 h-11 w-full rounded-xl border border-black/10 px-3 outline-none focus:border-accent/50"
        />
      </label>
      <div className="text-sm font-medium">
        嵌入模型
        <div className="mt-2">
          <KnowledgeEmbeddingModelSelect
            value={model}
            useConfiguredDefault
            onChange={(value) => {
              setModel(value);
              setError(null);
            }}
            disabled={busy}
          />
        </div>
      </div>
      {error && (
        <div
          role="alert"
          className="rounded-xl border border-error/20 bg-error/5 px-3 py-2 text-sm text-error"
        >
          创建失败：{error}
        </div>
      )}
    </Dialog>
  );
}

function AddSourceDialog({
  baseId,
  initialType,
  onClose,
  onAdded,
}: {
  baseId: string;
  initialType: Extract<SourceType, "url" | "note">;
  onClose: () => void;
  onAdded: () => void;
}) {
  const type: SourceType = initialType;
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const traceId = crypto.randomUUID();
    console.info("[knowledge-base][ui:add:start]", { traceId, type, baseId });
    setBusy(true);
    try {
      if (type === "url")
        await invoke("knowledge-base:add-url", { baseId, url });
      else await invoke("knowledge-base:add-note", { baseId, title, content });
      console.info("[knowledge-base][ui:add:result]", { traceId, type });
      onAdded();
    } catch (reason) {
      console.error("[knowledge-base][ui:add:error]", {
        traceId,
        type,
        error: reason instanceof Error ? reason.message : String(reason),
      });
      window.alert(
        `添加失败：${reason instanceof Error ? reason.message : String(reason)}`,
      );
    } finally {
      setBusy(false);
    }
  };
  const ready =
    type === "url" ? /^https?:\/\//.test(url) : content.trim().length > 0;
  return (
    <Dialog
      title="添加数据源"
      onClose={onClose}
      footer={
        <>
          <button
            onClick={onClose}
            className="rounded-lg border border-black/8 px-4 py-2 text-sm"
          >
            取消
          </button>
          <button
            disabled={!ready || busy}
            onClick={() => void add()}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
          >
            {busy ? "处理中…" : "添加"}
          </button>
        </>
      }
    >
      {type === "url" && (
        <label className="block text-sm">
          网址
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com"
            className="mt-2 h-11 w-full rounded-xl border border-black/10 px-3"
          />
        </label>
      )}
      {type === "note" && (
        <>
          <label className="block text-sm">
            标题
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-2 h-11 w-full rounded-xl border border-black/10 px-3"
            />
          </label>
          <label className="block text-sm">
            内容
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={7}
              className="mt-2 w-full rounded-xl border border-black/10 p-3"
            />
          </label>
        </>
      )}
    </Dialog>
  );
}

function AddDataSourceMenu({
  baseId,
  onAdded,
  onTextSource,
}: {
  baseId: string;
  onAdded: () => void;
  onTextSource: (type: "url" | "note") => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const handleNativeSource = async (type: "file" | "directory") => {
    const traceId = crypto.randomUUID();
    setOpen(false);
    setBusy(true);
    console.info("[knowledge-base][ui:add:start]", { traceId, type, baseId });
    try {
      const result = await invoke<{ canceled: boolean; items: Item[] }>(
        `knowledge-base:add-${type === "file" ? "files" : "directory"}`,
        { baseId, traceId },
      );
      console.info("[knowledge-base][ui:add:result]", {
        traceId,
        type,
        canceled: result.canceled,
        addedCount: result.items.length,
      });
      if (!result.canceled) onAdded();
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      console.error("[knowledge-base][ui:add:error]", {
        traceId,
        type,
        error: message,
      });
      window.alert(`添加失败：${message}`);
    } finally {
      setBusy(false);
    }
  };
  const entries = [
    { type: "file" as const, label: "文件", icon: FileText },
    { type: "note" as const, label: "笔记", icon: NotebookPen },
    { type: "directory" as const, label: "目录", icon: Folder },
    { type: "url" as const, label: "链接", icon: Link2 },
  ];
  return (
    <div className="relative">
      <button
        disabled={busy}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex items-center gap-2 rounded-lg border border-black/10 bg-white px-3 py-1.5 text-sm disabled:opacity-50"
      >
        <Plus className="h-4 w-4" />
        {busy ? "处理中…" : "添加数据源"}
      </button>
      {open && (
        <>
          <button
            aria-label="关闭数据源菜单"
            className="fixed inset-0 z-10 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div className="absolute right-0 top-full z-20 mt-1.5 min-w-28 overflow-hidden rounded-xl border border-black/8 bg-white py-1 shadow-xl">
            {entries.map(({ type, label, icon: Icon }) => (
              <button
                key={type}
                onClick={() => {
                  setOpen(false);
                  if (type === "url" || type === "note") onTextSource(type);
                  else void handleNativeSource(type);
                }}
                className="flex w-full items-center gap-2.5 px-4 py-2 text-left text-sm hover:bg-surface-secondary"
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export function KnowledgeBaseModal({
  open,
  onClose,
  workspaceCwd,
  selectionMode = false,
  onBound,
  initialBaseId,
  initialItemId,
}: {
  open: boolean;
  onClose: () => void;
  workspaceCwd?: string;
  selectionMode?: boolean;
  onBound?: (baseId: string) => void;
  initialBaseId?: string;
  initialItemId?: string;
}) {
  const [bases, setBases] = useState<Base[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [filePreview, setFilePreview] =
    useState<KnowledgeFilePreviewValue | null>(null);
  const [chunkPreview, setChunkPreview] =
    useState<KnowledgeChunkPreviewValue | null>(null);
  const [reindexingId, setReindexingId] = useState<string | null>(null);
  const [retryingFailed, setRetryingFailed] = useState(false);
  const [failedRetrySummary, setFailedRetrySummary] = useState<string | null>(
    null,
  );
  const [directoryView, setDirectoryView] = useState<DirectoryView | null>(
    null,
  );
  const [tab, setTab] = useState<Tab>("sources");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [addSourceType, setAddSourceType] = useState<"url" | "note" | null>(
    null,
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [searching, setSearching] = useState(false);
  const [editingName, setEditingName] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [workspaceBoundBaseId, setWorkspaceBoundBaseId] = useState<string | null>(null);
  const skipRenameBlurRef = useRef(false);
  const renameInFlightRef = useRef(false);
  const active = useMemo(
    () => bases.find((base) => base.id === activeId) ?? null,
    [activeId, bases],
  );
  const refresh = useCallback(async () => {
    const next = await invoke<Base[]>("knowledge-base:list");
    setBases(next);
    setActiveId((id) =>
      id && next.some((base) => base.id === id) ? id : (next[0]?.id ?? null),
    );
  }, []);
  const refreshItems = useCallback(async () => {
    if (!activeId) {
      setItems([]);
      return;
    }
    if (directoryView?.baseId === activeId) {
      setItems(
        await invoke<Item[]>("knowledge-base:directory-items", {
          baseId: activeId,
          directoryId: directoryView.rootId,
          browsePath: directoryView.browsePath,
        }),
      );
      return;
    }
    setItems(await invoke<Item[]>("knowledge-base:items", activeId));
  }, [activeId, directoryView]);
  useEffect(() => {
    if (!open) {
      setWorkspaceBoundBaseId(null);
      setFilePreview(null);
      setChunkPreview(null);
      setSettingsOpen(false);
      return;
    }
    void refresh().then(async () => {
      if (initialBaseId) {
        setActiveId(initialBaseId);
        return;
      }
      if (!workspaceCwd?.trim()) return;
      const boundBaseIds = await invoke<string[]>(
        "knowledge-base:workspace-binding:get",
        workspaceCwd,
      );
      const boundBaseId = boundBaseIds[0] ?? null;
      setWorkspaceBoundBaseId(boundBaseId);
      setActiveId((current) => boundBaseId ?? current);
    });
  }, [initialBaseId, open, refresh, workspaceCwd]);
  useEffect(() => {
    if (!open || !initialBaseId || !initialItemId) return;
    let cancelled = false;
    setActiveId(initialBaseId);
    setTab("sources");
    setDirectoryView(null);
    setChunkPreview(null);
    setFilePreview({ name: "知识库来源", status: "loading" });
    void invoke<Omit<KnowledgeFilePreviewValue, "status">>("knowledge-base:item-preview", {
      baseId: initialBaseId,
      itemId: initialItemId,
    })
      .then((preview) => {
        if (!cancelled) setFilePreview({ ...preview, status: "ready" });
      })
      .catch(() => {
        // 详情页打不开时回退到片段预览（片段来自索引库，不依赖原始文件存在）。
        void invoke<KnowledgeChunk[]>("knowledge-base:item-chunks", {
          baseId: initialBaseId,
          itemId: initialItemId,
        })
          .then((chunks) => {
            if (cancelled) return;
            setFilePreview(null);
            setChunkPreview({ name: "知识库来源", status: "ready", chunks });
          })
          .catch(() => {
            if (cancelled) return;
            setFilePreview({ name: "知识库来源", status: "error", error: "无法打开对应的知识库来源详情" });
          });
      });
    return () => {
      cancelled = true;
    };
  }, [initialBaseId, initialItemId, open]);
  useEffect(() => {
    void refreshItems();
    setSelected([]);
    setEditingName(null);
    setFailedRetrySummary(null);
  }, [refreshItems]);
  useEffect(() => {
    setDirectoryView(null);
    setFilePreview(null);
    setChunkPreview(null);
    setSettingsOpen(false);
  }, [activeId]);
  const bindWorkspaceBase = useCallback(async (baseId: string) => {
    if (!workspaceCwd?.trim()) return;
    const boundBaseIds = await invoke<string[]>("knowledge-base:workspace-binding:set", {
      workspaceCwd,
      baseIds: [baseId],
    });
    const boundBaseId = boundBaseIds[0] ?? null;
    setWorkspaceBoundBaseId(boundBaseId);
    if (boundBaseId) onBound?.(boundBaseId);
  }, [onBound, workspaceCwd]);
  const unbindWorkspaceBase = useCallback(async () => {
    if (!workspaceCwd?.trim()) return;
    await invoke<string[]>("knowledge-base:workspace-binding:set", {
      workspaceCwd,
      baseIds: [],
    });
    setWorkspaceBoundBaseId(null);
  }, [workspaceCwd]);
  useEffect(() => {
    if (
      !open ||
      (!directoryView && !items.some((item) => item.status === "processing"))
    )
      return;
    const timer = window.setInterval(() => {
      void refreshItems();
      void refresh();
    }, 1000);
    return () => window.clearInterval(timer);
  }, [directoryView, items, open, refresh, refreshItems]);
  if (!open) return null;
  const recall = async () => {
    if (!activeId || !query.trim()) return;
    setSearching(true);
    try {
      setHits(
        await invoke<Hit[]>("knowledge-base:search", {
          baseIds: [activeId],
          query: query.trim(),
          topK: active?.documentCount ?? 6,
        }),
      );
    } finally {
      setSearching(false);
    }
  };
  const deleteItems = async () => {
    if (
      !activeId ||
      !selected.length ||
      !confirm(`删除选中的 ${selected.length} 项？`)
    )
      return;
    await invoke("knowledge-base:delete-items", {
      baseId: activeId,
      itemIds: selected,
    });
    await refresh();
    await refreshItems();
  };
  const handlePreviewItem = async (item: Item) => {
    if (!activeId) return;
    setChunkPreview(null);
    setFilePreview({ name: item.name, status: "loading" });
    try {
      const preview = await invoke<Omit<KnowledgeFilePreviewValue, "status">>(
        "knowledge-base:item-preview",
        { baseId: activeId, itemId: item.id },
      );
      setFilePreview({ ...preview, status: "ready" });
    } catch (reason) {
      setFilePreview({
        name: item.name,
        status: "error",
        error: reason instanceof Error ? reason.message : String(reason),
      });
    }
  };
  const handleOpenChunks = async (item: Item) => {
    if (!activeId) return;
    setFilePreview(null);
    setChunkPreview({ name: item.name, status: "loading" });
    try {
      const chunks = await invoke<KnowledgeChunk[]>(
        "knowledge-base:item-chunks",
        { baseId: activeId, itemId: item.id },
      );
      setChunkPreview({ name: item.name, status: "ready", chunks });
    } catch (reason) {
      setChunkPreview({
        name: item.name,
        status: "error",
        error: reason instanceof Error ? reason.message : String(reason),
      });
    }
  };
  const handleItemAction = async (
    action: "preview" | "chunks" | "reindex" | "sync-directory" | "delete",
    item: Item,
  ) => {
    if (!activeId) return;
    if (action === "preview") {
      await handlePreviewItem(item);
      return;
    }
    if (action === "chunks") {
      await handleOpenChunks(item);
      return;
    }
    if (action === "delete") {
      if (!confirm(`删除“${item.name}”？`)) return;
      await invoke("knowledge-base:delete-items", {
        baseId: activeId,
        itemIds: [item.id],
      });
      await refresh();
      await refreshItems();
      return;
    }
    const directoryRescan = action === "sync-directory";
    if (
      directoryRescan &&
      !confirm(`重新扫描“${item.name}”？目录内原有索引将按当前文件重新构建。`)
    )
      return;
    setReindexingId(item.id);
    try {
      await invoke(
        directoryRescan
          ? "knowledge-base:reindex-directory"
          : "knowledge-base:reindex-item",
        directoryRescan
          ? {
              baseId: activeId,
              directoryId: item.id,
              traceId: crypto.randomUUID(),
            }
          : {
              baseId: activeId,
              itemId: item.id,
              traceId: crypto.randomUUID(),
            },
      );
      await refresh();
      await refreshItems();
    } catch (reason) {
      window.alert(
        `${directoryRescan ? "重新扫描目录" : "重新索引"}失败：${reason instanceof Error ? reason.message : String(reason)}`,
      );
    } finally {
      setReindexingId(null);
    }
  };
  const handleActivateItem = async (item: Item) => {
    if (!activeId) return;
    setSelected([]);
    if (item.type === "directory") {
      if (!directoryView) {
        setDirectoryView({
          baseId: activeId,
          rootId: item.id,
          rootName: item.name,
          browsePath: "",
        });
        return;
      }
      setDirectoryView({
        ...directoryView,
        browsePath: item.browsePath ?? directoryView.browsePath,
      });
      return;
    }
    await handlePreviewItem(item);
  };
  const handleNavigateUp = () => {
    if (!directoryView) return;
    setSelected([]);
    if (!directoryView.browsePath) {
      setDirectoryView(null);
      return;
    }
    const segments = directoryView.browsePath.split("/");
    segments.pop();
    setDirectoryView({ ...directoryView, browsePath: segments.join("/") });
  };
  const handleRetryFailed = async () => {
    if (!activeId || !directoryView || retryingFailed) return;
    setRetryingFailed(true);
    setFailedRetrySummary(null);
    try {
      const result = await invoke<FailedRetryResult>(
        "knowledge-base:reindex-failed",
        {
          baseId: activeId,
          directoryId: directoryView.rootId,
          browsePath: directoryView.browsePath,
          traceId: crypto.randomUUID(),
        },
      );
      setFailedRetrySummary(
        result.failed > 0
          ? `成功 ${result.succeeded} 项，仍失败 ${result.failed} 项`
          : result.total > 0
            ? `已重试 ${result.succeeded} 项`
            : "没有需要重试的失败项",
      );
      await refresh();
      await refreshItems();
    } catch (reason) {
      window.alert(
        `失败索引重试异常：${reason instanceof Error ? reason.message : String(reason)}`,
      );
    } finally {
      setRetryingFailed(false);
    }
  };
  const save = async (patch: Partial<Base>) => {
    if (!activeId) return;
    const value = await invoke<Base>("knowledge-base:update", {
      baseId: activeId,
      patch,
    });
    setBases((all) => all.map((base) => (base.id === value.id ? value : base)));
  };
  const commitName = async (value: string) => {
    if (!active || renameInFlightRef.current) return;
    const name = value.trim();
    if (!name) {
      setEditingName(active.name);
      return;
    }
    if (name === active.name) {
      setEditingName(null);
      return;
    }
    renameInFlightRef.current = true;
    setRenaming(true);
    try {
      await save({ name });
      setEditingName(null);
    } catch (reason) {
      window.alert(
        `重命名失败：${reason instanceof Error ? reason.message : String(reason)}`,
      );
    } finally {
      renameInFlightRef.current = false;
      setRenaming(false);
    }
  };
  return (
    <AppModalOverlay
      className="z-[40000] flex overflow-hidden bg-[#F5F6F8] text-[#1D2129]"
      aria-label="知识库"
    >
      <aside className="flex w-[286px] shrink-0 flex-col border-r border-[#E5E6EB] bg-[#EEF0F3] px-4 py-4">
        <button
          onClick={onClose}
          className="mb-6 flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[14px] font-bold hover:bg-white/70"
        >
          <ArrowLeft className="h-4 w-4" />
          返回聊天
        </button>
        <div className="flex items-center px-2">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-accent-subtle">
            <BookOpen className="h-4 w-4 text-accent" />
          </span>
          <strong className="ml-2 flex-1 text-[17px]">{selectionMode ? "关联知识库" : "知识库"}</strong>
          <button
            onClick={() => setCreateOpen(true)}
            className="rounded-lg p-1.5 hover:bg-white"
          >
            <Plus className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-3 min-h-0 flex-1 space-y-1 overflow-auto">
          {bases.map((base) => (
            <button
              key={base.id}
              onClick={() => {
                setActiveId(base.id);
                setTab("sources");
                setDirectoryView(null);
                setFilePreview(null);
                setChunkPreview(null);
              }}
              className={`flex h-10 w-full items-center rounded-lg px-3 text-left ${activeId === base.id ? "bg-[#DDE0E7]" : "hover:bg-white/70"}`}
            >
              <span className="truncate text-sm font-semibold">
                {base.name}
              </span>
            </button>
          ))}
        </div>
      </aside>
      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden px-6 pt-4">
        {!filePreview && !chunkPreview && (
          <header className="flex shrink-0 items-center gap-2 border-b border-black/8 pb-3">
            <div className="min-w-0 flex-1">
              {active && editingName !== null ? (
                <input
                  autoFocus
                  disabled={renaming}
                  aria-label="知识库名称"
                  value={editingName}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setEditingName(event.target.value)}
                  onBlur={(event) => {
                    if (skipRenameBlurRef.current) {
                      skipRenameBlurRef.current = false;
                      return;
                    }
                    void commitName(event.currentTarget.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      skipRenameBlurRef.current = true;
                      setEditingName(null);
                      event.currentTarget.blur();
                    }
                  }}
                  className="h-8 w-full max-w-[420px] rounded-md border border-accent/40 bg-white px-2 text-lg font-bold text-ink-900 outline-none focus:ring-2 focus:ring-accent/20 disabled:opacity-60"
                />
              ) : (
                <button
                  disabled={!active}
                  aria-label={active ? "修改知识库名称" : undefined}
                  title={active ? "点击修改名称" : undefined}
                  onClick={() => active && setEditingName(active.name)}
                  className="-ml-1 max-w-full cursor-text truncate rounded-md px-1 text-left text-lg font-bold text-ink-900 hover:bg-surface-secondary disabled:cursor-default disabled:hover:bg-transparent"
                >
                  {active?.name ?? "创建第一个知识库"}
                </button>
              )}
              {active && (
                <div className="mt-1 flex items-center gap-2">
                  <p className="text-[11px] text-muted">
                    更新于 {new Date(active.updatedAt).toLocaleString()}
                  </p>
                  {workspaceCwd?.trim() && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => void bindWorkspaceBase(active.id)}
                        className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${workspaceBoundBaseId === active.id ? "bg-accent-subtle text-accent" : "bg-surface-secondary text-muted hover:text-ink-800"}`}
                      >
                        {workspaceBoundBaseId === active.id ? "已关联到此工作区" : "关联到此工作区"}
                      </button>
                      {workspaceBoundBaseId && (
                        <button
                          type="button"
                          onClick={() => void unbindWorkspaceBase()}
                          className="rounded px-1.5 py-0.5 text-[11px] font-medium text-muted hover:bg-error-light hover:text-error"
                        >
                          解绑
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
            {active && (
              <>
                <button
                  onClick={() => setTab("recall")}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm ${tab === "recall" ? "bg-accent-subtle text-accent" : "hover:bg-surface-secondary"}`}
                >
                  <FlaskConical className="h-4 w-4" />
                  召回测试
                </button>
                <button
                  aria-label="知识库设置"
                  onClick={() => setSettingsOpen(true)}
                  className="rounded-lg p-1.5 hover:bg-surface-secondary"
                >
                  <Settings2 className="h-4 w-4" />
                </button>
              </>
            )}
          </header>
        )}
        {filePreview ? (
          <KnowledgeFilePreview
            value={filePreview}
            onBack={() => setFilePreview(null)}
          />
        ) : chunkPreview ? (
          <KnowledgeChunkPreview
            value={chunkPreview}
            onBack={() => setChunkPreview(null)}
          />
        ) : !active ? (
          <div className="grid flex-1 place-items-center">
            <button
              onClick={() => setCreateOpen(true)}
              className="rounded-xl bg-accent px-5 py-3 font-semibold text-white"
            >
              创建知识库
            </button>
          </div>
        ) : tab === "sources" ? (
          <section className="flex min-h-0 flex-1 flex-col py-3">
            <div
              className={`mb-2 flex min-h-8 items-center gap-2 ${directoryView ? "justify-start" : "justify-end"}`}
            >
              {directoryView ? (
                <>
                  <button
                    type="button"
                    onClick={handleNavigateUp}
                    className="inline-flex items-center gap-1 px-1 py-1 text-sm text-ink-700 opacity-70 transition-opacity hover:opacity-100"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    返回上级
                  </button>
                  <span
                    className="min-w-0 flex-1 truncate text-sm text-muted"
                    title={directoryView.browsePath || directoryView.rootName}
                  >
                    {directoryView.browsePath.split("/").at(-1) ||
                      directoryView.rootName}
                  </span>
                  {failedRetrySummary && (
                    <span className="text-xs text-muted">
                      {failedRetrySummary}
                    </span>
                  )}
                  {items.some(
                    (item) => item.status === "failed" || Boolean(item.error),
                  ) && (
                    <button
                      type="button"
                      disabled={retryingFailed}
                      onClick={() => void handleRetryFailed()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-black/8 bg-white px-3 py-1.5 text-sm text-ink-700 transition-colors hover:bg-surface-secondary disabled:cursor-wait disabled:opacity-60"
                    >
                      <RotateCcw
                        className={`h-4 w-4 ${retryingFailed ? "animate-spin" : ""}`}
                      />
                      {retryingFailed ? "重试中…" : "一键重试失败索引"}
                    </button>
                  )}
                </>
              ) : (
                <>
                  {selected.length > 0 && (
                    <button
                      onClick={() => void deleteItems()}
                      className="inline-flex items-center gap-2 rounded-lg border border-error/20 px-3 py-1.5 text-sm text-error"
                    >
                      <Trash2 className="h-4 w-4" />
                      删除 ({selected.length})
                    </button>
                  )}
                  <AddDataSourceMenu
                    baseId={active.id}
                    onAdded={() => {
                      void refresh();
                      void refreshItems();
                    }}
                    onTextSource={setAddSourceType}
                  />
                </>
              )}
            </div>
            <div className="min-h-0 flex-1 overflow-auto rounded-lg border border-black/8 bg-white">
              <div className="grid grid-cols-[44px_1fr_120px_120px_170px_40px] bg-surface-secondary px-3 py-2 text-xs font-semibold text-muted">
                <span />
                <span>名称</span>
                <span>类型</span>
                <span>状态</span>
                <span>更新时间</span>
                <span />
              </div>
              {items.map((item) => (
                <div
                  key={item.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => void handleActivateItem(item)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      void handleActivateItem(item);
                    }
                  }}
                  className="group/row grid cursor-pointer grid-cols-[44px_1fr_120px_120px_170px_40px] items-center border-t border-black/6 px-3 py-2 text-sm transition-colors hover:bg-surface-secondary focus-visible:bg-surface-secondary focus-visible:outline-none"
                >
                  <span onClick={(event) => event.stopPropagation()}>
                    {!item.virtual && (
                      <input
                        type="checkbox"
                        aria-label={`选择 ${item.name}`}
                        checked={selected.includes(item.id)}
                        onChange={() =>
                          setSelected((ids) =>
                            ids.includes(item.id)
                              ? ids.filter((id) => id !== item.id)
                              : [...ids, item.id],
                          )
                        }
                      />
                    )}
                  </span>
                  <span className="flex min-w-0 items-center gap-2 font-medium">
                    <span className="grid h-6 w-6 shrink-0 place-items-center rounded bg-surface-secondary">
                      {item.type === "directory" ? (
                        <Folder className="h-3.5 w-3.5 text-accent" />
                      ) : (
                        <FileText className="h-3.5 w-3.5 text-info" />
                      )}
                    </span>
                    <span className="truncate">{item.name}</span>
                    {item.type === "directory" && !item.virtual && (
                      <span className="shrink-0 rounded bg-surface-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted">
                        自动同步
                      </span>
                    )}
                  </span>
                  <span className="text-muted">
                    {
                      {
                        file: "文件",
                        directory: "目录",
                        url: "网址",
                        note: "笔记",
                      }[item.type]
                    }
                  </span>
                  <ItemStatus item={item} />
                  <span className="text-muted">
                    {item.type === "directory" && item.lastSyncedAt
                      ? `同步于 ${new Date(item.lastSyncedAt).toLocaleString()}`
                      : new Date(item.createdAt).toLocaleString()}
                  </span>
                  <span
                    className="flex items-center justify-center"
                    onClick={(event) => event.stopPropagation()}
                  >
                    {!item.virtual && (
                      <KnowledgeRowActionsMenu
                        itemName={item.name}
                        status={item.status}
                        busy={reindexingId === item.id}
                        itemType={item.type}
                        onAction={(action) =>
                          void handleItemAction(action, item)
                        }
                      />
                    )}
                  </span>
                </div>
              ))}
              {items.length === 0 && (
                <div className="grid h-40 place-items-center text-sm text-muted">
                  {directoryView ? "该目录暂无知识文件" : "暂无数据源"}
                </div>
              )}
            </div>
          </section>
        ) : tab === "recall" ? (
          <section className="min-h-0 flex-1 overflow-auto py-6">
            <div className="mx-auto max-w-4xl">
              <div className="flex gap-2">
                <div className="flex h-11 flex-1 items-center gap-2 rounded-xl border border-black/10 bg-white px-3">
                  <Search className="h-4 w-4 text-muted" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void recall();
                    }}
                    placeholder="输入问题测试召回效果"
                    className="flex-1 outline-none"
                  />
                </div>
                <button
                  onClick={() => void recall()}
                  className="rounded-xl bg-accent px-5 text-sm font-semibold text-white"
                >
                  {searching ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    "测试"
                  )}
                </button>
              </div>
              <div className="mt-5 space-y-3">
                {hits.map((hit, i) => (
                  <article
                    key={`${hit.itemId}-${i}`}
                    className="rounded-xl border border-black/8 bg-white p-4"
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <span className="flex-1">{hit.name}</span>
                      <span className="rounded-md bg-surface-secondary px-2 py-1 font-mono text-[11px] font-medium text-ink-600">
                        Score {hit.score.toFixed(4)}
                      </span>
                      <span className="text-muted">#{i + 1}</span>
                    </div>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-ink-600">
                      {hit.text}
                    </p>
                  </article>
                ))}
              </div>
            </div>
          </section>
        ) : null}
      </main>
      {createOpen && (
        <CreateBaseDialog
          onClose={() => setCreateOpen(false)}
          onCreated={(base) => {
            setCreateOpen(false);
            void refresh();
            setActiveId(base.id);
          }}
        />
      )}{" "}
      {addSourceType && activeId && (
        <AddSourceDialog
          key={addSourceType}
          baseId={activeId}
          initialType={addSourceType}
          onClose={() => setAddSourceType(null)}
          onAdded={() => {
            setAddSourceType(null);
            void refresh();
            void refreshItems();
          }}
        />
      )}
      {settingsOpen && active && (
        <KnowledgeRagConfigPanel
          base={active}
          onClose={() => setSettingsOpen(false)}
          onSave={async (patch) => {
            await save(patch as Partial<Base>);
          }}
        />
      )}
    </AppModalOverlay>
  );
}
