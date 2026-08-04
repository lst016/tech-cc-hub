// Source: https://github.com/oomol-lab/wanta (Apache-2.0),
// src/routes/Connections/OpenConnectorConnectionsPanel.tsx.
// Adapted to tech-cc-hub's Electron IPC and product design tokens.
import { useEffect, useState } from "react";
import { ExternalLink, KeyRound, Loader2, RefreshCw, Server, Settings2, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";

import type {
  OpenConnectorAppSummary,
  OpenConnectorStatus,
  OpenConnectorSummary,
  OpenConnectorTestResult,
} from "../../../electron/libs/openconnector/openconnector-runtime";
import type { DevElectronRuntimeSource } from "../../dev-electron-shim";

type OpenConnectorSettingsPageProps = {
  runtimeSource: DevElectronRuntimeSource;
};

const statusMeta: Record<OpenConnectorStatus["kind"], { label: string; className: string }> = {
  unknown: { label: "尚未检测", className: "border-ink-900/10 bg-surface-secondary text-muted" },
  online: { label: "运行正常", className: "border-success/20 bg-success-light text-success" },
  offline: { label: "服务不可达", className: "border-warning/20 bg-warning-light text-warning" },
  unauthorized: { label: "令牌未授权", className: "border-error/20 bg-error-light text-error" },
  incompatible: { label: "非兼容服务", className: "border-error/20 bg-error-light text-error" },
};

function getTestResultMessage(result: OpenConnectorTestResult | { kind: "error"; error: string }): string {
  if (result.kind === "online") return "本机 OpenConnector 连接测试通过。";
  if (result.kind === "unauthorized") return "本机服务可访问，但运行令牌未获授权。";
  if (result.kind === "offline") return result.reason === "timeout" ? "本机 OpenConnector 连接超时。" : "无法连接到本机 OpenConnector 服务。";
  if (result.kind === "incompatible") return "目标地址不是兼容的 OpenConnector 服务。";
  return result.error;
}

export function OpenConnectorSettingsPage({ runtimeSource }: OpenConnectorSettingsPageProps) {
  const [summary, setSummary] = useState<OpenConnectorSummary | null>(null);
  const [status, setStatus] = useState<OpenConnectorStatus>({ kind: "unknown" });
  const [apps, setApps] = useState<OpenConnectorAppSummary[]>([]);
  const [baseUrl, setBaseUrl] = useState("");
  const [consoleUrl, setConsoleUrl] = useState("");
  const [consoleUrlExplicit, setConsoleUrlExplicit] = useState(false);
  const [runtimeToken, setRuntimeToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [appsLoading, setAppsLoading] = useState(true);
  const [appsError, setAppsError] = useState<string | null>(null);
  const [showRuntimeSettings, setShowRuntimeSettings] = useState(false);

  const load = async () => {
    const [nextSummary, nextStatus] = await Promise.all([
      window.electron.getOpenConnectorSummary(),
      window.electron.getOpenConnectorStatus(),
    ]);
    setSummary(nextSummary);
    setStatus(nextStatus);
    setBaseUrl(nextSummary?.baseUrl ?? "");
    setConsoleUrl(nextSummary?.consoleUrl ?? "");
    setConsoleUrlExplicit(Boolean(nextSummary && nextSummary.consoleUrl !== nextSummary.baseUrl));
  };

  const loadApps = async () => {
    setAppsLoading(true);
    setAppsError(null);
    try {
      const result = await window.electron.listOpenConnectorApps();
      if (!result.success) {
        setApps([]);
        setAppsError(result.error ?? "无法读取本机 OpenConnector 的平台列表。");
        return;
      }
      setApps(result.apps ?? []);
    } finally {
      setAppsLoading(false);
    }
  };

  const refresh = async () => {
    await load();
    await loadApps();
  };

  useEffect(() => {
    void Promise.all([load(), loadApps()]).catch((error) => {
      toast.error(error instanceof Error ? error.message : "无法读取本机连接器状态。 ");
    });
  }, []);

  const handleTest = async () => {
    setBusy(true);
    try {
      const result = await window.electron.testOpenConnector({
        baseUrl,
        ...(runtimeToken ? { runtimeToken } : {}),
      });
      const message = getTestResultMessage(result);
      if (result.kind === "online") toast.success(message); else toast.error(message);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    setBusy(true);
    try {
      const result = await window.electron.saveOpenConnector({
        baseUrl,
        ...(consoleUrlExplicit && consoleUrl ? { consoleUrl } : {}),
        ...(runtimeToken ? { runtimeToken } : {}),
      });
      if (!result.success) {
        toast.error(result.error ?? "保存本机 OpenConnector 配置失败。 ");
        return;
      }
      setRuntimeToken("");
      setShowRuntimeSettings(false);
      toast.success("本机 OpenConnector 已更新。令牌不会返回到界面。");
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleClearToken = async () => {
    setBusy(true);
    try {
      const result = await window.electron.clearOpenConnectorToken();
      if (!result.success) {
        toast.error(result.error ?? "清除运行令牌失败。 ");
        return;
      }
      toast.success("已清除 OpenConnector 运行令牌。");
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const handleOpenConsole = () => {
    if (!summary?.consoleUrl) {
      setShowRuntimeSettings(true);
      toast.error("请先完成本机 OpenConnector 设置。");
      return;
    }
    window.open(summary.consoleUrl, "_blank", "noopener,noreferrer");
  };

  const supportsMutation = runtimeSource === "electron";
  const meta = statusMeta[status.kind];

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-5 pb-8">
      <section className="grid gap-4 rounded-xl border border-ink-900/8 bg-white p-5 shadow-soft">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-ink-900/8 bg-surface-secondary text-ink-700">
              <Server className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-ink-900">连接器平台</h2>
              <p className="mt-1 truncate text-sm text-muted">{summary?.baseUrl ?? "本机 OpenConnector 尚未完成初始化"}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={() => setShowRuntimeSettings((current) => !current)} className="inline-flex h-9 items-center gap-2 rounded-lg border border-ink-900/8 bg-white px-3 text-sm font-medium text-ink-800 hover:bg-surface-secondary disabled:opacity-50">
              <Settings2 className="h-4 w-4" />{showRuntimeSettings ? "收起设置" : "本机设置"}
            </button>
            <button type="button" disabled={appsLoading || busy} onClick={() => void refresh()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-ink-900/8 bg-white px-3 text-sm font-medium text-ink-800 hover:bg-surface-secondary disabled:opacity-50">
              <RefreshCw className={`h-4 w-4 ${appsLoading ? "animate-spin" : ""}`} />刷新
            </button>
            <button type="button" disabled={busy} onClick={handleOpenConsole} className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50">
              <ExternalLink className="h-4 w-4" />打开平台
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${meta.className}`}>{meta.label}</span>
          <span className="text-xs text-muted">平台授权、账号连接和 OAuth 管理由本机 OpenConnector 统一处理。</span>
        </div>
      </section>

      {showRuntimeSettings ? (
        <section className="grid gap-4 rounded-xl border border-ink-900/8 bg-white p-5 shadow-soft">
          <div>
            <h3 className="text-sm font-bold text-ink-900">本机运行时</h3>
            <p className="mt-1 text-xs leading-5 text-muted">默认使用已随软件集成的本机 OpenConnector。仅在首次初始化或迁移本机服务时调整地址与令牌。</p>
          </div>
          <label className="grid gap-1.5">
            <span className="text-sm font-medium text-ink-800">OpenConnector API 地址</span>
            <input value={baseUrl} disabled={!supportsMutation || busy} onChange={(event) => setBaseUrl(event.target.value)} placeholder="http://127.0.0.1:3000" className="h-10 rounded-lg border border-ink-900/10 px-3 text-sm outline-none focus:border-accent disabled:bg-surface-secondary" />
          </label>
          <label className="grid gap-1.5">
            <span className="text-sm font-medium text-ink-800">Console 地址</span>
            <input value={consoleUrlExplicit ? consoleUrl : ""} disabled={!supportsMutation || busy} onChange={(event) => { setConsoleUrl(event.target.value); setConsoleUrlExplicit(Boolean(event.target.value.trim())); }} placeholder="留空时与 API 地址相同" className="h-10 rounded-lg border border-ink-900/10 px-3 text-sm outline-none focus:border-accent disabled:bg-surface-secondary" />
          </label>
          <label className="grid gap-1.5">
            <span className="flex items-center gap-2 text-sm font-medium text-ink-800"><KeyRound className="h-4 w-4" />运行令牌 {summary?.tokenConfigured ? <em className="text-xs not-italic font-normal text-success">已保存；留空会保留</em> : null}</span>
            <input type="password" value={runtimeToken} disabled={!supportsMutation || busy} onChange={(event) => setRuntimeToken(event.target.value)} placeholder={summary?.tokenConfigured ? "输入新令牌以替换" : "可选：Bearer token"} className="h-10 rounded-lg border border-ink-900/10 px-3 text-sm outline-none focus:border-accent disabled:bg-surface-secondary" autoComplete="off" />
            <span className="flex items-center gap-1.5 text-xs text-muted"><ShieldCheck className="h-3.5 w-3.5" />令牌只在提交时进入主进程，并使用系统安全存储加密。</span>
          </label>
          <div className="flex flex-wrap items-center gap-2 border-t border-ink-900/8 pt-4">
            <button type="button" disabled={!supportsMutation || busy} onClick={() => void handleTest()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-ink-900/8 px-3 text-sm font-medium text-ink-800 hover:bg-surface-secondary disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${busy ? "animate-spin" : ""}`} />测试本机服务</button>
            <button type="button" disabled={!supportsMutation || busy} onClick={() => void handleSave()} className="inline-flex h-9 items-center gap-2 rounded-lg bg-accent px-3 text-sm font-semibold text-white hover:bg-accent-hover disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}保存本机设置</button>
            {summary?.tokenConfigured ? <button type="button" disabled={!supportsMutation || busy} onClick={() => void handleClearToken()} className="ml-auto inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-error hover:bg-error-light disabled:opacity-50"><Trash2 className="h-4 w-4" />清除令牌</button> : null}
          </div>
          {!supportsMutation ? <p className="rounded-lg bg-warning-light px-3 py-2 text-xs text-warning">浏览器预览态不保存本机连接器设置；请在 Electron 客户端中操作。</p> : null}
        </section>
      ) : null}

      <section className="overflow-hidden rounded-xl border border-ink-900/8 bg-white shadow-soft">
        <div className="border-b border-ink-900/8 px-5 py-4">
          <h3 className="text-sm font-bold text-ink-900">已连接的平台</h3>
          <p className="mt-1 text-xs text-muted">由本机 OpenConnector 返回；在平台中完成连接后刷新此列表。</p>
        </div>
        {appsError ? (
          <div className="p-8 text-center text-sm text-error">{appsError}</div>
        ) : appsLoading ? (
          <div className="p-8 text-center text-sm text-muted">正在读取已连接的平台…</div>
        ) : apps.length === 0 ? (
          <div className="p-8 text-center text-sm text-muted">尚未连接任何平台。打开平台后完成 OAuth 或账号授权。</div>
        ) : (
          <div className="divide-y divide-ink-900/8">
            {apps.map((app) => {
              const manageUrl = summary?.consoleUrl ? `${summary.consoleUrl.replace(/\/+$/, "")}/providers/${encodeURIComponent(app.service)}` : null;
              return (
                <div key={`${app.service}:${app.connectionName}`} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink-900">{app.displayName || app.service}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${app.status === "active" ? "bg-success-light text-success" : "bg-surface-secondary text-muted"}`}>{app.status === "active" ? "已连接" : "已断开"}</span>
                      {app.isDefault ? <span className="rounded-full bg-accent-subtle px-2 py-0.5 text-[11px] font-semibold text-accent">默认账号</span> : null}
                    </div>
                    <p className="mt-1 truncate text-xs text-muted">{app.accountLabel || app.connectionName} · {app.authType}</p>
                  </div>
                  <button type="button" disabled={!manageUrl} onClick={() => manageUrl && window.open(manageUrl, "_blank", "noopener,noreferrer")} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-ink-900/8 px-2.5 text-xs font-medium text-ink-800 hover:bg-surface-secondary disabled:opacity-50"><ExternalLink className="h-3.5 w-3.5" />管理</button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
