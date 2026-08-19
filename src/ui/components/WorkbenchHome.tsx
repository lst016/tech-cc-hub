import { Blocks, Bot, Clapperboard, FolderKanban, GitBranch, Globe2, Network, Palette, Terminal } from "lucide-react";

type WorkbenchHomeProps = {
  showCanvas: boolean;
  onOpenPreview: () => void;
  onOpenBrowser: () => void;
  onOpenTerminal: () => void;
  onOpenGit: () => void;
  onOpenSidechat: () => void;
  onOpenTaskBoard: () => void;
  onOpenCanvas: () => void;
  onOpenInternalSystem: (url: string) => void;
};

type WorkbenchTool = {
  id: "preview" | "browser" | "terminal" | "git" | "sidechat" | "task-board" | "canvas";
  label: string;
  description: string;
  icon: typeof FolderKanban;
};

type WorkbenchInternalSystem = {
  id: "skillhub" | "dream" | "models";
  label: string;
  description: string;
  url: string;
  icon: typeof Blocks;
  iconClassName: string;
  iconSurfaceClassName: string;
};

const tools: WorkbenchTool[] = [
  { id: "preview", label: "预览", description: "打开文件与可视化预览", icon: FolderKanban },
  { id: "browser", label: "浏览器", description: "打开网页与本地服务", icon: Globe2 },
  { id: "terminal", label: "终端", description: "运行命令与查看输出", icon: Terminal },
  { id: "git", label: "Git", description: "查看工作区变更", icon: GitBranch },
  { id: "sidechat", label: "侧聊", description: "在当前会话旁继续讨论", icon: Bot },
  { id: "task-board", label: "任务板", description: "查看和管理任务", icon: FolderKanban },
];

const internalSystems: WorkbenchInternalSystem[] = [
  {
    id: "skillhub",
    label: "SkillHub",
    description: "AI 技能中心",
    url: "https://ai.pocketcity.com/skillhub/",
    icon: Blocks,
    iconClassName: "text-violet-600",
    iconSurfaceClassName: "bg-violet-50",
  },
  {
    id: "dream",
    label: "AI 生视频",
    description: "视频生成平台",
    url: "https://dream.pocketcity.com/",
    icon: Clapperboard,
    iconClassName: "text-orange-600",
    iconSurfaceClassName: "bg-orange-50",
  },
  {
    id: "models",
    label: "模型网关",
    description: "模型服务入口",
    url: "https://ai.pocketcity.com/models",
    icon: Network,
    iconClassName: "text-blue-600",
    iconSurfaceClassName: "bg-blue-50",
  },
];

export function WorkbenchHome({
  showCanvas,
  onOpenPreview,
  onOpenBrowser,
  onOpenTerminal,
  onOpenGit,
  onOpenSidechat,
  onOpenTaskBoard,
  onOpenCanvas,
  onOpenInternalSystem,
}: WorkbenchHomeProps) {
  const availableTools = showCanvas
    ? [...tools, { id: "canvas" as const, label: "画布", description: "整理与编辑图像资产", icon: Palette }]
    : tools;
  const actions = {
    preview: onOpenPreview,
    browser: onOpenBrowser,
    terminal: onOpenTerminal,
    git: onOpenGit,
    sidechat: onOpenSidechat,
    "task-board": onOpenTaskBoard,
    canvas: onOpenCanvas,
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-6">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/20 bg-accent-subtle text-accent">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="4" y="4" width="6.5" height="6.5" rx="1.25" />
              <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.25" />
              <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.25" />
              <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.25" />
            </svg>
          </div>
          <div>
            <h2 className="text-base font-semibold text-ink-900">工作台</h2>
            <p className="mt-0.5 text-xs text-muted">从功能合集打开当前会话需要的页面。</p>
          </div>
        </div>

        <section className="mt-8">
          <p className="text-xs font-medium text-ink-500">AI 中台</p>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {internalSystems.map(({ id, label, description, url, icon: Icon, iconClassName, iconSurfaceClassName }) => (
              <button
                key={id}
                type="button"
                onClick={() => onOpenInternalSystem(url)}
                aria-label={`打开${label}`}
                title={description}
                className="group flex min-h-28 flex-col items-center justify-center rounded-2xl border border-black/6 bg-surface-secondary/35 px-3 py-4 text-center transition hover:border-accent/25 hover:bg-white hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-black/8 bg-white shadow-sm transition group-hover:-translate-y-0.5 group-hover:border-accent/20">
                  <span className={`flex h-8 w-8 items-center justify-center rounded-lg ${iconSurfaceClassName}`}>
                    <Icon className={`h-5 w-5 ${iconClassName}`} strokeWidth={2} aria-hidden="true" />
                  </span>
                </span>
                <span className="mt-3 text-sm font-medium text-ink-800">{label}</span>
              </button>
            ))}
          </div>
        </section>

        <section className="mt-8">
          <p className="text-xs font-medium text-ink-500">功能合集</p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            {availableTools.map(({ id, label, description, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={actions[id]}
                className="group flex min-h-32 flex-col items-start rounded-2xl border border-black/6 bg-white p-4 text-left shadow-sm transition hover:border-accent/25 hover:bg-accent-subtle/45 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-black/6 bg-surface-secondary text-ink-700 transition group-hover:border-accent/20 group-hover:bg-white group-hover:text-accent">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="mt-4 text-sm font-semibold text-ink-900">{label}</span>
                <span className="mt-1 text-xs leading-5 text-muted">{description}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
