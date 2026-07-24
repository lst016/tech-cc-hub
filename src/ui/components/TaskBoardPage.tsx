import { useCallback, useEffect, useMemo, useState } from "react";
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
  Star,
  TriangleAlert,
  Unlink,
} from "lucide-react";

import type {
  ProjectWorkspaceMap,
} from "../../electron/libs/teambtion-task/project-workspace-map-store";
import { useAppStore } from "../store/useAppStore";
import {
  buildBugFixSessionTitleHint,
  buildBugFixWorkflowPrompt,
  isBugLikeTask,
} from "./task-board/build-bug-fix-prompt";
import {
  buildRequirementSessionTitleHint,
  buildRequirementWorkflowPrompt,
} from "./task-board/build-requirement-workflow-prompt";

// 与 src/electron/libs/teambtion-task/ipc-handlers.ts 的 TbTaskSummaryPayload 对齐
type TbTaskItem = {
  taskId?: string;
  taskContent?: string;
  isDone?: boolean;
  executorName?: string;
  projectId?: string;
  projectName?: string;
  taskTypeName?: string;
  taskStatusName?: string;
  dueDate?: string;
  startDate?: string;
  sprintName?: string;
  priority?: number;
  viewUrl?: string;
};

type TbPendingGroup = {
  kind: "bug-remarks" | "task-types" | "deadline-reasons" | "web-page-types";
  label: string;
  count: number;
  items: TbTaskItem[];
  message?: string;
};

type TbTaskSummary = {
  authed: boolean;
  success: boolean;
  message?: string;
  executing: TbTaskItem[];
  today: TbTaskItem[];
  overdue: TbTaskItem[];
  pending: TbPendingGroup[];
};

type ProjectRef = {
  projectId: string;
  projectName?: string;
};

function taskKey(task: TbTaskItem): string {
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

function sortProjectMaps(maps: ProjectWorkspaceMap[]): ProjectWorkspaceMap[] {
  return [...maps].sort((a, b) => {
    const projectCmp = (a.projectName || a.projectId).localeCompare(b.projectName || b.projectId, "zh-CN");
    if (projectCmp !== 0) return projectCmp;
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    return (a.label || a.workspaceCwd).localeCompare(b.label || b.workspaceCwd, "zh-CN");
  });
}

function pickDefaultMap(maps: ProjectWorkspaceMap[]): ProjectWorkspaceMap | undefined {
  if (maps.length === 0) return undefined;
  return maps.find((item) => item.isDefault) ?? maps[0];
}

function mapLabel(map: ProjectWorkspaceMap): string {
  return map.label?.trim() || basenamePath(map.workspaceCwd);
}

function groupMapsByProjectId(maps: ProjectWorkspaceMap[]): Map<string, ProjectWorkspaceMap[]> {
  const next = new Map<string, ProjectWorkspaceMap[]>();
  for (const item of maps) {
    const list = next.get(item.projectId) ?? [];
    list.push(item);
    next.set(item.projectId, list);
  }
  for (const [projectId, list] of next) {
    next.set(projectId, sortProjectMaps(list));
  }
  return next;
}

function collectProjectsFromSummary(summary: TbTaskSummary): ProjectRef[] {
  const byId = new Map<string, ProjectRef>();
  const absorb = (items: TbTaskItem[]) => {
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
  task: TbTaskItem;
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
}: {
  items: TbTaskItem[];
  overdue?: boolean;
  mapsByProjectId: Map<string, ProjectWorkspaceMap[]>;
  selectable?: boolean;
  selectedKeys?: Set<string>;
  launchedKeys?: Set<string>;
  onToggle?: (key: string) => void;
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
            <th className="px-3 py-2 text-left">迭代</th>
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
  projects,
  maps,
  busyProjectId,
  onAdd,
  onSetDefault,
  onUnbind,
}: {
  projects: ProjectRef[];
  maps: ProjectWorkspaceMap[];
  busyProjectId: string | null;
  onAdd: (project: ProjectRef) => void;
  onSetDefault: (mapId: string, projectId: string) => void;
  onUnbind: (mapId: string, projectId: string) => void;
}) {
  const mapsByProjectId = useMemo(() => groupMapsByProjectId(maps), [maps]);

  const rows = useMemo(() => {
    const seen = new Set<string>();
    const list: Array<ProjectRef & { workspaces: ProjectWorkspaceMap[]; fromTasks: boolean }> = [];
    for (const project of projects) {
      seen.add(project.projectId);
      list.push({
        ...project,
        workspaces: mapsByProjectId.get(project.projectId) ?? [],
        fromTasks: true,
      });
    }
    for (const [projectId, workspaces] of mapsByProjectId) {
      if (seen.has(projectId)) continue;
      list.push({
        projectId,
        projectName: workspaces[0]?.projectName,
        workspaces,
        fromTasks: false,
      });
    }
    // 未绑定优先，同组内按项目名排序
    return list.sort((a, b) => {
      const aBound = a.workspaces.length > 0 ? 1 : 0;
      const bBound = b.workspaces.length > 0 ? 1 : 0;
      if (aBound !== bBound) return aBound - bBound;
      const an = (a.projectName || a.projectId).toLowerCase();
      const bn = (b.projectName || b.projectId).toLowerCase();
      return an.localeCompare(bn, "zh-CN");
    });
  }, [projects, mapsByProjectId]);

  const boundCount = rows.filter((row) => row.workspaces.length > 0).length;
  const unboundCount = rows.length - boundCount;
  const workspaceCount = maps.length;
  // 默认收起，避免项目多时挤占任务列表；需要时再展开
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
            一个 Teambition 项目可绑定多个本地仓库（如主后台 / 客服后台 / 官网）。未绑定项目优先展示，执行优先用默认仓。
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
                  return (
                    <li key={row.projectId} className="px-3 py-2.5">
                      <div className="flex items-start gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm text-ink-800">
                            {row.projectName || "（未命名项目）"}
                          </div>
                          <div className="mt-0.5 truncate text-[10px] text-ink-400" title={row.projectId}>
                            {row.projectId}
                            {!row.fromTasks ? " · 仅本地映射" : ""}
                          </div>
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

export function TaskBoardPanel() {
  const setPendingStart = useAppStore((state) => state.setPendingStart);
  const setGlobalError = useAppStore((state) => state.setGlobalError);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<TbTaskSummary | null>(null);
  const [maps, setMaps] = useState<ProjectWorkspaceMap[]>([]);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [launchedKeys, setLaunchedKeys] = useState<Set<string>>(new Set());
  const [executing, setExecuting] = useState(false);
  const [executeHint, setExecuteHint] = useState<string | null>(null);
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

  const load = useCallback(async (opts?: { quiet?: boolean }) => {
    if (!opts?.quiet) setLoading(true);
    setMapError(null);
    try {
      const [data, projectMaps] = await Promise.all([
        window.electron.getTeambtionTaskSummary(),
        window.electron.listTeambtionProjectMaps().catch((error: unknown) => {
          setMapError(error instanceof Error ? error.message : String(error));
          return [] as ProjectWorkspaceMap[];
        }),
      ]);
      setSummary(data);
      setMaps(projectMaps);
    } catch (error) {
      setSummary({
        authed: false,
        success: false,
        message: error instanceof Error ? error.message : String(error),
        executing: [],
        today: [],
        overdue: [],
        pending: [],
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const projects = useMemo(
    () => (summary?.success ? collectProjectsFromSummary(summary) : []),
    [summary],
  );

  const mapsByProjectId = useMemo(() => groupMapsByProjectId(maps), [maps]);

  const selectableByKey = useMemo(() => {
    const next = new Map<string, TbTaskItem>();
    for (const task of summary?.executing ?? []) next.set(taskKey(task), task);
    const bugPending = summary?.pending.find((group) => group.kind === "bug-remarks");
    for (const task of bugPending?.items ?? []) next.set(taskKey(task), task);
    return next;
  }, [summary]);

  const bugPendingItems = useMemo(
    () => summary?.pending.find((group) => group.kind === "bug-remarks")?.items ?? [],
    [summary],
  );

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

  const applySavedMap = useCallback((saved: ProjectWorkspaceMap) => {
    setMaps((prev) => {
      let next = prev.filter((item) => item.id !== saved.id);
      if (saved.isDefault) {
        next = next.map((item) => (
          item.projectId === saved.projectId ? { ...item, isDefault: false } : item
        ));
      }
      next.push(saved);
      return sortProjectMaps(next);
    });
  }, []);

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
      const saved = await window.electron.upsertTeambtionProjectMap({
        projectId: pendingBind.project.projectId,
        projectName: pendingBind.project.projectName,
        workspaceCwd: pendingBind.cwd,
        label,
      });
      applySavedMap(saved);
      setPendingBind(null);
    } catch (error) {
      setMapError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProjectId(null);
    }
  }, [applySavedMap, pendingBind]);

  const handleSetDefault = useCallback(async (mapId: string, projectId: string) => {
    setBusyProjectId(projectId);
    setMapError(null);
    try {
      const saved = await window.electron.setDefaultTeambtionProjectMap(mapId);
      if (!saved) {
        setMapError("设置默认工作区失败");
        return;
      }
      applySavedMap(saved);
    } catch (error) {
      setMapError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProjectId(null);
    }
  }, [applySavedMap]);

  const handleUnbind = useCallback(async (mapId: string, projectId: string) => {
    setBusyProjectId(projectId);
    setMapError(null);
    try {
      await window.electron.removeTeambtionProjectMap(mapId);
      const remaining = maps.filter((item) => item.id !== mapId && item.projectId === projectId);
      setMaps((prev) => {
        let next = prev.filter((item) => item.id !== mapId);
        if (remaining.length > 0 && !remaining.some((item) => item.isDefault)) {
          const promoteId = remaining[0]?.id;
          next = next.map((item) => (
            item.projectId === projectId
              ? { ...item, isDefault: item.id === promoteId }
              : item
          ));
        }
        return sortProjectMaps(next);
      });
      // 与主进程 promote 默认对齐：再拉一次更稳
      const latest = await window.electron.listTeambtionProjectMaps().catch(() => null);
      if (latest) setMaps(sortProjectMaps(latest));
    } catch (error) {
      setMapError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusyProjectId(null);
    }
  }, [maps]);

  const startTaskSession = useCallback(async (task: TbTaskItem, workspace: ProjectWorkspaceMap, selectedCount: number) => {
    const asBug = isBugLikeTask(task) || Boolean(
      bugPendingItems.some((item) => taskKey(item) === taskKey(task)),
    );

    setExecuting(true);
    setExecuteHint(null);
    setGlobalError(null);
    const titleHint = asBug
      ? buildBugFixSessionTitleHint(task)
      : buildRequirementSessionTitleHint(task);
    const prompt = asBug
      ? buildBugFixWorkflowPrompt({ task, workspace })
      : buildRequirementWorkflowPrompt({ task, workspace });

    try {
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
      const modeHint = asBug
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
      setExecuting(false);
    }
  }, [bugPendingItems, setGlobalError, setPendingStart]);

  const handleExecuteSelected = useCallback(async () => {
    const keys = Array.from(selectedKeys);
    if (keys.length === 0) {
      setExecuteHint("请先勾选要执行的任务");
      return;
    }

    const task = selectableByKey.get(keys[0]);
    if (!task) {
      setExecuteHint("选中的任务已不在列表中，请刷新后再试");
      return;
    }

    const projectId = task.projectId?.trim();
    if (!projectId) {
      setExecuteHint("该任务缺少 projectId，无法解析工作区映射");
      return;
    }

    const candidates = mapsByProjectId.get(projectId) ?? [];
    if (candidates.length === 0) {
      setExecuteHint("请先在上方把该 Teambition 项目绑定到至少一个本地工作区");
      return;
    }

    if (candidates.length > 1) {
      const preferred = pickDefaultMap(candidates);
      if (
        !workspacePick
        || workspacePick.taskKey !== keys[0]
        || workspacePick.projectId !== projectId
      ) {
        setWorkspacePick({
          taskKey: keys[0],
          projectId,
          candidates,
          selectedMapId: preferred?.id || candidates[0].id,
        });
        setExecuteHint("该项目绑定了多个工作区，请选择要执行的仓库后再点一次「执行选中」");
        return;
      }
      const chosen = candidates.find((item) => item.id === workspacePick.selectedMapId) ?? preferred;
      if (!chosen) return;
      await startTaskSession(task, chosen, keys.length);
      return;
    }

    await startTaskSession(task, candidates[0], keys.length);
  }, [mapsByProjectId, selectableByKey, selectedKeys, startTaskSession, workspacePick]);

  const needLogin = summary && !summary.authed;
  const pendingTotal = summary?.pending.reduce((acc, group) => acc + group.count, 0) ?? 0;

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-black/5 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <ListChecks className="h-4 w-4 shrink-0 text-accent" />
          <span className="truncate text-sm font-semibold text-ink-900">任务</span>
          {summary?.authed && summary.success && (
            <span className="shrink-0 rounded-full bg-accent/10 px-2 py-0.5 text-[10px] font-medium text-accent">
              执行 {summary.executing.length} · 今日 {summary.today.length} · 逾期 {summary.overdue.length} · 待填 {pendingTotal}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void load({ quiet: Boolean(summary) })}
          disabled={loading}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-black/8 bg-white px-2 py-1 text-[11px] font-medium text-ink-700 transition hover:bg-ink-900/[0.03] disabled:opacity-50"
        >
          <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
          刷新
        </button>
      </div>

      <div className="min-h-0 w-full flex-1 overflow-y-auto px-4 py-4">
        {loading && !summary ? (
          <div className="flex h-full items-center justify-center text-xs text-muted">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            正在查询任务...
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
              onClick={() => void load()}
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
              onClick={() => void load()}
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
              projects={projects}
              maps={maps}
              busyProjectId={busyProjectId}
              onAdd={(project) => void handleAddWorkspace(project)}
              onSetDefault={(mapId, projectId) => void handleSetDefault(mapId, projectId)}
              onUnbind={(mapId, projectId) => void handleUnbind(mapId, projectId)}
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
                  disabled={executing || selectedKeys.size === 0}
                  onClick={() => void handleExecuteSelected()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/15 disabled:opacity-50"
                  title="按任务类型自动分流：需求走 v2 子集，Bug 走修复+日志+MCP 回写"
                >
                  {executing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                  执行选中
                  {selectedKeys.size > 0 ? ` (${selectedKeys.size})` : ""}
                </button>
              </div>
              <p className="mb-2 text-[11px] leading-5 text-muted">
                勾选后执行：多工作区项目会先让你选仓库（默认优先）。需求走 v2 子集；Bug 走 v2 Bug 子集（`bug-logs/` 复盘 + 修复 + MCP 回写）。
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
              />
            </section>

            <section>
              <h3 className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-ink-900">
                <CalendarClock className="h-3.5 w-3.5 text-accent" />
                今日截止
                <span className="text-[11px] font-normal text-muted">({summary.today.length})</span>
              </h3>
              <TaskTable items={summary.today} mapsByProjectId={mapsByProjectId} />
            </section>

            <section>
              <h3 className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-ink-900">
                <TriangleAlert className="h-3.5 w-3.5 text-error" />
                逾期未完成
                <span className="text-[11px] font-normal text-muted">({summary.overdue.length})</span>
              </h3>
              <TaskTable items={summary.overdue} overdue mapsByProjectId={mapsByProjectId} />
            </section>

            {summary.pending.filter((g) => g.items.length > 0).map((group) => (
              <section key={group.kind}>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <h3 className="flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-ink-900">
                    <CheckSquare className="h-3.5 w-3.5 shrink-0 text-muted" />
                    <span className="truncate">{group.label}</span>
                    <span className="text-[11px] font-normal text-muted">({group.items.length})</span>
                  </h3>
                  {group.kind === "bug-remarks" ? (
                    <button
                      type="button"
                      disabled={executing || selectedKeys.size === 0}
                      onClick={() => void handleExecuteSelected()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-1 text-[11px] font-medium text-accent transition hover:bg-accent/15 disabled:opacity-50"
                    >
                      {executing ? <Loader2 className="h-3 w-3 animate-spin" /> : <Play className="h-3 w-3" />}
                      修复并回写
                    </button>
                  ) : null}
                </div>
                {group.kind === "bug-remarks" ? (
                  <p className="mb-2 text-[11px] leading-5 text-muted">
                    待填 Bug 备注的任务可勾选执行：修代码、写本地复盘日志，并尝试 MCP 回写三字段。
                  </p>
                ) : null}
                <TaskTable
                  items={group.items}
                  mapsByProjectId={mapsByProjectId}
                  selectable={group.kind === "bug-remarks"}
                  selectedKeys={group.kind === "bug-remarks" ? selectedKeys : undefined}
                  launchedKeys={group.kind === "bug-remarks" ? launchedKeys : undefined}
                  onToggle={group.kind === "bug-remarks" ? handleToggleTask : undefined}
                />
              </section>
            ))}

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
          </div>
        ) : null}
      </div>
    </div>
  );
}
