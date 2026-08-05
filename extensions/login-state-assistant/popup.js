// tech-cc-hub 扩展 popup：纯状态展示页，无操作按钮（全部由 Agent 程序化调用）
const versionBadge = document.getElementById("versionBadge");
const connBadge = document.getElementById("connBadge");
const extId = document.getElementById("extId");
const fixedDomains = document.getElementById("fixedDomains");
const authorized = document.getElementById("authorized");

function refresh() {
  chrome.runtime.sendMessage({ type: "get.status" }).then((res) => {
    if (versionBadge) versionBadge.textContent = res?.version ? `v${res.version}` : "v?";
    if (connBadge) {
      connBadge.textContent = res?.connected ? "已连接" : "未连接";
      connBadge.className = "badge " + (res?.connected ? "on" : "off");
    }
    if (extId) extId.textContent = res?.extensionId || "?";
    if (fixedDomains) fixedDomains.textContent = (res?.fixedDomains || []).join(", ") || "—";
    if (authorized) authorized.textContent = (res?.authorizedDomains || []).join(", ") || "无";
  }).catch(() => {
    if (connBadge) {
      connBadge.textContent = "后台无响应";
      connBadge.className = "badge off";
    }
  });
}

refresh();
setInterval(refresh, 2000);
