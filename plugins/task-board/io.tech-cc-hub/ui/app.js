const state = {
  provider: localStorage.getItem("task-board.provider") === "feishu-project" ? "feishu-project" : "tb",
  summary: null,
  bindings: [],
  selected: new Set(),
  launched: new Set(),
  cache: new Map(),
  mapOpen: true,
  loading: true,
  busy: false,
  message: "",
  messageError: false,
  executeHint: "",
  pendingBind: null,
  workspacePick: null,
  requirementSupplement: null,
  refreshSeq: 0,
};

const els = {
  providerTabs: document.querySelectorAll(".provider-tab"),
  statusPill: document.querySelector("#statusPill"),
  refreshBtn: document.querySelector("#refreshBtn"),
  mapToggle: document.querySelector("#mapToggle"),
  mapMeta: document.querySelector("#mapMeta"),
  mapPanel: document.querySelector("#mapPanel"),
  executingHint: document.querySelector("#executingHint"),
  executingList: document.querySelector("#executingList"),
  executeBtn: document.querySelector("#executeBtn"),
  defectsSection: document.querySelector("#defectsSection"),
  defectsList: document.querySelector("#defectsList"),
  executeDefectsBtn: document.querySelector("#executeDefectsBtn"),
  pendingSection: document.querySelector("#pendingSection"),
  pendingList: document.querySelector("#pendingList"),
  messageBar: document.querySelector("#messageBar"),
  supplement: document.querySelector("#requirementSupplement"),
};

const fillableKinds = new Set(["bug-remarks", "task-types", "deadline-reasons", "web-page-types"]);
const SUMMARY_CACHE_TTL_MS = 60_000;

function taskKey(task) { return `${task?.taskId || ""}::${task?.taskContent || ""}`; }
function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function basenamePath(cwd) {
  const parts = String(cwd || "").replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || cwd;
}
function providerLabel(provider) { return provider === "feishu-project" ? "飞书项目" : "Teambition"; }
function mapLabel(map) { return String(map?.label || basenamePath(map?.workspaceCwd) || "工作区"); }
function pickDefaultMap(maps) { return maps.find((item) => item.isDefault) || maps[0] || null; }
function getValidCache(provider) {
  const cached = state.cache.get(provider);
  if (!cached) return null;
  if (Date.now() - cached.time > SUMMARY_CACHE_TTL_MS) {
    state.cache.delete(provider);
    return null;
  }
  return cached;
}
function icon(name) {
  const paths = {
    link: '<path d="M10.5 13.5 13 11a3 3 0 0 0-4.24-4.24L6.5 9"/><path d="m13.5 10.5-2.5 2.5A3 3 0 0 1 6.76 8.76L9 6.5"/>',
    unlink: '<path d="m9.5 14.5-1 1a3 3 0 0 1-4.24-4.24l2.5-2.5"/><path d="m14.5 9.5 1-1a3 3 0 0 0-4.24-4.24l-2.5 2.5"/><path d="m3 3 18 18"/>',
    star: '<path d="m12 3 2.78 5.63 6.22.9-4.5 4.38 1.06 6.19L12 17.18l-5.56 2.92 1.06-6.19L3 9.53l6.22-.9L12 3Z"/>',
  };
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ""}</svg>`;
}
function mapsForProject(projectId) {
  const id = String(projectId || "");
  if (!id) return [];
  return state.bindings.filter((binding) => (binding.refs || []).some((ref) => ref.provider === state.provider && String(ref.projectId) === id))
    .flatMap((binding) => binding.workspaces || []);
}
function allTasks() {
  const summary = state.summary || {};
  return [...(summary.executing || []), ...(summary.today || []), ...(summary.overdue || []), ...(summary.defects || []), ...(summary.pending || []).flatMap((group) => group.items || [])];
}
function collectProjects() {
  const projects = new Map();
  for (const task of allTasks()) {
    const projectId = String(task.projectId || "").trim();
    if (!projectId) continue;
    const project = projects.get(projectId) || { projectId };
    if (!project.projectName && task.projectName) project.projectName = task.projectName;
    projects.set(projectId, project);
  }
  for (const binding of state.bindings) {
    const ref = (binding.refs || []).find((item) => item.provider === state.provider);
    if (ref && !projects.has(String(ref.projectId))) projects.set(String(ref.projectId), { projectId: String(ref.projectId), projectName: ref.projectName || binding.displayName });
  }
  return [...projects.values()];
}
function formatDate(value, overdue = false) {
  if (!value) return "—";
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return value;
  if (overdue) {
    const days = Math.floor((Date.now() - timestamp) / 86400000);
    return days <= 0 ? "今日截止" : `逾期 ${days} 天`;
  }
  return new Date(timestamp).toLocaleDateString("zh-CN", { month: "2-digit", day: "2-digit" });
}
function setMessage(message, error = false) {
  state.message = message || "";
  state.messageError = error;
  renderMessage();
}
function renderMessage() {
  els.messageBar.hidden = !state.message;
  els.messageBar.textContent = state.message;
  els.messageBar.classList.toggle("error", state.messageError);
}
async function api(pathname, options = {}) {
  const response = await fetch(pathname, {
    method: options.method || (options.body ? "POST" : "GET"),
    headers: options.body ? { "content-type": "application/json" } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `HTTP ${response.status}`);
    error.code = data.code;
    error.candidates = data.candidates || [];
    throw error;
  }
  return data;
}

function renderProvider() {
  els.providerTabs.forEach((button) => button.classList.toggle("active", button.dataset.provider === state.provider));
  const summary = state.summary || {};
  const pending = (summary.pending || []).reduce((sum, group) => sum + (group.count || 0), 0);
  els.statusPill.textContent = `执行 ${summary.executing?.length || 0} · 缺陷 ${summary.defects?.length || 0}${pending ? ` · 待填 ${pending}` : ""}`;
}

function renderTaskTable(container, tasks, { selectable = false, overdue = false } = {}) {
  if (!tasks.length) {
    container.innerHTML = '<div class="empty">暂无任务 🎉</div>';
    return;
  }
  container.innerHTML = `<div class="table-wrap"><table><thead><tr>${selectable ? "<th class=check-col></th>" : ""}<th>任务</th><th>项目 / 工作区</th><th>迭代 / 节点</th><th>状态</th><th>${overdue ? "逾期" : "截止"}</th><th>操作</th></tr></thead><tbody>${tasks.map((task) => {
    const key = taskKey(task);
    const maps = mapsForProject(task.projectId);
    const preferred = pickDefaultMap(maps);
    const selected = state.selected.has(key);
    return `<tr class="${selected ? "selected" : ""}">${selectable ? `<td class=check-col><input type=checkbox data-task-key="${escapeHtml(key)}" ${selected ? "checked" : ""}></td>` : ""}<td><div class=task-title>${escapeHtml(task.taskContent || "（无标题）")}</div>${state.launched.has(key) ? '<span class=launched>▶ 已启动会话</span>' : ""}</td><td><div>${escapeHtml(task.projectName || task.projectId || "—")}</div><div class=task-meta>${escapeHtml(preferred ? `${mapLabel(preferred)}${maps.length > 1 ? ` · 共 ${maps.length} 仓` : ""}` : task.projectId ? "未绑定工作区" : "")}</div></td><td class=task-meta>${escapeHtml(task.sprintName || task.taskTypeName || "—")}</td><td class=task-meta>${escapeHtml(task.taskStatusName || "—")}</td><td class="${overdue ? "overdue" : "task-meta"}">${escapeHtml(formatDate(task.dueDate, overdue))}</td><td>${task.viewUrl ? `<a class=link-btn href="${escapeHtml(task.viewUrl)}" target=_blank rel=noreferrer>查看 ↗</a>` : ""}</td></tr>`;
  }).join("")}</tbody></table></div>`;
}

function renderMaps() {
  const projects = collectProjects();
  const boundCount = projects.filter((project) => mapsForProject(project.projectId).length).length;
  const repoCount = state.bindings.reduce((sum, binding) => sum + (binding.workspaces || []).length, 0);
  els.mapMeta.textContent = `${boundCount}/${projects.length} 个项目 · ${repoCount} 个仓库`;
  els.mapPanel.classList.toggle("hidden", !state.mapOpen);
  if (!state.mapOpen) return;
  if (state.loading && !state.summary) {
    els.mapPanel.innerHTML = `<div class="empty">正在加载${escapeHtml(providerLabel(state.provider))}项目…</div>`;
    return;
  }
  const pending = state.pendingBind ? `<div class=bind-confirm><strong>确认绑定工作区</strong><div class=task-meta>项目：${escapeHtml(state.pendingBind.project.projectName || state.pendingBind.project.projectId)}</div><div class="task-meta path">目录：${escapeHtml(state.pendingBind.cwd)}</div><label>备注 <input id=bindLabel value="${escapeHtml(state.pendingBind.label)}" placeholder="主后台"></label><div class=actions><button class=primary-btn data-confirm-bind>确认绑定</button><button class=ghost-btn data-cancel-bind>取消</button></div></div>` : "";
  const rows = projects.sort((a, b) => (mapsForProject(a.projectId).length - mapsForProject(b.projectId).length) || String(a.projectName || a.projectId).localeCompare(String(b.projectName || b.projectId), "zh-CN")).map((project) => {
    const maps = mapsForProject(project.projectId);
    const binding = state.bindings.find((item) => (item.refs || []).some((ref) => ref.provider === state.provider && String(ref.projectId) === project.projectId));
    const otherProvider = state.provider === "tb" ? "feishu-project" : "tb";
    const otherRef = binding?.refs?.find((ref) => ref.provider === otherProvider);
    return `<div class=map-card><div class=map-card-head><div class=map-project-info><div class=task-title>${escapeHtml(project.projectName || project.projectId)}</div><div class=task-meta>${escapeHtml(providerLabel(state.provider))} · ${escapeHtml(project.projectId)}</div>${otherRef ? `<div class="task-meta accent">已关联 ${escapeHtml(providerLabel(otherProvider))} · ${escapeHtml(otherRef.projectName || otherRef.projectId)}</div>` : binding ? `<button class=text-btn data-link-project="${escapeHtml(project.projectId)}">${icon("link")} 关联 ${escapeHtml(providerLabel(otherProvider))} 项目 ID</button>` : ""}</div><button class="ghost-btn icon-btn" data-add-project="${escapeHtml(project.projectId)}">${icon("link")}<span>${maps.length ? "添加工作区" : "绑定"}</span></button></div>${maps.length ? `<div class=workspace-list>${maps.map((map) => `<div class=workspace-row><div class=workspace-info><strong>${escapeHtml(mapLabel(map))}</strong>${map.isDefault ? '<span class=default-pill>默认</span>' : ""}<div class="task-meta path">${escapeHtml(map.workspaceCwd)}</div></div><div class=actions>${map.isDefault ? "" : `<button class="ghost-btn icon-btn" data-set-default="${escapeHtml(map.id)}" title="设为默认">${icon("star")}<span>默认</span></button>`}<button class="ghost-btn icon-btn" data-unbind="${escapeHtml(map.id)}" title="解除绑定">${icon("unlink")}<span>解除</span></button></div></div>`).join("")}</div>` : '<div class=task-meta>未绑定本地工作区</div>'}</div>`;
  }).join("");
  els.mapPanel.innerHTML = `${pending}<div class=map-help>可给一个项目绑定多个仓库，执行时可选择；也可以把 Teambition 与飞书项目 ID 关联到同一组仓库。</div>${rows || '<div class=empty>暂无项目映射</div>'}`;
}

function renderPending() {
  const groups = state.summary?.pending || [];
  els.pendingSection.classList.toggle("hidden", !state.summary?.capabilities?.pending);
  els.pendingList.innerHTML = groups.length ? groups.map((group) => {
    const fillable = fillableKinds.has(group.kind);
    const selectedCount = (group.items || []).filter((task) => state.selected.has(taskKey(task))).length;
    return `<section class=pending-group data-kind="${escapeHtml(group.kind)}"><div class=section-head><h3>${escapeHtml(group.label)} <span class=count>(${group.items.length})</span></h3>${fillable ? `<div class=actions><button class=ghost-btn data-select-pending="${escapeHtml(group.kind)}">全选</button><button class=primary-btn data-fill-pending="${escapeHtml(group.kind)}" ${state.busy || !selectedCount ? "disabled" : ""}>${selectedCount > 1 ? `批量填写 (${selectedCount})` : `填写 (${selectedCount})`}</button>${group.kind === "bug-remarks" ? `<button class=ghost-btn data-fix-pending ${state.busy || !selectedCount ? "disabled" : ""}>修复并回写 (${selectedCount})</button>` : ""}</div>` : ""}</div>${fillable ? '<p class=hint>可全选后批量填写，同一套枚举一次回写多条任务；值不同的任务请分批操作。</p>' : ""}<div class=pending-table></div></section>`;
  }).join("") : '<div class=empty>暂无待填项</div>';
  groups.forEach((group) => {
    const section = els.pendingList.querySelector(`.pending-group[data-kind="${CSS.escape(group.kind)}"]`);
    const target = section?.querySelector(".pending-table");
    if (target) renderTaskTable(target, group.items || [], { selectable: fillableKinds.has(group.kind) });
  });
}

function clearExecuteExtras() { document.querySelectorAll(".execute-extra").forEach((item) => item.remove()); }
function renderSupplement() {
  const item = state.requirementSupplement;
  els.supplement.hidden = !item;
  if (!item) return;
  els.supplement.querySelector(".supplement-title").textContent = item.detail.title;
  els.supplement.querySelector(".supplement-note").textContent = item.detail.fetched ? "已拉取到的需求正文偏少，请补充验收标准、接口/字段或文档后再执行。" : "未能自动拉取完整需求，请补充任务描述或文档要点后再执行。";
  els.supplement.querySelector("textarea").value = item.detail.requirementBody || "";
  els.supplement.querySelector(".supplement-error").textContent = item.detail.fields?.rawError || "";
}

function render() {
  renderProvider(); renderMessage(); renderMaps(); clearExecuteExtras();
  const summary = state.summary;
  const selectedExecuting = (summary?.executing || []).filter((task) => state.selected.has(taskKey(task))).length;
  const selectedDefects = (summary?.defects || []).filter((task) => state.selected.has(taskKey(task))).length;
  els.executeBtn.disabled = state.busy || !selectedExecuting;
  els.executeBtn.textContent = `执行选中 (${selectedExecuting})`;
  els.executeDefectsBtn.disabled = state.busy || !selectedDefects;
  els.executeDefectsBtn.textContent = `修复缺陷 (${selectedDefects})`;
  els.executingHint.textContent = state.provider === "feishu-project" ? "勾选后执行：多工作区项目会先选择仓库，落地使用本地工作流，回写使用飞书项目官方 MCP。" : "勾选后执行：多工作区项目会先选择仓库，按任务类型分流需求或 Bug 工作流。";
  if (state.loading) {
    els.executingList.innerHTML = '<div class=empty>正在查询任务…</div>'; els.defectsSection.classList.add("hidden"); els.pendingSection.classList.add("hidden");
  } else if (summary?.needsConfigGuide) {
    els.executingList.innerHTML = `<div class=state-card><strong>需要配置飞书项目 MCP</strong><p>${escapeHtml(summary.message || "请先完成官方 MCP 授权和配置")}</p><a class=primary-btn href="${escapeHtml(summary.configGuideUrl || "https://boke.feishu.cn/docx/ZESQdt8VgoaidPxkRJvcmW6fnig")}" target=_blank rel=noreferrer>查看配置说明 ↗</a></div>`; els.defectsSection.classList.add("hidden"); els.pendingSection.classList.add("hidden");
  } else if (summary && !summary.success) {
    els.executingList.innerHTML = `<div class="state-card ${summary.authed === false ? "" : "error-state"}"><strong>${summary.authed === false ? "未登录 WOO 账号" : "查询失败"}</strong><p>${escapeHtml(summary.message || "未知错误")}</p><button class=ghost-btn data-retry>重新加载</button></div>`; els.defectsSection.classList.add("hidden"); els.pendingSection.classList.add("hidden");
  } else if (summary) {
    if (summary.message && !state.message) setMessage(summary.message);
    renderTaskTable(els.executingList, summary.executing || [], { selectable: true });
    els.defectsSection.classList.toggle("hidden", !summary.capabilities?.defects);
    renderTaskTable(els.defectsList, summary.defects || [], { selectable: true });
    renderPending();
  }
  if (state.workspacePick) {
    els.executingHint.insertAdjacentHTML("afterend", `<div class="execute-extra workspace-pick"><strong>选择执行工作区：</strong>${state.workspacePick.candidates.map((map) => `<button class="chip ${map.id === state.workspacePick.selectedMapId ? "active" : ""}" data-pick-workspace="${escapeHtml(map.id)}">${escapeHtml(mapLabel(map))}${map.isDefault ? " · 默认" : ""}</button>`).join("")}${state.workspacePick.pendingFix ? '<button class="primary-btn" data-confirm-workspace>使用此仓库执行</button>' : ""}</div>`);
  }
  if (state.executeHint) els.executingHint.insertAdjacentHTML("afterend", `<div class="execute-extra execute-hint">${escapeHtml(state.executeHint)}</div>`);
  renderSupplement();
}

async function refresh(force = false, requestedProvider = state.provider) {
  const provider = requestedProvider;
  const requestSeq = ++state.refreshSeq;
  const cached = getValidCache(provider);
  if (!force && cached) {
    if (requestSeq !== state.refreshSeq || provider !== state.provider) return;
    state.summary = cached.summary; state.bindings = cached.bindings; state.loading = false; render(); return;
  }
  state.loading = true; render();
  try {
    const data = await api(`/api/summary?provider=${encodeURIComponent(provider)}`);
    if (requestSeq !== state.refreshSeq || provider !== state.provider) return;
    state.summary = data.summary; state.bindings = data.bindings || []; state.cache.set(provider, { summary: state.summary, bindings: state.bindings, time: Date.now() }); state.message = "";
  } catch (error) {
    if (requestSeq !== state.refreshSeq || provider !== state.provider) return;
    state.summary = { success: false, authed: false, message: error.message, capabilities: {} };
  } finally {
    if (requestSeq === state.refreshSeq && provider === state.provider) { state.loading = false; render(); }
  }
}
async function refreshBindings() {
  const data = await api("/api/bindings"); state.bindings = data.bindings || []; const cached = getValidCache(state.provider); if (cached) cached.bindings = state.bindings; render();
}
async function addWorkspace(project) {
  try { const data = await api("/api/select-directory", { body: {} }); if (!data.path) return; state.pendingBind = { project, cwd: data.path, label: basenamePath(data.path) }; render(); }
  catch (error) { setMessage(error.message, true); }
}
async function confirmBind() {
  if (!state.pendingBind) return;
  const label = document.querySelector("#bindLabel")?.value?.trim() || basenamePath(state.pendingBind.cwd);
  try { await api("/api/bindings", { body: { provider: state.provider, projectId: state.pendingBind.project.projectId, projectName: state.pendingBind.project.projectName, workspaceCwd: state.pendingBind.cwd, label, isDefault: true } }); state.pendingBind = null; await refreshBindings(); }
  catch (error) { setMessage(error.message, true); }
}
async function executeTask(task, workspace, scope = "executing", requirementBody) {
  state.busy = true; state.executeHint = "正在准备任务需求详情…"; render();
  try {
    let body = requirementBody;
    if (body === undefined) {
      const data = await api("/api/task-detail", { body: { provider: state.provider, task } });
      if (data.detail?.thin || !data.detail?.fetched) { state.requirementSupplement = { task, workspace, scope, detail: data.detail }; state.busy = false; state.executeHint = ""; render(); return; }
      body = data.detail.requirementBody;
    }
    const result = await api("/api/execute", { body: { provider: state.provider, scope, task, workspace, requirementBody: body } });
    state.launched.add(taskKey(task)); state.selected.delete(taskKey(task)); state.workspacePick = null; state.executeHint = `已启动会话：${result.title}`; setMessage(state.executeHint);
  } catch (error) {
    if (error.code === "WORKSPACE_REQUIRED" && error.candidates?.length) state.workspacePick = { taskKey: taskKey(task), scope, task, candidates: error.candidates, selectedMapId: pickDefaultMap(error.candidates)?.id || error.candidates[0].id };
    else setMessage(error.message, true);
  } finally { state.busy = false; render(); }
}
async function executeSelected(scope = "executing") {
  const pool = scope === "defects" ? state.summary?.defects || [] : state.summary?.executing || [];
  const selected = pool.filter((task) => state.selected.has(taskKey(task)));
  if (!selected.length) return setMessage(scope === "defects" ? "请先勾选要修复的缺陷" : "请先勾选要执行的任务", true);
  const task = selected[0]; const candidates = mapsForProject(task.projectId);
  if (state.workspacePick?.taskKey === taskKey(task)) return executeTask(task, candidates.find((item) => item.id === state.workspacePick.selectedMapId) || pickDefaultMap(candidates), scope);
  if (!candidates.length) return setMessage(`请先把 ${providerLabel(state.provider)} 项目绑定到至少一个本地工作区`, true);
  if (candidates.length > 1) { state.workspacePick = { taskKey: taskKey(task), scope, task, candidates, selectedMapId: pickDefaultMap(candidates).id }; state.executeHint = "该项目绑定了多个工作区，请选择仓库后再次点击执行"; return render(); }
  return executeTask(task, candidates[0], scope);
}
async function fillPending(kind, fix = false) {
  const group = state.summary?.pending?.find((item) => item.kind === kind);
  const tasks = (group?.items || []).filter((task) => state.selected.has(taskKey(task)) && task.taskId);
  if (!tasks.length) return setMessage("请先勾选要填写的任务", true);
  if (fix) {
    const candidates = mapsForProject(tasks[0].projectId);
    if (!candidates.length) return setMessage("请先为该 Bug 项目绑定本地工作区", true);
    if (candidates.length > 1) {
      state.workspacePick = { taskKey: taskKey(tasks[0]), task: tasks[0], scope: "defects", candidates, selectedMapId: pickDefaultMap(candidates).id, pendingFix: true };
      state.executeHint = "该 Bug 项目绑定了多个工作区，请选择仓库后执行";
      return render();
    }
    return executeTask(tasks[0], candidates[0], "defects");
  }
  state.busy = true; render();
  try { const result = await api("/api/execute", { body: { provider: state.provider, scope: kind, tasks } }); tasks.forEach((task) => { state.launched.add(taskKey(task)); state.selected.delete(taskKey(task)); }); setMessage(`已启动批量填写会话：${result.title}`); }
  catch (error) { setMessage(error.message, true); }
  finally { state.busy = false; render(); }
}

els.providerTabs.forEach((button) => button.addEventListener("click", () => {
  if (button.dataset.provider === state.provider) return;
  const nextProvider = button.dataset.provider;
  const cached = getValidCache(nextProvider);
  state.provider = nextProvider;
  localStorage.setItem("task-board.provider", state.provider);
  state.selected.clear();
  state.workspacePick = null;
  state.pendingBind = null;
  state.requirementSupplement = null;
  state.executeHint = "";
  state.message = "";
  if (cached) {
    state.summary = cached.summary;
    state.bindings = cached.bindings;
    state.loading = false;
    render();
    return;
  }
  state.summary = null;
  state.bindings = [];
  state.loading = true;
  render();
  void refresh(false, state.provider);
}));
els.refreshBtn.addEventListener("click", () => void refresh(true));
els.mapToggle.addEventListener("click", () => { state.mapOpen = !state.mapOpen; render(); });
els.executeBtn.addEventListener("click", () => void executeSelected("executing"));
els.executeDefectsBtn.addEventListener("click", () => void executeSelected("defects"));
document.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.matches("[data-task-key]")) return;
  if (target.checked) state.selected.add(target.dataset.taskKey); else state.selected.delete(target.dataset.taskKey); render();
});
document.addEventListener("click", (event) => {
  const target = event.target instanceof HTMLElement ? event.target.closest("button, a") : null;
  if (!(target instanceof HTMLElement)) return;
  if (target.matches("[data-add-project]")) { const project = collectProjects().find((item) => item.projectId === target.dataset.addProject); if (project) void addWorkspace(project); }
  else if (target.matches("[data-confirm-bind]")) void confirmBind();
  else if (target.matches("[data-cancel-bind]")) { state.pendingBind = null; render(); }
  else if (target.matches("[data-set-default]")) api("/api/bindings/default", { body: { mapId: target.dataset.setDefault } }).then((data) => { state.bindings = data.bindings || []; render(); }).catch((error) => setMessage(error.message, true));
  else if (target.matches("[data-unbind]")) api(`/api/bindings/${encodeURIComponent(target.dataset.unbind)}`, { method: "DELETE" }).then((data) => { state.bindings = data.bindings || []; render(); }).catch((error) => setMessage(error.message, true));
  else if (target.matches("[data-link-project]")) {
    const project = collectProjects().find((item) => item.projectId === target.dataset.linkProject);
    const binding = state.bindings.find((item) => (item.refs || []).some((ref) => ref.provider === state.provider && String(ref.projectId) === project?.projectId));
    const otherProvider = state.provider === "tb" ? "feishu-project" : "tb"; const projectId = window.prompt(`请输入要关联的 ${providerLabel(otherProvider)} 项目 ID`);
    if (projectId && binding) api("/api/bindings/link", { body: { bindingId: binding.bindingId, provider: otherProvider, projectId: projectId.trim(), projectName: project?.projectName } }).then((data) => { state.bindings = data.bindings || []; render(); }).catch((error) => setMessage(error.message, true));
  } else if (target.matches("[data-pick-workspace]")) { if (state.workspacePick) state.workspacePick.selectedMapId = target.dataset.pickWorkspace; render(); }
  else if (target.matches("[data-confirm-workspace]")) { const item = state.workspacePick; if (item) void executeTask(item.task, item.candidates.find((candidate) => candidate.id === item.selectedMapId), item.scope); }
  else if (target.matches("[data-select-pending]")) { const group = state.summary?.pending?.find((item) => item.kind === target.dataset.selectPending); const keys = (group?.items || []).map(taskKey); const allSelected = keys.every((key) => state.selected.has(key)); keys.forEach((key) => allSelected ? state.selected.delete(key) : state.selected.add(key)); render(); }
  else if (target.matches("[data-fill-pending]")) void fillPending(target.dataset.fillPending);
  else if (target.matches("[data-fix-pending]")) void fillPending("bug-remarks", true);
  else if (target.matches("[data-retry]")) void refresh(true);
  else if (target.matches("[data-supplement-skip], [data-supplement-confirm]")) { const item = state.requirementSupplement; const body = target.matches("[data-supplement-confirm]") ? els.supplement.querySelector("textarea").value.trim() : item?.detail.requirementBody; state.requirementSupplement = null; if (item) void executeTask(item.task, item.workspace, item.scope, body); }
});
void refresh();
