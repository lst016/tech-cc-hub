import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CalendarClock,
  CheckSquare,
  ChevronDown,
  ClipboardList,
  ExternalLink,
  FolderOpen,
  Link2,
  ListChecks,
  Loader2,
  LogIn,
  Play,
  RefreshCw,
  Settings2,
  Star,
  TriangleAlert,
  Unlink,
} from "lucide-react";

import type {
  ProjectBindingView,
  ProjectWorkspaceMap,
} from "../../electron/libs/teambtion-task/project-workspace-map-store";
import type {
  BoardPendingGroup,
  BoardPendingKind,
  BoardTaskItem,
  BoardTaskSummary,
  TaskBoardProvider,
} from "../../electron/libs/teambtion-task/task-board-types";
import { FEISHU_PROJECT_MCP_CONFIG_URL } from "../../electron/libs/teambtion-task/task-board-types";
import { useAppStore } from "../store/useAppStore";
import {
  buildBugFixSessionTitleHint,
  buildBugFixWorkflowPrompt,
  isBugLikeTask,
} from "./task-board/build-bug-fix-prompt";
import {
  buildFeishuBugFixSessionTitleHint,
  buildFeishuBugFixWorkflowPrompt,
} from "./task-board/build-feishu-bug-fix-prompt";
import {
  buildFeishuProjectSessionTitleHint,
  buildFeishuProjectWorkflowPrompt,
} from "./task-board/build-feishu-project-workflow-prompt";
import {
  buildRequirementSessionTitleHint,
  buildRequirementWorkflowPrompt,
} from "./task-board/build-requirement-workflow-prompt";
import {
  buildPendingFillPrompt,
  buildPendingFillSessionTitleHint,
  isPendingFillKind,
} from "./task-board/build-pending-fill-prompt";
import { injectRequirementBody } from "./task-board/inject-requirement-body";
import type { BoardTaskRequirementDetail } from "../../electron/libs/teambtion-task/task-requirement-detail";

type ProjectRef = {
  projectId: string;
  projectName?: string;
};

const PROVIDER_STORAGE_KEY = "tech-cc-hub.task-board.provider";
/** 短时间切换数据源时复用汇总，避免每次都打 MCP */
const SUMMARY_CACHE_TTL_MS = 60_000;

type ProviderSummaryCache = {
  summary: BoardTaskSummary;
  bindings: ProjectBindingView[];
  fetchedAt: number;
};

function readStoredProvider(): TaskBoardProvider {
  try {
    const value = window.localStorage.getItem(PROVIDER_STORAGE_KEY);
    return value === "feishu-project" ? "feishu-project" : "tb";
  } catch {
    return "tb";
  }
}

function taskKey(task: BoardTaskItem): string {
  return task.taskId?.trim() || `content:${task.taskContent || ""}`;
}

function formatDate(value?: string): string {
  if (!value) return "—";
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return value;
  const d = new Date(ts);
  const now = new Date();
  const isSameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString("zh-CN", {
    year: isSameYear ? undefined : "numeric",
    month: "2-digit",
    day: "2-digit",
  });
}

function formatOverdue(value?: string): string {
  if (!value) return "—";
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return value;
  const days = Math.floor((Date.now() - ts) / (24 * 60 * 60 * 1000));
  if (days <= 0) return "今日截止";
  return `逾期 ${days} 天`;
}

function basenamePath(cwd: string): string {
  const normalized = cwd.replace(/[\\/]+$/, "");
  const parts = normalized.split(/[\\/]/);
  return parts[parts.length - 1] || cwd;
}

function pickDefaultMap(maps: ProjectWorkspaceMap[]): ProjectWorkspaceMap | undefined {
  if (maps.length === 0) return undefined;
  return maps.find((item) => item.isDefault) ?? maps[0];
}

function mapLabel(map: ProjectWorkspaceMap): string {
  return map.label?.trim() || basenamePath(map.workspaceCwd);
}

function providerLabel(provider: TaskBoardProvider): string {
  return provider === "feishu-project" ? "飞书项目" : "Teambition";
}

function buildMapsByProjectId(
  bindings: ProjectBindingView[],
  provider: TaskBoardProvider,
): Map<string, ProjectWorkspaceMap[]> {
  const next = new Map<string, ProjectWorkspaceMap[]>();
  for (const binding of bindings) {
    const ref = binding.refs.find((item) => item.provider === provider);
    if (!ref) continue;
    next.set(
      ref.projectId,
      binding.workspaces.map((workspace) => ({
        ...workspace,
        bindingId: binding.bindingId,
        projectId: ref.projectId,
        projectName: ref.projectName || binding.displayName || workspace.projectName,
      })),
    );
  }
  return next;
}

function collectProjectsFromSummary(summary: BoardTaskSummary): ProjectRef[] {
  const byId = new Map<string, ProjectRef>();
  const absorb = (items: BoardTaskItem[]) => {
    for (const item of items) {
      const projectId = item.projectId?.trim();
      if (!projectId) continue;
      const existing = byId.get(projectId);
      const projectName = item.projectName?.trim() || undefined;
      if (!existing) {
        byId.set(projectId, { projectId, projectName });
      } else if (!existing.projectName && projectName) {
        existing.projectName = projectName;
      }
    }
  };
  absorb(summary.executing);
  absorb(summary.today);
  absorb(summary.overdue);
  absorb(summary.defects ?? []);
  for (const group of summary.pending) absorb(group.items);
  return Array.from(byId.values());
}

function TaskRow({
  task,
  overdue,
  projectMaps,
  selectable,
  selected,
  launched,
  onToggle,
}: {
  task: BoardTaskItem;
  overdue?: boolean;
  projectMaps: ProjectWorkspaceMap[];
  selectable?: boolean;
  selected?: boolean;
  launched?: boolean;
  onToggle?: (key: string) => void;
}) {
  const key = taskKey(task);
  const preferred = pickDefaultMap(projectMaps);
  return (
    <tr className="border-t border-black/5 hover:bg-black/[0.015]">
      {selectable ? (
        <td className="px-2 py-2 align-top">
          <input
            type="checkbox"
            checked={Boolean(selected)}
            onChange={() => onToggle?.(key)}
            className="mt-1 h-3.5 w-3.5 rounded border-black/20 text-accent focus:ring-accent/30"
            aria-label="选择任务"
          />
        </td>
      ) : null}
      <td className="px-3 py-2 align-top">
        <div className="flex items-start gap-2">
          {overdue ? (
            <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-error" />
          ) : (
            <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
          )}
          <div className="min-w-0 flex-1">
            <span className="text-sm text-ink-800 line-clamp-2">{task.taskContent || "（无标题）"}</span>
            {launched ? (
              <div className="mt-1 inline-flex items-center gap-1 rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                <Play className="h-2.5 w-2.5" />
                已启动会话
              </div>
            ) : null}
          </div>
        </div>
      </td>
      <td className="px-3 py-2 align-top text-xs text-muted">
        <div className="truncate">{task.projectName || "—"}</div>
        {preferred ? (
          <div className="mt-0.5 truncate text-[10px] text-accent" title={preferred.workspaceCwd}>
            {projectMaps.length > 1
              ? `${mapLabel(preferred)} · 共 ${projectMaps.length} 仓`
              : mapLabel(preferred)}
          </div>
        ) : task.projectId ? (
          <div className="mt-0.5 text-[10px] text-ink-400">未绑定工作区</div>
        ) : null}
      </td>
      <td className="px-3 py-2 align-top text-xs text-muted">{task.sprintName || "—"}</td>
      <td className="px-3 py-2 align-top text-xs text-muted">{task.taskStatusName || "—"}</td>
      <td className="px-3 py-2 align-top text-xs">
        <span className={overdue ? "text-error font-medium" : "text-muted"}>
          {overdue ? formatOverdue(task.dueDate) : formatDate(task.dueDate)}
        </span>
      </td>
      <td className="px-3 py-2 align-top text-right">
        {task.viewUrl ? (
          <a
            href={task.viewUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            查看 <ExternalLink className="h-3 w-3" />
          </a>
        ) : null}
      </td>
    </tr>
  );
}

function TaskTable({
  items,
  overdue,
  mapsByProjectId,
  selectable,
  selectedKeys,
  launchedKeys,
  onToggle,
  middleColumnLabel = "迭代",
}: {
  items: BoardTaskItem[];
  overdue?: boolean;
  mapsByProjectId: Map<string, ProjectWorkspaceMap[]>;
  selectable?: boolean;
  selectedKeys?: Set<string>;
  launchedKeys?: Set<string>;
  onToggle?: (key: string) => void;
  middleColumnLabel?: string;
}) {
  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-black/10 bg-white/50 px-4 py-8 text-center text-sm text-muted">
        暂无任务 🎉
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-lg border border-black/8 bg-white">
      <table className="w-full table-fixed">
        <colgroup>
          {selectable ? <col className="w-[4%]" /> : null}
          <col className={selectable ? "w-[38%]" : "w-[42%]"} />
          <col className="w-[16%]" />
          <col className="w-[14%]" />
          <col className="w-[12%]" />
          <col className="w-[10%]" />
          <col className="w-[6%]" />
        </colgroup>
        <thead className="bg-ink-900/[0.02] text-[11px] font-semibold uppercase tracking-wide text-muted">
          <tr>
            {selectable ? <th className="px-2 py-2 text-left" /> : null}
            <th className="px-3 py-2 text-left">任务</th>
            <th className="px-3 py-2 text-left">项目</th>
            <th className="px-3 py-2 text-left">{middleColumnLabel}</th>
            <th className="px-3 py-2 text-left">状态</th>
            <th className="px-3 py-2 text-left">{overdue ? "逾期" : "截止"}</th>
            <th className="px-3 py-2 text-right">操作</th>
          </tr>
        </thead>
        <tbody>
          {items.map((task) => {
            const key = taskKey(task);
            const projectId = task.projectId?.trim();
            const projectMaps = projectId ? (mapsByProjectId.get(projectId) ?? []) : [];
            return (
              <TaskRow
                key={key}
                task={task}
                overdue={overdue}
                projectMaps={projectMaps}
                selectable={selectable}
                selected={selectedKeys?.has(key)}
                launched={launchedKeys?.has(key)}
                onToggle={onToggle}
              />
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ProjectWorkspaceMapSection({
  provider,
  projects,
  bindings,
  busyProjectId,
  onAdd,
  onSetDefault,
  onUnbind,
  onLinkOtherProvider,
}: {
  provider: TaskBoardProvider;
  projects: ProjectRef[];
  bindings: ProjectBindingView[];
  busyProjectId: string | null;
  onAdd: (project: ProjectRef) => void;
  onSetDefault: (mapId: string, projectId: string) => void;
  onUnbind: (mapId: string, projectId: string) => void;
  onLinkOtherProvider: (binding: ProjectBindingView, project: ProjectRef) => void;
}) {
  const mapsByProjectId = useMemo(() => buildMapsByProjectId(bindings, provider), [bindings, provider]);
  const otherProvider: TaskBoardProvider = provider === "tb" ? "feishu-project" : "tb";

  const rows = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<ProjectRef & {
      workspaces: ProjectWorkspaceMap[];
      binding?: ProjectBindingView;
      fromTasks: boolean;
    }> = [];

    for (const project of projects) {
      seen.add(project.projectId);
      const binding = bindings.find((item) => (
        item.refs.some((ref) => ref.provider === provider && ref.projectId === project.projectId)
      ));
      list.push({
        ...project,
        workspaces: mapsByProjectId.get(project.projectId) ?? [],
        binding,
        fromTasks: true,
      });
    }

    for (const binding of bindings) {
      const ref = binding.refs.find((item) => item.provider === provider);
      if (!ref || seen.has(ref.projectId)) continue;
      list.push({
        projectId: ref.projectId,
        projectName: ref.projectName || binding.displayName,
        workspaces: binding.workspaces,
        binding,
        fromTasks: false,
      });
    }

    return list.sort((a, b) => {
      const aBound = a.workspaces.length > 0 ? 1 : 0;
      const bBound = b.workspaces.length > 0 ? 1 : 0;
      if (aBound !== bBound) return aBound - bBound;
      const an = (a.projectName || a.projectId).toLowerCase();
      const bn = (b.projectName || b.projectId).toLowerCase();
      return an.localeCompare(bn, "zh-CN");
    });
  }, [projects, bindings, mapsByProjectId, provider]);

  const boundCount = rows.filter((row) => row.workspaces.length > 0).length;
  const unboundCount = rows.length - boundCount;
  const workspaceCount = bindings.reduce((sum, item) => sum + item.workspaces.length, 0);
  const [expanded, setExpanded] = useState(false);

  return (
    <section>
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        className="mb-1.5 flex w-full items-center gap-1.5 text-left"
        aria-expanded={expanded}
      >
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform ${expanded ? "" : "-rotate-90"}`}
        />
        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-accent" />
        <span className="text-[13px] font-semibold text-ink-900">项目工作区映射</span>
        <span className="text-[11px] font-normal text-muted">
          ({boundCount}/{rows.length} 项目 · {workspaceCount} 仓
          {unboundCount > 0 ? ` · ${unboundCount} 未绑定` : ""})
        </span>
      </button>
      {expanded ? (
        <>
          <p className="mb-2 text-[11px] leading-5 text-muted">
            Teambition 与飞书项目 ID 不同，但可挂到同一绑定共享本地仓库。当前视角：{providerLabel(provider)}。
            未绑定项目优先展示，执行优先用默认仓。
          </p>
          {rows.length === 0 ? (
            <div className="rounded-lg border border-dashed border-black/10 bg-white/50 px-4 py-6 text-center text-sm text-muted">
              当前任务暂无项目信息，绑定后会出现在这里
            </div>
          ) : (
            <div className="max-h-56 overflow-y-auto overflow-x-hidden rounded-lg border border-black/8 bg-white">
              <ul className="divide-y divide-black/5">
                {rows.map((row) => {
                  const busy = busyProjectId === row.projectId;
                  const otherRef = row.binding?.refs.find((ref) => ref.provider === otherProvider);
                  return (
                    <li key={row.projectId} className="px-3 py-2.5">
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm text-ink-800">
                            {row.projectName || "（未命名项目）"}
                          </div>
                          <div className="mt-0.5 truncate text-[10px] text-ink-400" title={row.projectId}>
                            {providerLabel(provider)} · {row.projectId}
                            {!row.fromTasks ? " · 仅本地映射" : ""}
                          </div>
                          {otherRef ? (
                            <div className="mt-0.5 truncate text-[10px] text-accent" title={otherRef.projectId}>
                              已关联 {providerLabel(otherProvider)} · {otherRef.projectName || otherRef.projectId}
                            </div>
                          ) : row.binding ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => row.binding && onLinkOtherProvider(row.binding, row)}
                              className="mt-1 text-[10px] font-medium text-accent hover:underline disabled:opacity-50"
                            >
                              关联 {providerLabel(otherProvider)} 项目 ID
                            </button>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onAdd(row)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-black/8 bg-white px-2 py-1 text-[11px] font-medium text-ink-700 hover:bg-ink-900/[0.03] disabled:opacity-50"
                        >
                          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />}
                          {row.workspaces.length > 0 ? "添加工作区" : "绑定"}
                        </button>
                      </div>

                      {row.workspaces.length === 0 ? (
                        <div className="mt-2 text-[11px] text-muted">未绑定本地工作区</div>
                      ) : (
                        <ul className="mt-2 space-y-1.5">
                          {row.workspaces.map((workspace) => (
                            <li
                              key={workspace.id}
                              className="flex items-start gap-2 rounded-lg border border-black/5 bg-ink-900/[0.015] px-2.5 py-1.5"
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 text-[12px] text-ink-800">
                                  <span className="truncate font-medium">{mapLabel(workspace)}</span>
                                  {workspace.isDefault ? (
                                    <span className="shrink-0 rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-medium text-accent">
                                      默认
                                    </span>
                                  ) : null}
                                </div>
                                <div className="mt-0.5 truncate text-[10px] text-muted" title={workspace.workspaceCwd}>
                                  {workspace.workspaceCwd}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-1">
                                {!workspace.isDefault ? (
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => onSetDefault(workspace.id, row.projectId)}
                                    className="inline-flex items-center gap-1 rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-medium text-ink-700 hover:bg-ink-900/[0.03] disabled:opacity-50"
                                    title="设为默认工作区"
                                  >
                                    <Star className="h-3 w-3" />
                                    默认
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => onUnbind(workspace.id, row.projectId)}
                                  className="inline-flex items-center gap-1 rounded-full border border-black/8 bg-white px-2 py-0.5 text-[10px] font-medium text-ink-700 hover:bg-ink-900/[0.03] disabled:opacity-50"
                                >
                                  <Unlink className="h-3 w-3" />
                                  解除
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </>
      ) : (
        <p className="text-[11px] leading-5 text-muted">
          {unboundCount > 0
            ? `已收起 · ${unboundCount} 个项目未绑定，点击展开优先处理`
            : "已收起 · 点击展开管理项目与本地仓库映射"}
        </p>
      )}
    </section>
  );
}

export const TaskBoardPanel = memo(function TaskBoardPanel({
  active = true,
}: {
  /** 右侧栏未选中任务 tab 时为 false：不挂载重 DOM，避免 Usage 流式刷新拖垮输入 */
  active?: boolean;
}) {
  const setPendingStart = useAppStore((state) => state.setPendingStart);
  const setGlobalError = useAppStore((state) => state.setGlobalError);
  const [provider, setProvider] = useState<TaskBoardProvider>(() => readStoredProvider());
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<BoardTaskSummary | null>(null);
  const [bindings, setBindings] = useState<ProjectBindingView[]>([]);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [launchedKeys, setLaunchedKeys] = useState<Set<string>>(new Set());
  const [executing, setExecuting] = useState(false);
  const executeLockRef = useRef(false);
  const [executeHint, setExecuteHint] = useState<string | null>(null);
  const [requirementSupplement, setRequirementSupplement] = useState<{
    title: string;
    draft: string;
    fetched: boolean;
    thin: boolean;
    error?: string;
  } | null>(null);
  const requirementSupplementResolverRef = useRef<((value: string | null) => void) | null>(null);
  const [pendingBind, setPendingBind] = useState<{
    project: ProjectRef;
    cwd: string;
    label: string;
  } | null>(null);
  const [workspacePick, setWorkspacePick] = useState<{
    taskKey: string;
    projectId: string;
    candidates: ProjectWorkspaceMap[];
    selectedMapId: string;
  } | null>(null);
  const summaryCacheRef = useRef<Partial<Record<TaskBoardProvider, ProviderSummaryCache>>>({});

  const readCache = useCallback((target: TaskBoardProvider): ProviderSummaryCache | null => {
    const cached = summaryCacheRef.current[target];
    if (!cached) return null;
    if (Date.now() - cached.fetchedAt > SUMMARY_CACHE_TTL_MS) return null;
    return cached;
  }, []);

  const writeCache = useCallback((
    target: TaskBoardProvider,
    next: { summary: BoardTaskSummary; bindings: ProjectBindingView[] },
  ) => {
    summaryCacheRef.current[target] = {
      summary: next.summary,
      bindings: next.bindings,
      fetchedAt: Date.now(),
    };
  }, []);

  const switchProvider = useCallback((next: TaskBoardProvider) => {
    if (next === provider) return;
    setProvider(next);
    try {
      window.localStorage.setItem(PROVIDER_STORAGE_KEY, next);
    } catch {
      // ignore
    }
    setSelectedKeys(new Set());
    setLaunchedKeys(new Set());
    setExecuteHint(null);
    setWorkspacePick(null);
    setPendingBind(null);
    setMapError(null);

    const cached = readCache(next);
    if (cached) {
      // 短时间切回：直接用缓存，不闪 loading、不重新打 MCP
      setSummary(cached.summary);
      setBindings(cached.bindings);
      setLoading(false);
      return;
    }
    setLoading(true);
    setSummary(null);
  }, [provider, readCache]);

  const load = useCallback(async (opts?: {
    quiet?: boolean;
    provider?: TaskBoardProvider;
    force?: boolean;
  }) => {
    const activeProvider = opts?.provider ?? provider;
    if (!opts?.force) {
      const cached = readCache(activeProvider);
      if (cached) {
        setSummary(cached.summary);
        setBindings(cached.bindings);
        setLoading(false);
        return;
      }
    }
    if (!opts?.quiet) setLoading(true);
    setMapError(null);
    try {
      const [data, projectBindings] = await Promise.all([
        window.electron.getTaskBoardSummary({ provider: activeProvider }),
        window.electron.listTaskBoardProjectBindings().catch((error: unknown) => {
          setMapError(error instanceof Error ? error.message : String(error));
          return [] as ProjectBindingView[];
        }),
      ]);
      setSummary(data);
      setBindings(projectBindings);
      writeCache(activeProvider, { summary: data, bindings: projectBindings });
    } catch (error) {
      const failed: BoardTaskSummary = {
        provider: activeProvider,
        capabilities: {
          executing: true,
          today: true,
          overdue: true,
          pending: activeProvider === "tb",
          bugWriteback: activeProvider === "tb",
          defects: activeProvider === "feishu-project",
        },
        authed: false,
        success: false,
        message: error instanceof Error ? error.message : String(error),
        needsConfigGuide: activeProvider === "feishu-project",
        configGuideUrl: FEISHU_PROJECT_MCP_CONFIG_URL,
        executing: [],
        today: [],
        overdue: [],
        defects: [],
        pending: [],
      };
      setSummary(failed);
    } finally {
      setLoading(false);
    }
  }, [provider, readCache, writeCache]);

  useEffect(() => {
    void load({ provider });
  }, [load, provider]);

  const projects = useMemo(
    () => (summary?.success ? collectProjectsFromSummary(summary) : []),
    [summary],
  );

  const mapsByProjectId = useMemo(
    () => buildMapsByProjectId(bindings, provider),
    [bindings, provider],
  );

  const selectableByKey = useMemo(() => {
    const next = new Map<string, BoardTaskItem>();
    for (const task of summary?.executing ?? []) next.set(taskKey(task), task);
    for (const task of summary?.defects ?? []) next.set(taskKey(task), task);
    if (summary?.capabilities.pending) {
      for (const group of summary.pending) {
        if (!isPendingFillKind(group.kind)) continue;
        for (const task of group.items) next.set(taskKey(task), task);
      }
    }
    return next;
  }, [summary]);

  const bugPendingItems = useMemo(
    () => summary?.pending.find((group) => group.kind === "bug-remarks")?.items ?? [],
    [summary],
  );

  const defectItems = useMemo(() => summary?.defects ?? [], [summary]);

  const pendingItemsByKind = useMemo(() => {
    const next = new Map<BoardPendingKind, BoardTaskItem[]>();
    for (const group of summary?.pending ?? []) {
      next.set(group.kind, group.items);
    }
    return next;
  }, [summary]);

  const executingKeySet = useMemo(
    () => new Set((summary?.executing ?? []).map((task) => taskKey(task))),
    [summary],
  );
  const defectKeySet = useMemo(
    () => new Set(defectItems.map((task) => taskKey(task))),
    [defectItems],
  );
  const pendingKeySetByKind = useMemo(() => {
    const next = new Map<BoardPendingKind, Set<string>>();
    for (const [kind, items] of pendingItemsByKind) {
      next.set(kind, new Set(items.map((task) => taskKey(task))));
    }
    return next;
  }, [pendingItemsByKind]);
  const bugPendingKeySet = useMemo(
    () => pendingKeySetByKind.get("bug-remarks") ?? new Set<string>(),
    [pendingKeySetByKind],
  );

  const selectedExecutingCount = useMemo(
    () => Array.from(selectedKeys).filter((key) => executingKeySet.has(key)).length,
    [selectedKeys, executingKeySet],
  );
  const selectedDefectCount = useMemo(
    () => Array.from(selectedKeys).filter((key) => defectKeySet.has(key)).length,
    [selectedKeys, defectKeySet],
  );
  const selectedCountByPendingKind = useMemo(() => {
    const next = new Map<BoardPendingKind, number>();
    for (const [kind, keySet] of pendingKeySetByKind) {
      next.set(kind, Array.from(selectedKeys).filter((key) => keySet.has(key)).length);
    }
    return next;
  }, [pendingKeySetByKind, selectedKeys]);
  const selectedBugPendingCount = selectedCountByPendingKind.get("bug-remarks") ?? 0;

  const handleToggleTask = useCallback((key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setExecuteHint(null);
    setWorkspacePick(null);
  }, []);

  const refreshBindings = useCallback(async () => {
    const latest = await window.electron.listTaskBoardProjectBindings().catch(() => null);
    if (!latest) return;
    setBindings(latest);
    const cached = summaryCacheRef.current[provider];
    if (cached) {
      summaryCacheRef.current[provider] = {
        ...cached,
        bindings: latest,
        fetchedAt: cached.fetchedAt,
      };
    }
  }, [provider]);

  const handleAddWorkspace = useCallback(async (project: ProjectRef) => {
    setBusyProjectId(project.projectId);
    setMapError(null);
    try {
      const cwd = await window.electron.selectDirectory();
      if (!cwd) return;
      setPendingBind({
        project,
        cwd,
        label: basenamePath(cwd),
      });
    } catch (error) {
      setMapError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProjectId(null);
    }
  }, []);

  const handleCancelPendingBind = useCallback(() => {
    setPendingBind(null);
  }, []);

  const handleConfirmPendingBind = useCallback(async () => {
    if (!pendingBind) return;
    setBusyProjectId(pendingBind.project.projectId);
    setMapError(null);
    try {
      const label = pendingBind.label.trim() || basenamePath(pendingBind.cwd);
      await window.electron.upsertTeambtionProjectMap({
        provider,
        projectId: pendingBind.project.projectId,
        projectName: pendingBind.project.projectName,
        workspaceCwd: pendingBind.cwd,
        label,
      });
      await refreshBindings();
      setPendingBind(null);
    } catch (error) {
      setMapError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProjectId(null);
    }
  }, [pendingBind, provider, refreshBindings]);

  const handleSetDefault = useCallback(async (mapId: string, projectId: string) => {
    setBusyProjectId(projectId);
    setMapError(null);
    try {
      const saved = await window.electron.setDefaultTeambtionProjectMap(mapId);
      if (!saved) {
        setMapError("设置默认工作区失败");
        return;
      }
      await refreshBindings();
    } catch (error) {
      setMapError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProjectId(null);
    }
  }, [refreshBindings]);

  const handleUnbind = useCallback(async (mapId: string, projectId: string) => {
    setBusyProjectId(projectId);
    setMapError(null);
    try {
      await window.electron.removeTeambtionProjectMap(mapId);
      await refreshBindings();
    } catch (error) {
      setMapError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProjectId(null);
    }
  }, [refreshBindings]);

  const handleLinkOtherProvider = useCallback(async (binding: ProjectBindingView, project: ProjectRef) => {
    const otherProvider: TaskBoardProvider = provider === "tb" ? "feishu-project" : "tb";
    const otherId = window.prompt(
      `请输入要关联的 ${providerLabel(otherProvider)} 项目 ID（与当前「${project.projectName || project.projectId}」共享本地仓库）`,
    )?.trim();
    if (!otherId) return;
    setBusyProjectId(project.projectId);
    setMapError(null);
    try {
      await window.electron.linkTaskBoardProjectRef({
        bindingId: binding.bindingId,
        provider: otherProvider,
        projectId: otherId,
        projectName: project.projectName,
      });
      await refreshBindings();
    } catch (error) {
      setMapError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProjectId(null);
    }
  }, [provider, refreshBindings]);

  const openFeishuConfig = useCallback(() => {
    const url = summary?.configGuideUrl || FEISHU_PROJECT_MCP_CONFIG_URL;
    void window.electron.invoke("shell:openExternal", url);
  }, [summary?.configGuideUrl]);

  const resolveRequirementBody = useCallback(async (task: BoardTaskItem): Promise<string> => {
    const title = (task.taskContent || "").trim() || "（无标题任务）";
    let detail: BoardTaskRequirementDetail;
    try {
      detail = await window.electron.getTaskBoardTaskDetail({
        provider,
        task,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      detail = {
        provider,
        taskId: task.taskId || "",
        title,
        requirementBody: title,
        thin: true,
        fetched: false,
        fields: { viewUrl: task.viewUrl, rawError: message },
      };
    }

    const baseBody = (detail.requirementBody || title).trim() || title;
    if (!detail.thin && detail.fetched) {
      return baseBody;
    }

    return await new Promise<string>((resolve) => {
      if (requirementSupplementResolverRef.current) {
        requirementSupplementResolverRef.current(null);
      }
      requirementSupplementResolverRef.current = (value) => {
        requirementSupplementResolverRef.current = null;
        setRequirementSupplement(null);
        // 弹框里直接编辑完整需求正文；取消则沿用已拉到的内容
        resolve((value ?? baseBody).trim() || baseBody);
      };
      setRequirementSupplement({
        title: detail.title || title,
        draft: baseBody,
        fetched: detail.fetched,
        thin: detail.thin,
        error: detail.fields.rawError,
      });
    });
  }, [provider]);

  const handleConfirmRequirementSupplement = useCallback(() => {
    const draft = requirementSupplement?.draft ?? "";
    requirementSupplementResolverRef.current?.(draft);
  }, [requirementSupplement]);

  const handleSkipRequirementSupplement = useCallback(() => {
    requirementSupplementResolverRef.current?.(null);
  }, []);

  useEffect(() => {
    if (active) return;
    // 切走任务 tab 时取消等待中的补充框，避免执行锁挂死
    if (requirementSupplementResolverRef.current) {
      requirementSupplementResolverRef.current(null);
    }
  }, [active]);

  const startTaskSession = useCallback(async (
    task: BoardTaskItem,
    workspace: ProjectWorkspaceMap,
    selectedCount: number,
  ) => {
    if (executeLockRef.current) return;
    executeLockRef.current = true;

    const asTbBug = provider === "tb" && (
      isBugLikeTask(task) || Boolean(bugPendingItems.some((item) => taskKey(item) === taskKey(task)))
    );
    const asFeishuDefect = provider === "feishu-project" && (
      Boolean(defectItems.some((item) => taskKey(item) === taskKey(task)))
      || /^(issue|bug)$/i.test(task.sourceTypeKey || "")
      || task.taskTypeName === "缺陷"
      || isBugLikeTask(task)
    );

    setExecuting(true);
    setExecuteHint(null);
    setGlobalError(null);

    let titleHint: string;
    let prompt: string;
    if (provider === "feishu-project") {
      if (asFeishuDefect) {
        titleHint = buildFeishuBugFixSessionTitleHint(task);
        prompt = buildFeishuBugFixWorkflowPrompt({ task, workspace });
      } else {
        titleHint = buildFeishuProjectSessionTitleHint(task);
        prompt = buildFeishuProjectWorkflowPrompt({ task, workspace });
      }
    } else if (asTbBug) {
      titleHint = buildBugFixSessionTitleHint(task);
      prompt = buildBugFixWorkflowPrompt({ task, workspace });
    } else {
      titleHint = buildRequirementSessionTitleHint(task);
      prompt = buildRequirementWorkflowPrompt({ task, workspace });
    }

    try {
      setExecuteHint("正在拉取任务需求详情…");
      const requirementBody = await resolveRequirementBody(task);
      prompt = injectRequirementBody(prompt, requirementBody);

      setPendingStart(true);
      let title = titleHint;
      try {
        title = await window.electron.generateSessionTitle(titleHint);
      } catch {
        // 标题生成失败时用任务摘要兜底
      }
      window.electron.sendClientEvent({
        type: "session.start",
        payload: {
          title,
          prompt,
          cwd: workspace.workspaceCwd,
          allowedTools: "*",
        },
      });
      const launchedKey = taskKey(task);
      setLaunchedKeys((prev) => {
        const next = new Set(prev);
        next.add(launchedKey);
        return next;
      });
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        next.delete(launchedKey);
        return next;
      });
      setWorkspacePick(null);
      const modeHint = provider === "feishu-project"
        ? (asFeishuDefect
          ? `已在「${mapLabel(workspace)}」启动飞书缺陷会话（v2 Bug 子集 → bug-logs/，不回写库）`
          : `已在「${mapLabel(workspace)}」启动飞书项目落地会话`)
        : asTbBug
          ? `已在「${mapLabel(workspace)}」启动 Bug 会话（v2 子集 → bug-logs/ 复盘归档）`
          : `已在「${mapLabel(workspace)}」启动需求落地会话（v2 子集）`;
      if (selectedCount > 1) {
        setExecuteHint(`${modeHint}；其余 ${selectedCount - 1} 个勾选请下次再执行`);
      } else {
        setExecuteHint(modeHint);
      }
    } catch (error) {
      setPendingStart(false);
      const message = error instanceof Error ? error.message : String(error);
      setExecuteHint(message);
      setGlobalError(message);
    } finally {
      executeLockRef.current = false;
      setExecuting(false);
    }
  }, [bugPendingItems, defectItems, provider, resolveRequirementBody, setGlobalError, setPendingStart]);

  const startPendingFillSession = useCallback(async (
    kind: BoardPendingKind,
    tasks: BoardTaskItem[],
  ) => {
    if (tasks.length === 0) return;
    if (executeLockRef.current) return;
    executeLockRef.current = true;
    setExecuting(true);
    setExecuteHint(null);
    setGlobalError(null);

    const titleHint = buildPendingFillSessionTitleHint(kind, tasks);
    const prompt = buildPendingFillPrompt({ kind, tasks });

    try {
      setPendingStart(true);
      let title = titleHint;
      try {
        title = await window.electron.generateSessionTitle(titleHint);
      } catch {
        // 标题生成失败时用任务摘要兜底
      }

      const firstWithProject = tasks.find((task) => task.projectId?.trim());
      const projectId = firstWithProject?.projectId?.trim();
      const candidates = projectId ? (mapsByProjectId.get(projectId) ?? []) : [];
      const workspace = pickDefaultMap(candidates);
      // 纯字段填写不强制工作区；有绑定则用默认仓，否则走 runner 默认 cwd
      window.electron.sendClientEvent({
        type: "session.start",
        payload: {
          title,
          prompt,
          ...(workspace?.workspaceCwd ? { cwd: workspace.workspaceCwd } : {}),
          allowedTools: "*",
        },
      });
      const launched = new Set(tasks.map((task) => taskKey(task)));
      setLaunchedKeys((prev) => {
        const next = new Set(prev);
        for (const key of launched) next.add(key);
        return next;
      });
      setSelectedKeys((prev) => {
        const next = new Set(prev);
        for (const key of launched) next.delete(key);
        return next;
      });
      const kindLabel =
        kind === "bug-remarks"
          ? "Bug 备注"
          : kind === "deadline-reasons"
            ? "延期原因"
            : kind === "task-types"
              ? "任务类型"
              : "网页类型";
      setExecuteHint(
        tasks.length > 1
          ? `已启动「批量填写${kindLabel}」会话（${tasks.length} 条共用一套枚举，确认后一次 MCP 回写）`
          : `已启动「填写${kindLabel}」会话（枚举确认后 MCP 回写）`,
      );
    } catch (error) {
      setPendingStart(false);
      const message = error instanceof Error ? error.message : String(error);
      setExecuteHint(message);
      setGlobalError(message);
    } finally {
      executeLockRef.current = false;
      setExecuting(false);
    }
  }, [mapsByProjectId, setGlobalError, setPendingStart]);

  const handleExecuteSelected = useCallback(async (
    scope: "executing" | "defects" | "bug-remarks" = "executing",
  ) => {
    // 入口即锁：避免生成标题 await 前连点两次 session.start
    if (executeLockRef.current || executing) return;

    const scopeKeySet = scope === "defects"
      ? defectKeySet
      : scope === "bug-remarks"
        ? bugPendingKeySet
        : executingKeySet;
    const keys = Array.from(selectedKeys).filter((key) => scopeKeySet.has(key));
    if (keys.length === 0) {
      setExecuteHint(scope === "defects"
        ? "请先勾选要修复的缺陷"
        : scope === "bug-remarks"
          ? "请先勾选要修复并回写的 Bug 任务"
          : "请先勾选要执行的任务");
      return;
    }

    const task = selectableByKey.get(keys[0]);
    if (!task) {
      setExecuteHint("选中的任务已不在列表中，请刷新后再试");
      return;
    }

    const projectId = task.projectId?.trim();
    if (!projectId) {
      setExecuteHint(`该任务缺少项目 ID，无法解析工作区映射`);
      return;
    }

    const candidates = mapsByProjectId.get(projectId) ?? [];
    if (candidates.length === 0) {
      setExecuteHint(`请先在上方把该 ${providerLabel(provider)} 项目绑定到至少一个本地工作区`);
      return;
    }

    if (candidates.length > 1) {
      const preferred = pickDefaultMap(candidates);
      if (
        !workspacePick
        || workspacePick.taskKey !== keys[0]
        || workspacePick.projectId !== projectId
      ) {
        // 仅弹出工作区选择，不占执行锁，便于用户改选后再点执行
        setWorkspacePick({
          taskKey: keys[0],
          projectId,
          candidates,
          selectedMapId: preferred?.id || candidates[0].id,
        });
        setExecuteHint("该项目绑定了多个工作区，请选择要执行的仓库后再点一次执行");
        return;
      }
      const chosen = candidates.find((item) => item.id === workspacePick.selectedMapId) ?? preferred;
      if (!chosen) return;
      await startTaskSession(task, chosen, keys.length);
      return;
    }

    await startTaskSession(task, candidates[0], keys.length);
  }, [
    bugPendingKeySet,
    defectKeySet,
    executing,
    executingKeySet,
    mapsByProjectId,
    provider,
    selectableByKey,
    selectedKeys,
    startTaskSession,
    workspacePick,
  ]);

  const handleFillPendingSelected = useCallback(async (kind: BoardPendingKind) => {
    const scopeKeySet = pendingKeySetByKind.get(kind) ?? new Set<string>();
    const keys = Array.from(selectedKeys).filter((key) => scopeKeySet.has(key));
    if (keys.length === 0) {
      setExecuteHint("请先勾选要填写的任务");
      return;
    }
    const tasks = keys
      .map((key) => selectableByKey.get(key))
      .filter((task): task is BoardTaskItem => Boolean(task));
    const withId = tasks.filter((task) => Boolean(task.taskId?.trim()));
    if (withId.length === 0) {
      setExecuteHint("选中的任务都缺少 taskId，无法回写");
      return;
    }
    if (withId.length < tasks.length) {
      setExecuteHint(`已跳过 ${tasks.length - withId.length} 条无 taskId 的任务，将批量填写其余 ${withId.length} 条`);
    }
    await startPendingFillSession(kind, withId);
  }, [pendingKeySetByKind, selectableByKey, selectedKeys, startPendingFillSession]);

  const handleSelectAllPendingKind = useCallback((kind: BoardPendingKind) => {
    const items = pendingItemsByKind.get(kind) ?? [];
    if (items.length === 0) return;
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      const keys = items.map((task) => taskKey(task));
      const allSelected = keys.every((key) => next.has(key));
      if (allSelected) {
        for (const key of keys) next.delete(key);
      } else {
        for (const key of keys) next.add(key);
      }
      return next;
    });
  }, [pendingItemsByKind]);

  const needLogin = summary && !summary.authed && !summary.needsConfigGuide;
  const needConfigGuide = Boolean(summary?.needsConfigGuide);
  const pendingTotal = summary?.pending.reduce((acc, group) => acc + group.count, 0) ?? 0;
  const showPending = Boolean(summary?.capabilities.pending);
  const middleColumnLabel = provider === "feishu-project" ? "节点" : "迭代";
  const showDefects = Boolean(summary?.capabilities.defects);
  const defectCount = summary?.defects?.length ?? 0;

  // 切到 Usage 等 tab 时不渲染重 DOM；状态仍保活，避免流式刷新卡死输入框
  if (!active) return null;

  return (
    <div className="relative flex h-full min-h-0 w-full min-w-0 flex-col">
      {requirementSupplement ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-ink-900/25 p-4 backdrop-blur-[1px]">
          <div className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-black/8 bg-white shadow-lg">
            <div className="shrink-0 border-b border-black/5 px-4 py-3">
              <div className="text-[13px] font-semibold text-ink-900">补充需求信息</div>
              <p className="mt-1 text-[11px] leading-5 text-muted">
                {requirementSupplement.fetched
                  ? "已拉取到的需求正文偏少，请补充验收标准、接口/表字段、文档链接等后再执行。"
                  : "未能自动拉取完整需求，请粘贴任务描述或飞书文档要点后再执行。"}
              </p>
              <div className="mt-1 truncate text-[11px] text-ink-600" title={requirementSupplement.title}>
                {requirementSupplement.title}
              </div>
              {requirementSupplement.error ? (
                <div className="mt-1 text-[11px] text-error">{requirementSupplement.error}</div>
              ) : null}
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
              <textarea
                value={requirementSupplement.draft}
                onChange={(event) => setRequirementSupplement((current) => (
                  current ? { ...current, draft: event.target.value } : current
                ))}
                rows={12}
                className="w-full resize-y rounded-xl border border-black/8 bg-ink-900/[0.02] px-3 py-2 text-[12px] leading-5 text-ink-800 outline-none focus:border-accent/40"
                placeholder="粘贴需求描述、验收标准、相关文档链接…"
              />
            </div>
            <div className="flex shrink-0 items-center justify-end gap-2 border-t border-black/5 px-4 py-3">
              <button
                type="button"
                onClick={handleSkipRequirementSupplement}
                className="rounded-full border border-black/8 bg-white px-3 py-1.5 text-[11px] font-medium text-ink-700 hover:bg-ink-900/[0.03]"
              >
                跳过，仅用当前内容
              </button>
              <button
                type="button"
                onClick={handleConfirmRequirementSupplement}
                className="rounded-full border border-accent/30 bg-accent/10 px-3 py-1.5 text-[11px] font-medium text-accent hover:bg-accent/15"
              >
                确认并执行
              </button>
            </div>
          </div>
        </div>
      ) : null}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-black/5 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <ListChecks className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate text-sm font-semibold text-ink-900">任务</span>
          <div className="flex shrink-0 items-center rounded-full border border-black/8 bg-white p-0.5">
            {([
              { id: "tb" as const, label: "Teambition" },
              { id: "feishu-project" as const, label: "飞书项目" },
            ]).map((item) => {
              const active = provider === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchProvider(item.id)}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                    active
                      ? "bg-accent/15 text-accent"
                      : "text-ink-600 hover:bg-ink-900/[0.03]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
          {summary?.authed && summary.success && (
            <span className="shrink-0 rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
              执行 {summary.executing.length}
              {showDefects ? ` · 缺陷 ${defectCount}` : ""}
              {showPending ? ` · 待填 ${pendingTotal}` : ""}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void load({ force: true, quiet: Boolean(summary) })}
          disabled={loading}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-black/8 bg-white px-2 py-1 text-[11px] font-medium text-ink-700 transition hover:bg-ink-900/[0.03] disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          刷新
        </button>
      </div>

      <div className="min-h-0 w-full flex-1 overflow-y-auto px-4 py-4">
        {loading ? (
          <div className="flex h-full items-center justify-center text-xs text-muted">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            正在查询任务...
          </div>
        ) : needConfigGuide ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <Settings2 className="h-8 w-8 text-muted" />
            <div className="text-xs font-medium text-ink-800">需要配置飞书项目 MCP</div>
            <div className="max-w-[18rem] text-[11px] leading-5 text-muted">
              {summary?.message || "飞书项目任务需先完成官方 MCP 授权，并在全局 mcpServers 中添加配置。"}
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <button
                type="button"
                onClick={openFeishuConfig}
                className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent/15"
              >
                <ExternalLink className="h-3 w-3" /> 查看配置说明
              </button>
              <button
                type="button"
                onClick={() => void load({ force: true })}
                className="inline-flex items-center gap-1 rounded-full border border-black/8 bg-white px-2.5 py-1 text-[11px] font-medium text-ink-700 hover:bg-ink-900/[0.03]"
              >
                <RefreshCw className="h-3 w-3" /> 重新检测
              </button>
            </div>
          </div>
        ) : needLogin ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <LogIn className="h-8 w-8 text-muted" />
            <div className="text-xs font-medium text-ink-800">未登录 WOO 账号</div>
            <div className="max-w-[16rem] text-[11px] leading-5 text-muted">
              {summary?.message || "任务查询需要登录 WOO 账号后才能识别执行人身份。"}
            </div>
            <button
              type="button"
              onClick={() => void load({ force: true })}
              className="mt-1 inline-flex items-center gap-1 rounded-full border border-black/8 bg-white px-2.5 py-1 text-[11px] font-medium text-ink-700 hover:bg-ink-900/[0.03]"
            >
              <RefreshCw className="h-3 w-3" /> 重新加载
            </button>
          </div>
        ) : summary && !summary.success ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
            <AlertCircle className="h-8 w-8 text-error" />
            <div className="text-xs font-medium text-ink-800">查询失败</div>
            <div className="max-w-[20rem] break-words text-[11px] leading-5 text-muted">
              {summary.message}
            </div>
            <button
              type="button"
              onClick={() => void load({ force: true })}
              className="mt-1 inline-flex items-center gap-1 rounded-full border border-black/8 bg-white px-2.5 py-1 text-[11px] font-medium text-ink-700 hover:bg-ink-900/[0.03]"
            >
              <RefreshCw className="h-3 w-3" /> 重试
            </button>
          </div>
        ) : summary ? (
          <div className="w-full space-y-5">
            {summary.message ? (
              <div className="rounded-xl border border-amber-500/20 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-900">
                {summary.message}
              </div>
            ) : null}

            {mapError ? (
              <div className="rounded-xl border border-amber-500/20 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-900">
                映射读写失败：{mapError}
              </div>
            ) : null}

            {pendingBind ? (
              <div className="rounded-xl border border-accent/20 bg-accent/5 px-3 py-3">
                <div className="text-[12px] font-semibold text-ink-900">确认绑定工作区</div>
                <div className="mt-1 text-[11px] text-muted">
                  项目：{pendingBind.project.projectName || pendingBind.project.projectId}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-ink-700" title={pendingBind.cwd}>
                  目录：{pendingBind.cwd}
                </div>
                <label className="mt-2 block text-[11px] font-medium text-ink-800">
                  备注（如：主后台 / 客服后台 / 官网）
                  <input
                    autoFocus
                    value={pendingBind.label}
                    onChange={(event) => setPendingBind((current) => (
                      current ? { ...current, label: event.target.value } : current
                    ))}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleConfirmPendingBind();
                      }
                      if (event.key === "Escape") {
                        event.preventDefault();
                        handleCancelPendingBind();
                      }
                    }}
                    className="mt-1 w-full rounded-lg border border-black/10 bg-white px-2.5 py-1.5 text-[12px] text-ink-800 outline-none focus:border-accent/40"
                    placeholder="主后台"
                  />
                </label>
                <div className="mt-2.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busyProjectId === pendingBind.project.projectId}
                    onClick={() => void handleConfirmPendingBind()}
                    className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent hover:bg-accent/15 disabled:opacity-50"
                  >
                    {busyProjectId === pendingBind.project.projectId ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Link2 className="h-3 w-3" />
                    )}
                    确认绑定
                  </button>
                  <button
                    type="button"
                    disabled={busyProjectId === pendingBind.project.projectId}
                    onClick={handleCancelPendingBind}
                    className="inline-flex items-center gap-1 rounded-full border border-black/8 bg-white px-2.5 py-1 text-[11px] font-medium text-ink-700 hover:bg-ink-900/[0.03] disabled:opacity-50"
                  >
                    取消
                  </button>
                </div>
              </div>
            ) : null}

            <ProjectWorkspaceMapSection
              provider={provider}
              projects={projects}
              bindings={bindings}
              busyProjectId={busyProjectId}
              onAdd={(project) => void handleAddWorkspace(project)}
              onSetDefault={(mapId, projectId) => void handleSetDefault(mapId, projectId)}
              onUnbind={(mapId, projectId) => void handleUnbind(mapId, projectId)}
              onLinkOtherProvider={(binding, project) => void handleLinkOtherProvider(binding, project)}
            />

            <section>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <h3 className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-ink-900">
                  <ListChecks className="h-3.5 w-3.5 shrink-0 text-accent" />
                  <span className="truncate">今天需要执行的任务列表</span>
                  <span className="text-[11px] font-normal text-muted">({summary.executing.length})</span>
                </h3>
                <button
                  type="button"
                  disabled={executing || selectedExecutingCount === 0}
                  onClick={() => void handleExecuteSelected("executing")}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/15 disabled:opacity-50"
                  title={provider === "feishu-project"
                    ? "在绑定工作区启动飞书项目落地会话"
                    : "TB 分流：类型名含缺陷/Bug 等走 Bug 子集，其余走需求子集（与飞书项目无关）"}
                >
                  {executing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                  执行选中
                  {selectedExecutingCount > 0 ? ` (${selectedExecutingCount})` : ""}
                </button>
              </div>
              <p className="mb-2 text-[11px] leading-5 text-muted">
                {provider === "feishu-project"
                  ? "勾选后执行：多工作区项目会先让你选仓库（默认优先）。落地走 v2 本地子集，回写使用飞书项目官方 MCP。"
                  : "勾选后执行（仅 TB）：多工作区先选仓库。按 TB 任务类型名/标题启发式分流——含「缺陷/Bug/故障」等走 v2 Bug 子集（bug-logs/ + 修复 + 可 MCP 回写备注）；其余走 v2 需求子集。与飞书项目无关。"}
              </p>
              {workspacePick ? (
                <div className="mb-2 rounded-lg border border-accent/20 bg-accent/5 px-3 py-2">
                  <div className="text-[11px] font-medium text-ink-800">选择执行工作区</div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {workspacePick.candidates.map((candidate) => {
                      const active = candidate.id === workspacePick.selectedMapId;
                      return (
                        <button
                          key={candidate.id}
                          type="button"
                          onClick={() => setWorkspacePick((current) => (
                            current ? { ...current, selectedMapId: candidate.id } : current
                          ))}
                          className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                            active
                              ? "border-accent/40 bg-accent/15 text-accent"
                              : "border-black/8 bg-white text-ink-700 hover:bg-ink-900/[0.03]"
                          }`}
                          title={candidate.workspaceCwd}
                        >
                          {mapLabel(candidate)}
                          {candidate.isDefault ? " · 默认" : ""}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
              {executeHint ? (
                <div className="mb-2 rounded-lg border border-black/8 bg-ink-900/[0.02] px-3 py-2 text-[11px] leading-5 text-ink-700">
                  {executeHint}
                </div>
              ) : null}
              <TaskTable
                items={summary.executing}
                mapsByProjectId={mapsByProjectId}
                selectable
                selectedKeys={selectedKeys}
                launchedKeys={launchedKeys}
                onToggle={handleToggleTask}
                middleColumnLabel={middleColumnLabel}
              />
            </section>

            {showDefects ? (
              <section>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <h3 className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-ink-900">
                    <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-error" />
                    <span className="truncate">缺陷</span>
                    <span className="text-[11px] font-normal text-muted">({defectCount})</span>
                  </h3>
                  <button
                    type="button"
                    disabled={executing || selectedDefectCount === 0}
                    onClick={() => void handleExecuteSelected("defects")}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/15 disabled:opacity-50"
                    title="走 v2 Bug 子集：修代码 + bug-logs/，不回写数据库"
                  >
                    {executing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                    修复缺陷
                    {selectedDefectCount > 0 ? ` (${selectedDefectCount})` : ""}
                  </button>
                </div>
                <p className="mb-2 text-[11px] leading-5 text-muted">
                  勾选后执行：走 v2 Bug 子集，写入本地 `bug-logs/` 复盘日志；不回写 Teambition / 飞书库字段。
                </p>
                <TaskTable
                  items={summary.defects}
                  mapsByProjectId={mapsByProjectId}
                  selectable
                  selectedKeys={selectedKeys}
                  launchedKeys={launchedKeys}
                  onToggle={handleToggleTask}
                  middleColumnLabel={middleColumnLabel}
                />
              </section>
            ) : null}

            {showPending
              ? summary.pending.filter((g: BoardPendingGroup) => g.items.length > 0).map((group) => {
                const fillable = isPendingFillKind(group.kind);
                const selectedPendingCount = selectedCountByPendingKind.get(group.kind) ?? 0;
                return (
                <section key={group.kind}>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <h3 className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-ink-900">
                      <CheckSquare className="h-3.5 w-3.5 shrink-0 text-muted" />
                      <span className="truncate">{group.label}</span>
                      <span className="text-[11px] font-normal text-muted">({group.items.length})</span>
                    </h3>
                    {fillable ? (
                      <div className="flex shrink-0 items-center gap-1.5">
                        {group.items.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => handleSelectAllPendingKind(group.kind)}
                            className="inline-flex items-center gap-1 rounded-full border border-black/8 bg-white px-2.5 py-1 text-[11px] font-medium text-ink-700 transition hover:bg-ink-900/[0.03]"
                            title="全选 / 取消全选本组"
                          >
                            全选
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={executing || selectedPendingCount === 0}
                          onClick={() => void handleFillPendingSelected(group.kind)}
                          className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/15 disabled:opacity-50"
                          title="多选时共用一套枚举，一次 MCP 批量回写"
                        >
                          {executing ? <Loader2 className="h-3 w-3 animate-spin" /> : <ClipboardList className="h-3 w-3" />}
                          {selectedPendingCount > 1 ? `批量填写 (${selectedPendingCount})` : "填写"}
                          {selectedPendingCount === 1 ? " (1)" : ""}
                        </button>
                        {group.kind === "bug-remarks" ? (
                          <button
                            type="button"
                            disabled={executing || selectedBugPendingCount === 0}
                            onClick={() => void handleExecuteSelected("bug-remarks")}
                            className="inline-flex items-center gap-1 rounded-full border border-black/8 bg-white px-2.5 py-1 text-[11px] font-medium text-ink-700 transition hover:bg-ink-900/[0.03] disabled:opacity-50"
                            title="修代码 + bug-logs/ + MCP 回写（需绑定工作区；仍按单条启动）"
                          >
                            {executing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                            修复并回写
                            {selectedBugPendingCount > 0 ? ` (${selectedBugPendingCount})` : ""}
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  {fillable ? (
                    <p className="mb-2 text-[11px] leading-5 text-muted">
                      {group.kind === "bug-remarks"
                        ? "可全选后点「批量填写」：同一套 Bug 备注枚举一次回写多条。值不同的任务请分开勾选。「修复并回写」仍走单条代码修复流。"
                        : group.kind === "deadline-reasons"
                          ? "可全选后点「批量填写」：同一套延期原因一次回写多条；值不同请分批勾选。"
                          : group.kind === "task-types"
                            ? "可全选后点「批量填写」：同一任务类型一次回写多条；值不同请分批勾选。"
                            : "可全选后点「批量填写」：同一网页类型一次回写多条；值不同请分批勾选。"}
                    </p>
                  ) : null}
                  <TaskTable
                    items={group.items}
                    mapsByProjectId={mapsByProjectId}
                    selectable={fillable}
                    selectedKeys={fillable ? selectedKeys : undefined}
                    launchedKeys={fillable ? launchedKeys : undefined}
                    onToggle={fillable ? handleToggleTask : undefined}
                    middleColumnLabel={middleColumnLabel}
                  />
                </section>
                );
              })
              : null}

            {showPending ? (
              <div className="grid w-full grid-cols-3 gap-2">
                {summary.pending.map((group) => (
                  <div
                    key={group.kind}
                    className="rounded-xl border border-black/5 bg-white px-2.5 py-2"
                  >
                    <div className="flex items-center gap-1 text-[10px] text-muted">
                      {group.kind === "bug-remarks" ? (
                        <TriangleAlert className="h-3 w-3" />
                      ) : (
                        <ClipboardList className="h-3 w-3" />
                      )}
                      <span className="truncate">{group.label}</span>
                    </div>
                    <div className="mt-0.5 text-xl font-semibold text-ink-900">
                      {group.count}
                      <span className="ml-0.5 text-[10px] font-normal text-muted">条</span>
                    </div>
                  </div>
                ))}
                {summary.pending.length === 0 && (
                  <div className="col-span-3 rounded-xl border border-dashed border-black/10 bg-white/50 px-3 py-2 text-center text-[11px] text-muted">
                    无待填项
                  </div>
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
});
