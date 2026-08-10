import { getProjectMapStore } from "./project-map-store.mjs";
import { fetchTbSummary, fetchTbRequirementBody } from "./tb-client.mjs";
import { fetchFeishuSummary, fetchFeishuRequirementBody } from "./fp-client.mjs";
import {
  buildBugFixWorkflowPrompt,
  buildFeishuBugFixWorkflowPrompt,
  buildFeishuProjectWorkflowPrompt,
  buildPendingFillPrompt,
  buildRequirementWorkflowPrompt,
  injectRequirementBody,
  isBugLikeTask,
  sessionTitleHint,
} from "./prompts.mjs";
import { selectDirectoryFromHub, startSessionFromHub } from "./hub-transport.mjs";

function pickDefaultMap(maps) {
  if (!Array.isArray(maps) || maps.length === 0) return null;
  return maps.find((item) => item.isDefault) || maps[0];
}

function taskKey(task) {
  return `${task?.taskId || ""}::${task?.taskContent || ""}`;
}

export async function getBoardSummary(provider = "tb") {
  if (provider === "feishu-project") return await fetchFeishuSummary();
  return await fetchTbSummary();
}

export async function listBindings() {
  return await getProjectMapStore().listBindings();
}

export async function upsertWorkspaceMap(input) {
  return await getProjectMapStore().upsertMap(input);
}

export async function removeWorkspaceMap(mapId) {
  return await getProjectMapStore().removeMap(mapId);
}

export async function chooseDirectory() {
  return await selectDirectoryFromHub();
}

export async function executeTask(input) {
  const provider = input.provider === "feishu-project" ? "feishu-project" : "tb";
  const task = input.task;
  if (!task) throw new Error("task is required");

  const scope = input.scope || "executing";
  if (scope === "bug-remarks" || scope === "task-types" || scope === "deadline-reasons" || scope === "web-page-types") {
    const prompt = buildPendingFillPrompt({ kind: scope, tasks: [task] });
    const title = sessionTitleHint(task, "填写");
    await startSessionFromHub({ title, prompt, cwd: input.cwd });
    return { ok: true, title, mode: "pending-fill" };
  }

  let workspace = input.workspace || null;
  if (!workspace) {
    const projectId = String(task.projectId || "").trim();
    const maps = projectId
      ? await getProjectMapStore().listMapsForProject({ provider, projectId })
      : [];
    workspace = pickDefaultMap(maps);
  }
  if (!workspace?.workspaceCwd) {
    const error = new Error("请先为该项目绑定本地仓库");
    error.code = "WORKSPACE_REQUIRED";
    error.candidates = task.projectId
      ? await getProjectMapStore().listMapsForProject({ provider, projectId: task.projectId })
      : [];
    throw error;
  }

  const asDefect = scope === "defects" || (provider === "feishu-project" && /issue|缺陷|bug/i.test(String(task.sourceTypeKey || task.taskTypeName || "")));
  const asTbBug = provider === "tb" && (scope === "defects" || isBugLikeTask(task));

  let prompt;
  let title;
  if (provider === "feishu-project") {
    if (asDefect) {
      prompt = buildFeishuBugFixWorkflowPrompt({ task, workspace });
      title = sessionTitleHint(task, "飞书缺陷");
    } else {
      prompt = buildFeishuProjectWorkflowPrompt({ task, workspace });
      title = sessionTitleHint(task, "飞书任务");
    }
  } else if (asTbBug) {
    prompt = buildBugFixWorkflowPrompt({ task, workspace });
    title = sessionTitleHint(task, "Bug");
  } else {
    prompt = buildRequirementWorkflowPrompt({ task, workspace });
    title = sessionTitleHint(task, "需求");
  }

  const requirementBody = provider === "feishu-project"
    ? await fetchFeishuRequirementBody(task)
    : await fetchTbRequirementBody(task);
  prompt = injectRequirementBody(prompt, requirementBody);

  await startSessionFromHub({
    title,
    prompt,
    cwd: workspace.workspaceCwd,
  });

  return {
    ok: true,
    title,
    workspace,
    taskKey: taskKey(task),
    mode: asDefect || asTbBug ? "bug" : "requirement",
  };
}
