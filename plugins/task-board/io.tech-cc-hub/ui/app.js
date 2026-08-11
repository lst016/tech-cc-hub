const state = {
  provider: localStorage.getItem("task-board.provider") === "feishu-project" ? "feishu-project" : "tb",
  summary: null,
  bindings: [],
  selected: new Set(),
  mapOpen: false,
  busy: false,
};

const els = {
  statusPill: document.querySelector("#statusPill"),
  refreshBtn: document.querySelector("#refreshBtn"),
  mapToggle: document.querySelector("#mapToggle"),
  mapMeta: document.querySelector("#mapMeta"),
  mapPanel: document.querySelector("#mapPanel"),
  executingHint: document.querySelector("#executingHint"),
  executingList: document.querySelector("#executingList"),
  defectsSection: document.querySelector("#defectsSection"),
  defectsList: document.querySelector("#defectsList"),
  pendingSection: document.querySelector("#pendingSection"),
  pendingList: document.querySelector("#pendingList"),
  executeBtn: document.querySelector("#executeBtn"),
  executeDefectsBtn: document.querySelector("#executeDefectsBtn"),
  messageBar: document.querySelector("#messageBar"),
};

function taskKey(task) {
  return `${task?.taskId || ""}::${task?.taskContent || ""}`;
}

function showMessage(text, isError = false) {
  if (!text) {
    els.messageBar.hidden = true;
    els.messageBar.textContent = "";
    return;
  }
  els.messageBar.hidden = false;
  els.messageBar.textContent = text;
  els.messageBar.classList.toggle("error", isError);
}

async function api(pathname, options = {}) {
  const response = await fetch(pathname, {
    method: options.body ? "POST" : "GET",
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

function mapsByProjectId(projectId) {
  const id = String(projectId || "").trim();
  if (!id) return [];
  const maps = [];
  for (const binding of state.bindings) {
    const matched = (binding.refs || []).some((ref) => (
      ref.provider === state.provider && String(ref.projectId) === id
    ));
    if (!matched) continue;
    for (const workspace of binding.workspaces || []) maps.push(workspace);
  }
  return maps;
}

function renderProviderTabs() {
  document.querySelectorAll(".provider-tab").forEach((button) => {
    button.classList.toggle("active", button.dataset.provider === state.provider);
  });
  els.executingHint.textContent = state.provider === "feishu-project"
    ? "多仓项目会让你选择仓库；执行走 v2 local subset，写回用官方飞书项目 MCP。"
    : "多仓项目会让你选择仓库；执行走 v2 local subset。";
}

function renderStatus() {
  const executing = state.summary?.executing?.length || 0;
  const defects = state.summary?.defects?.length || 0;
  els.statusPill.textContent = `执行 ${executing} · 缺陷 ${defects}`;
}

function renderMaps() {
  const projectIds = new Set();
  for (const task of [...(state.summary?.executing || []), ...(state.summary?.defects || [])]) {
    if (task.projectId) projectIds.add(String(task.projectId));
  }
  for (const binding of state.bindings) {
    for (const ref of binding.refs || []) {
      if (ref.provider === state.provider) projectIds.add(String(ref.projectId));
    }
  }
  const repoCount = state.bindings.reduce((sum, binding) => sum + (binding.workspaces?.length || 0), 0);
  els.mapMeta.textContent = `${projectIds.size}/${projectIds.size} Projects · ${repoCount} Repositories`;
  els.mapPanel.classList.toggle("hidden", !state.mapOpen);
  if (!state.mapOpen) return;

  if (!projectIds.size) {
    els.mapPanel.innerHTML = `<div class="empty">暂无项目可映射</div>`;
    return;
  }

  els.mapPanel.innerHTML = [...projectIds].map((projectId) => {
    const sample = [...(state.summary?.executing || []), ...(state.summary?.defects || [])]
      .find((task) => String(task.projectId) === projectId);
    const name = sample?.projectName || projectId;
    const maps = mapsByProjectId(projectId);
    const rows = maps.length
      ? maps.map((map) => `
          <div class="task-meta">
            <strong>${escapeHtml(map.label || map.workspaceCwd)}</strong>
            <div>${escapeHtml(map.workspaceCwd)}</div>
          </div>
        `).join("")
      : `<div class="task-meta">尚未绑定本地仓库</div>`;
    return `
      <div class="map-card" style="grid-template-columns: 1fr auto;">
        <div>
          <div class="task-title">${escapeHtml(name)}</div>
          ${rows}
        </div>
        <button type="button" class="ghost-btn" data-bind-project="${escapeHtml(projectId)}" data-bind-name="${escapeHtml(name)}">绑定仓库</button>
      </div>
    `;
  }).join("");
}

function renderTaskList(container, tasks, emptyText) {
  if (!tasks.length) {
    container.innerHTML = `<div class="empty">${escapeHtml(emptyText)}</div>`;
    return;
  }
  container.innerHTML = tasks.map((task) => {
    const key = taskKey(task);
    const selected = state.selected.has(key);
    const meta = [task.projectName || task.projectId, task.sprintName || task.taskTypeName, task.dueDate]
      .filter(Boolean)
      .join(" · ");
    return `
      <label class="task-row ${selected ? "selected" : ""}">
        <input type="checkbox" data-task-key="${escapeHtml(key)}" ${selected ? "checked" : ""} />
        <div>
          <div class="task-title">${escapeHtml(task.taskContent || "（无标题）")}</div>
          <div class="task-meta">${escapeHtml(meta)}</div>
        </div>
        ${task.viewUrl ? `<a class="link-btn" href="${escapeHtml(task.viewUrl)}" target="_blank" rel="noreferrer">查看</a>` : "<span></span>"}
      </label>
    `;
  }).join("");
}

function renderPending() {
  const pending = state.summary?.pending || [];
  const show = Boolean(state.summary?.capabilities?.pending);
  els.pendingSection.classList.toggle("hidden", !show);
  if (!show) return;
  if (!pending.length) {
    els.pendingList.innerHTML = `<div class="empty">暂无待填项</div>`;
    return;
  }
  els.pendingList.innerHTML = pending.map((group) => `
    <div class="pending-card" style="grid-template-columns: 1fr auto;">
      <div>
        <div class="task-title">${escapeHtml(group.label)}</div>
        <div class="task-meta">${group.count} 条</div>
      </div>
      <button type="button" class="ghost-btn" data-pending-kind="${escapeHtml(group.kind)}">填写选中</button>
    </div>
  `).join("");
}

function render() {
  renderProviderTabs();
  renderStatus();
  renderMaps();
  const caps = state.summary?.capabilities || {};
  renderTaskList(els.executingList, state.summary?.executing || [], "暂无任务");
  els.defectsSection.classList.toggle("hidden", !caps.defects);
  renderTaskList(els.defectsList, state.summary?.defects || [], "暂无任务");
  renderPending();

  const executingSelected = (state.summary?.executing || []).filter((task) => state.selected.has(taskKey(task))).length;
  const defectSelected = (state.summary?.defects || []).filter((task) => state.selected.has(taskKey(task))).length;
  els.executeBtn.disabled = state.busy || executingSelected === 0;
  els.executeBtn.textContent = `执行选中 (${executingSelected})`;
  els.executeDefectsBtn.disabled = state.busy || defectSelected === 0;
  els.executeDefectsBtn.textContent = `执行选中缺陷 (${defectSelected})`;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

let refreshToken = 0;

async function refresh() {
  const token = ++refreshToken;
  const provider = state.provider;
  // 两个数据源的能力集不同，加载期间保留上一个数据源的汇总会按对方能力渲染出缺陷 / 待填项。
  if (state.summary && state.summary.provider !== provider) state.summary = null;
  state.busy = true;
  render();
  try {
    const data = await api(`/api/summary?provider=${encodeURIComponent(provider)}`);
    if (token !== refreshToken) return;
    state.summary = data.summary;
    state.bindings = data.bindings || [];
    if (!data.summary?.success && data.summary?.message) showMessage(data.summary.message, true);
    else showMessage(data.summary?.message || "");
  } catch (error) {
    if (token !== refreshToken) return;
    showMessage(error.message, true);
  } finally {
    if (token === refreshToken) {
      state.busy = false;
      render();
    }
  }
}

async function bindProject(projectId, projectName) {
  try {
    const selected = await api("/api/select-directory", { body: {} });
    if (!selected.path) return;
    const label = selected.path.split(/[\\/]/).filter(Boolean).pop() || selected.path;
    const data = await api("/api/bindings", {
      body: {
        provider: state.provider,
        projectId,
        projectName,
        workspaceCwd: selected.path,
        label,
        isDefault: true,
      },
    });
    state.bindings = data.bindings || [];
    showMessage(`已绑定 ${label}`);
    render();
  } catch (error) {
    showMessage(error.message, true);
  }
}

async function executeSelected(scope) {
  const pool = scope === "defects" ? (state.summary?.defects || []) : (state.summary?.executing || []);
  const selectedTasks = pool.filter((task) => state.selected.has(taskKey(task)));
  if (!selectedTasks.length) return;
  const task = selectedTasks[0];
  state.busy = true;
  render();
  try {
    const result = await api("/api/execute", {
      body: {
        provider: state.provider,
        scope,
        task,
      },
    });
    state.selected.delete(taskKey(task));
    showMessage(`已启动会话：${result.title}`);
  } catch (error) {
    if (error.code === "WORKSPACE_REQUIRED" && error.candidates?.length) {
      const picked = error.candidates[0];
      try {
        const result = await api("/api/execute", {
          body: { provider: state.provider, scope, task, workspace: picked },
        });
        state.selected.delete(taskKey(task));
        showMessage(`已启动会话：${result.title}`);
      } catch (retryError) {
        showMessage(retryError.message, true);
      }
    } else if (error.code === "WORKSPACE_REQUIRED") {
      showMessage("请先在「项目工作区映射」中绑定本地仓库", true);
      state.mapOpen = true;
    } else {
      showMessage(error.message, true);
    }
  } finally {
    state.busy = false;
    render();
  }
}

document.querySelectorAll(".provider-tab").forEach((button) => {
  button.addEventListener("click", () => {
    state.provider = button.dataset.provider;
    localStorage.setItem("task-board.provider", state.provider);
    state.selected.clear();
    void refresh();
  });
});

els.refreshBtn.addEventListener("click", () => void refresh());
els.mapToggle.addEventListener("click", () => {
  state.mapOpen = !state.mapOpen;
  render();
});
els.executeBtn.addEventListener("click", () => void executeSelected("executing"));
els.executeDefectsBtn.addEventListener("click", () => void executeSelected("defects"));

document.addEventListener("change", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.matches("[data-task-key]")) return;
  const key = target.dataset.taskKey;
  if (target.checked) state.selected.add(key);
  else state.selected.delete(key);
  render();
});

document.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  if (target.matches("[data-bind-project]")) {
    void bindProject(target.dataset.bindProject, target.dataset.bindName);
  }
  if (target.matches("[data-pending-kind]")) {
    const kind = target.dataset.pendingKind;
    const group = (state.summary?.pending || []).find((item) => item.kind === kind);
    const task = (group?.items || []).find((item) => state.selected.has(taskKey(item))) || group?.items?.[0];
    if (!task) {
      showMessage("请先勾选待填任务，或该分组暂无任务", true);
      return;
    }
    state.busy = true;
    render();
    api("/api/execute", { body: { provider: state.provider, scope: kind, task } })
      .then((result) => showMessage(`已启动会话：${result.title}`))
      .catch((error) => showMessage(error.message, true))
      .finally(() => {
        state.busy = false;
        render();
      });
  }
});

void refresh();
