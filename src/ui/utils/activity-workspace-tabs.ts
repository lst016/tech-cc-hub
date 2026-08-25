import { getWorkspacePluginTabId, type WorkspacePluginDescriptor } from "../../shared/workspace-plugins.js";

export type BrowserInstanceTab = `browser:${string}`;
export type WorkflowAgentRailTab = `workflow-agent:${string}`;
export type PluginRailTab = `plugin:${string}`;
export type ActivityRailTab = "workbench" | "conversation-tree" | "browser-start" | "trace" | "usage" | "preview" | "sidechat" | "git" | "terminal" | WorkflowAgentRailTab | PluginRailTab;
// Keep the legacy browser ID accepted while the browser surface migrates to instances.
export type ActivityWorkspaceTab = "browser" | BrowserInstanceTab | ActivityRailTab;
export type ActivityOptionalWorkspaceTab = "sidechat" | "git" | "terminal" | PluginRailTab;
export type ActivityWorkspaceCreateOptionId = "browser" | ActivityOptionalWorkspaceTab;

export const DEFAULT_ACTIVITY_RAIL_TAB: ActivityRailTab = "workbench";
export const TASK_BOARD_PLUGIN_ID = "task-board";
export const TASK_BOARD_PLUGIN_TAB_ID = getWorkspacePluginTabId(TASK_BOARD_PLUGIN_ID);

export type ActivityWorkspaceTabItem = {
  id: ActivityWorkspaceTab;
  label: string;
  title: string;
  visible: boolean;
  active: boolean;
};

export type WorkflowAgentWorkspaceTabItem = {
  id: WorkflowAgentRailTab;
  label: string;
  title: string;
};

export type WorkflowAgentWorkspaceTabSource = {
  id: string;
  title: string;
};

export type BrowserWorkspaceTabItem = {
  id: BrowserInstanceTab;
  label: string;
  title: string;
};

export type ActivityWorkspaceCreateOption = {
  id: ActivityWorkspaceCreateOptionId;
  label: string;
  title: string;
};

export function normalizeActivityRailTab(tab: string | undefined): ActivityRailTab {
  if (!tab || tab === "trace" || tab === "workflow") return DEFAULT_ACTIVITY_RAIL_TAB;
  // 旧内置任务栏迁移到 task-board 插件 Surface
  if (tab === "tasks") return TASK_BOARD_PLUGIN_TAB_ID;
  return tab as ActivityRailTab;
}

export function shouldBuildActivityRailModel(
  selectedTab: ActivityRailTab,
  suspended: boolean,
  hasSession = true,
): boolean {
  return hasSession && selectedTab === "usage" && !suspended;
}

export function getBrowserInstanceTabId(instanceId: string): BrowserInstanceTab {
  return `browser:${instanceId}`;
}

export function isBrowserInstanceTab(tab: string): tab is BrowserInstanceTab {
  return getBrowserInstanceIdFromTab(tab) !== null;
}

export function getBrowserInstanceIdFromTab(tab: string | undefined): string | null {
  const instanceId = tab?.startsWith("browser:") ? tab.slice("browser:".length) : "";
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(instanceId) ? instanceId : null;
}

export function getWorkflowAgentTabId(agentId: string): WorkflowAgentRailTab {
  return `workflow-agent:${agentId}`;
}

export function getWorkflowAgentIdFromTab(tab: string | undefined): string | null {
  return tab?.startsWith("workflow-agent:") ? tab.slice("workflow-agent:".length) : null;
}

export { getWorkspacePluginTabId };

export function getWorkspacePluginIdFromTab(tab: string | undefined): string | null {
  if (!tab?.startsWith("plugin:")) return null;
  const id = tab.slice("plugin:".length);
  return /^[a-z][a-z0-9-]{1,63}$/.test(id) ? id : null;
}

export function getActivityRailTabAfterClosingWorkflowAgent(input: {
  activeTab: string | undefined;
  closingTab: WorkflowAgentRailTab;
  openAgentIds: string[];
}): ActivityRailTab {
  const closingAgentId = getWorkflowAgentIdFromTab(input.closingTab);
  const nextOpenAgentIds = closingAgentId
    ? input.openAgentIds.filter((id) => id !== closingAgentId)
    : input.openAgentIds;

  if (input.activeTab !== input.closingTab) {
    return normalizeActivityRailTab(input.activeTab);
  }

  const fallbackAgentId = nextOpenAgentIds[nextOpenAgentIds.length - 1];
  return fallbackAgentId ? getWorkflowAgentTabId(fallbackAgentId) : DEFAULT_ACTIVITY_RAIL_TAB;
}

export function buildWorkflowAgentWorkspaceTabs(input: {
  openAgentIds: string[];
  agents: WorkflowAgentWorkspaceTabSource[];
}): WorkflowAgentWorkspaceTabItem[] {
  const agentsById = new Map(input.agents.map((agent) => [agent.id, agent]));
  return input.openAgentIds
    .map((agentId) => agentsById.get(agentId))
    .filter((agent): agent is WorkflowAgentWorkspaceTabSource => Boolean(agent))
    .map((agent) => ({
      id: getWorkflowAgentTabId(agent.id),
      label: agent.title,
      title: agent.title,
    }));
}

export function buildActivityWorkspaceTabs(input: {
  activeTab: ActivityWorkspaceTab;
  showBrowserTab: boolean;
  showBrowserStartTab?: boolean;
  showSidechatTab?: boolean;
  showGitTab?: boolean;
  showTerminalTab?: boolean;
  workspacePlugins?: WorkspacePluginDescriptor[];
  workflowAgentTabs?: WorkflowAgentWorkspaceTabItem[];
  browserTabs?: BrowserWorkspaceTabItem[];
}): ActivityWorkspaceTabItem[] {
  const browserTabs = (input.browserTabs ?? []).map((tab) => ({
    ...tab,
    visible: true,
    active: input.activeTab === tab.id,
  }));
  const workflowAgentTabs = (input.workflowAgentTabs ?? []).map((tab) => ({
    ...tab,
    visible: true,
    active: input.activeTab === tab.id,
  }));
  const workspacePluginTabs = (input.workspacePlugins ?? []).map((plugin) => ({
    id: getWorkspacePluginTabId(plugin.id),
    label: plugin.label,
    title: plugin.label,
    visible: true,
    active: input.activeTab === getWorkspacePluginTabId(plugin.id),
  }));

  return [
    {
      id: "workbench",
      label: "工作台",
      title: "工作台",
      visible: true,
      active: input.activeTab === "workbench",
    },
    {
      id: "conversation-tree",
      label: "分支管理",
      title: "当前任务消息流",
      visible: true,
      active: input.activeTab === "conversation-tree",
    },
    {
      id: "browser-start",
      label: "浏览器",
      title: "浏览器前置页",
      visible: input.showBrowserStartTab === true,
      active: input.activeTab === "browser-start",
    },
    {
      id: "preview",
      label: "预览",
      title: "文件预览",
      visible: input.activeTab === "preview",
      active: input.activeTab === "preview",
    },
    /*
    Trace rail is deprecated; keep the implementation dormant until the
    replacement path fully lands.
    {
      id: "trace",
      label: "执行轨迹",
      title: "执行轨迹",
      visible: true,
      active: input.activeTab === "trace",
    },
    */
    {
      id: "sidechat",
      label: "侧聊",
      title: "侧边对话",
      visible: input.showSidechatTab === true,
      active: input.activeTab === "sidechat",
    },
    {
      id: "git",
      label: "Git",
      title: "Git 工作台",
      visible: input.showGitTab === true,
      active: input.activeTab === "git",
    },
    ...workflowAgentTabs,
    {
      id: "terminal",
      label: "终端",
      title: "终端",
      visible: input.showTerminalTab === true,
      active: input.activeTab === "terminal",
    },
    ...workspacePluginTabs,
    ...browserTabs,
    {
      id: "browser",
      label: "浏览器",
      title: "浏览器",
      visible: input.showBrowserTab && browserTabs.length === 0,
      active: input.activeTab === "browser",
    },
  ];
}

export function buildActivityWorkspaceCreateOptions(input: {
  canCreateBrowserTab: boolean;
  canCreateSidechatTab?: boolean;
  canCreateGitTab?: boolean;
  canCreateTerminalTab: boolean;
  workspacePlugins?: WorkspacePluginDescriptor[];
}): ActivityWorkspaceCreateOption[] {
  return [
    input.canCreateBrowserTab
      ? {
          id: "browser",
          label: "浏览器",
          title: "打开新浏览器",
        }
      : null,
    input.canCreateSidechatTab
      ? {
          id: "sidechat",
          label: "侧聊",
          title: "打开侧边对话",
        }
      : null,
    input.canCreateGitTab
      ? {
          id: "git",
          label: "Git",
          title: "Open Git workspace",
        }
      : null,
    input.canCreateTerminalTab
      ? {
          id: "terminal",
          label: "终端",
          title: "打开终端",
        }
      : null,
    ...(input.workspacePlugins ?? []).map((plugin) => ({
      id: getWorkspacePluginTabId(plugin.id),
      label: plugin.label,
      title: `打开${plugin.label}`,
    })),
  ].filter((option): option is ActivityWorkspaceCreateOption => Boolean(option));
}

export function shouldShowCreateBrowserTab(_showBrowserTab: boolean): boolean {
  void _showBrowserTab;
  return true;
}

export function shouldShowCreateGitTab(showGitTab: boolean): boolean {
  return !showGitTab;
}

export function shouldShowCreateSidechatTab(showSidechatTab: boolean): boolean {
  return !showSidechatTab;
}

export function shouldShowCreateTerminalTab(showTerminalTab: boolean): boolean {
  return !showTerminalTab;
}
