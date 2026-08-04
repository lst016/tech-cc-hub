import {
  AlertCircle,
  ChevronRight,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  LogIn,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Unplug,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  connectWantaProvider,
  disconnectWantaApp,
  getWantaConnectionCatalog,
  getWantaProviderDetail,
  type WantaAuthType,
  type WantaConnectionCatalog,
  type WantaCredentialField,
  type WantaProvider,
  type WantaProviderDetail,
} from "../../lib/wanta-cloud-connections";

type AuthState = {
  status: "authenticated" | "unauthenticated";
  account?: {
    id: string;
    name: string;
    email?: string;
    username?: string;
    avatarUrl?: string;
  };
};

type SessionState = {
  authenticated: boolean;
  teams: Array<{ name: string; id?: string }>;
  error?: string;
};

type CatalogFilter = "all" | "connected" | "available" | "attention";

const filterLabels: Record<CatalogFilter, string> = {
  all: "全部",
  connected: "已连接",
  available: "可连接",
  attention: "需处理",
};

function errorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function authLabel(authType: WantaAuthType): string {
  switch (authType) {
    case "oauth2": return "OAuth 2.0";
    case "api_key": return "API Key / Token";
    case "custom_credential": return "自定义凭据";
    case "federated": return "联合身份";
    case "no_auth": return "免配置";
  }
}

function statusLabel(provider: WantaProvider): string {
  if (provider.status === "connected") return provider.authTypes.length === 1 && provider.authTypes[0] === "no_auth" ? "免配置" : "已连接";
  if (provider.status === "needs_attention") return "需处理";
  return "可连接";
}

function ProviderIcon({ provider, size = "md" }: { provider: WantaProvider; size?: "md" | "lg" }) {
  const [failed, setFailed] = useState(false);
  const className = size === "lg" ? "h-14 w-14 rounded-2xl" : "h-10 w-10 rounded-xl";
  if (provider.iconUrl && !failed) {
    return (
      <span className={`flex shrink-0 items-center justify-center overflow-hidden border border-[#E5E6EB] bg-white ${className}`}>
        <img src={provider.iconUrl} alt="" className="h-full w-full object-contain p-2" onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span className={`flex shrink-0 items-center justify-center border border-[#E5E6EB] bg-[#F7F8FA] font-semibold text-[#4E5969] ${className}`}>
      {provider.displayName.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function WantaCloudConnectorPage() {
  const [authState, setAuthState] = useState<AuthState | null>(null);
  const [sessionState, setSessionState] = useState<SessionState | null>(null);
  const [activeTeam, setActiveTeam] = useState("");
  const [catalog, setCatalog] = useState<WantaConnectionCatalog | null>(null);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [busy, setBusy] = useState<"login" | "logout" | "refresh" | null>("refresh");
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CatalogFilter>("all");
  const [selectedService, setSelectedService] = useState<string | null>(null);

  const refreshSession = useCallback(async () => {
    setBusy((current) => current ?? "refresh");
    setError(null);
    try {
      const [auth, session] = await Promise.all([
        window.electron.invoke<AuthState>("wanta-cloud:auth-state"),
        window.electron.invoke<SessionState>("wanta-cloud:session-state"),
      ]);
      setAuthState(auth);
      setSessionState(session);
      setActiveTeam((current) => session.teams.some((team) => team.name === current) ? current : session.teams[0]?.name ?? "");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }, []);

  const refreshCatalog = useCallback(async () => {
    if (!activeTeam) {
      setCatalog(null);
      return;
    }
    setCatalogBusy(true);
    setError(null);
    try {
      const next = await getWantaConnectionCatalog(activeTeam);
      setCatalog(next);
      setSelectedService((current) => current && next.providers.some((provider) => provider.service === current)
        ? current
        : next.providers[0]?.service ?? null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setCatalogBusy(false);
    }
  }, [activeTeam]);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  useEffect(() => {
    if (authState?.status === "authenticated" && activeTeam) void refreshCatalog();
  }, [activeTeam, authState?.status, refreshCatalog]);

  useEffect(() => {
    if (authState?.status !== "authenticated" || !activeTeam) return;
    void window.electron.invoke("wanta-cloud:set-active-team", activeTeam);
  }, [activeTeam, authState?.status]);

  useEffect(() => {
    const refreshOnFocus = () => {
      void refreshSession();
      if (activeTeam) void refreshCatalog();
    };
    const electronApi = window.electron as typeof window.electron & {
      onWantaCloudAuthStateChanged?: typeof window.electron.onWantaCloudAuthStateChanged;
      onWantaCloudConnectorOAuthComplete?: typeof window.electron.onWantaCloudConnectorOAuthComplete;
    };
    const unsubscribeAuth = typeof electronApi.onWantaCloudAuthStateChanged === "function"
      ? electronApi.onWantaCloudAuthStateChanged(refreshOnFocus)
      : () => {};
    const unsubscribeConnector = typeof electronApi.onWantaCloudConnectorOAuthComplete === "function"
      ? electronApi.onWantaCloudConnectorOAuthComplete(() => void refreshCatalog())
      : () => {};
    window.addEventListener("focus", refreshOnFocus);
    return () => {
      window.removeEventListener("focus", refreshOnFocus);
      unsubscribeAuth();
      unsubscribeConnector();
    };
  }, [activeTeam, refreshCatalog, refreshSession]);

  const login = useCallback(async () => {
    setBusy("login");
    setError(null);
    try {
      const state = await window.electron.invoke<AuthState>("wanta-cloud:login");
      setAuthState(state);
      await refreshSession();
    } catch (cause) {
      setError(errorMessage(cause));
      setBusy(null);
    }
  }, [refreshSession]);

  const logout = useCallback(async () => {
    setBusy("logout");
    setError(null);
    try {
      const state = await window.electron.invoke<AuthState>("wanta-cloud:logout");
      setAuthState(state);
      setSessionState({ authenticated: false, teams: [] });
      setCatalog(null);
      setActiveTeam("");
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(null);
    }
  }, []);

  const providers = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return (catalog?.providers ?? []).filter((provider) => {
      const matchesQuery = !normalizedQuery || [
        provider.displayName,
        provider.service,
        provider.description ?? "",
        ...provider.categoryLabels,
      ].some((value) => value.toLowerCase().includes(normalizedQuery));
      if (!matchesQuery) return false;
      if (filter === "connected") return provider.status === "connected" && provider.apps.length > 0;
      if (filter === "available") return provider.status === "available";
      if (filter === "attention") return provider.status === "needs_attention";
      return true;
    });
  }, [catalog?.providers, filter, query]);

  const selectedProvider = catalog?.providers.find((provider) => provider.service === selectedService) ?? null;
  const authenticated = authState?.status === "authenticated";
  const account = authState?.account;

  if (authState === null) {
    return <LoadingState label="正在读取 OpenConnector 登录状态…" />;
  }

  if (!authenticated) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center rounded-2xl border border-[#E5E6EB] bg-[#F7F8FA] p-8">
        <div className="w-full max-w-2xl rounded-2xl border border-[#E5E6EB] bg-white p-8 text-center shadow-sm">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#FFF2E8] text-[#D4743F]"><LogIn className="h-7 w-7" /></div>
          <h2 className="mt-5 text-xl font-semibold text-[#1D2129]">登录 OpenConnector</h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#86909C]">登录完成后直接进入 OpenConnector 目录，管理平台授权和连接账号。</p>
          <button type="button" className="mt-6 inline-flex h-11 min-w-64 items-center justify-center gap-2 rounded-xl bg-[#D4743F] px-5 text-sm font-semibold text-white hover:bg-[#C56734] disabled:opacity-70" onClick={() => void login()} disabled={busy !== null}>
            {busy === "login" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
            {busy === "login" ? "等待浏览器完成登录…" : "使用浏览器登录"}
          </button>
          {error ? <ErrorNotice message={error} /> : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[#E5E6EB] bg-white shadow-sm">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[#E5E6EB] bg-[#F8F9FB] px-5 py-3.5">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-[#1D2129]">连接器中心</h1>
          <p className="mt-0.5 text-xs text-[#86909C]">OpenConnector 云端连接器</p>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          {sessionState?.teams.length ? (
            <select value={activeTeam} onChange={(event) => setActiveTeam(event.target.value)} className="h-9 max-w-56 rounded-lg border border-[#D9DDE5] bg-white px-3 text-xs text-[#4E5969] outline-none focus:border-[#D4743F]">
              {sessionState.teams.map((team) => <option key={team.id || team.name} value={team.name}>{team.name}</option>)}
            </select>
          ) : null}
          <span className="hidden max-w-48 truncate text-xs text-[#86909C] xl:block">{account?.email || account?.name}</span>
          <button type="button" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D9DDE5] bg-white px-3 text-xs text-[#4E5969] hover:bg-[#F2F3F5] disabled:opacity-50" onClick={() => void refreshCatalog()} disabled={!activeTeam || catalogBusy}>
            <RefreshCw className={`h-3.5 w-3.5 ${catalogBusy ? "animate-spin" : ""}`} />刷新
          </button>
          <button type="button" title="退出登录" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D9DDE5] bg-white px-3 text-xs text-[#4E5969] hover:bg-[#F2F3F5]" onClick={() => void logout()}>
            <LogOut className="h-3.5 w-3.5" />退出
          </button>
        </div>
      </header>

      {!activeTeam ? (
        <div className="flex flex-1 items-center justify-center bg-[#F7F8FA] p-8">
          <div className="max-w-xl rounded-xl border border-[#FFE7BA] bg-[#FFFBE6] px-5 py-4 text-sm text-[#AD6800]">
            {sessionState?.error || "当前账号没有可用团队，OpenConnector 需要先选择一个团队工作区。"}
          </div>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(330px,420px)_minmax(0,1fr)] bg-[#F7F8FA]">
          <aside className="flex min-h-0 flex-col border-r border-[#E5E6EB] bg-white">
            <div className="shrink-0 space-y-3 border-b border-[#E5E6EB] p-4">
              <label className="flex h-11 items-center gap-2 rounded-xl border border-[#D9DDE5] bg-[#F7F8FA] px-3 focus-within:border-[#D4743F] focus-within:bg-white">
                <Search className="h-4 w-4 shrink-0 text-[#86909C]" />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索平台、类别" className="min-w-0 flex-1 bg-transparent text-sm text-[#1D2129] outline-none placeholder:text-[#A9AFBA]" />
              </label>
              <div className="flex gap-1 overflow-x-auto pb-1">
                {(Object.keys(filterLabels) as CatalogFilter[]).map((item) => {
                  const count = item === "all"
                    ? catalog?.providerCount ?? 0
                    : item === "connected"
                      ? catalog?.connectedProviderCount ?? 0
                      : item === "available"
                        ? catalog?.providers.filter((provider) => provider.status === "available").length ?? 0
                        : catalog?.providers.filter((provider) => provider.status === "needs_attention").length ?? 0;
                  return (
                    <button key={item} type="button" onClick={() => setFilter(item)} className={`shrink-0 rounded-lg px-2.5 py-1.5 text-xs font-medium ${filter === item ? "bg-[#FFF2E8] text-[#C45F2B]" : "text-[#4E5969] hover:bg-[#F2F3F5]"}`}>
                      {filterLabels[item]} {catalogBusy && !catalog ? "…" : count}
                    </button>
                  );
                })}
              </div>
              <p className="text-xs text-[#86909C]">{providers.length} 个平台 · {catalog?.apps.length ?? 0} 个已连接账号</p>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 [scrollbar-gutter:stable]">
              {catalogBusy && !catalog ? <LoadingState label="正在读取 OpenConnector 目录…" compact /> : null}
              {!catalogBusy && providers.length === 0 ? <div className="py-20 text-center text-sm text-[#86909C]">没有匹配的平台</div> : null}
              <div className="grid gap-2">
                {providers.map((provider) => (
                  <button key={provider.service} type="button" onClick={() => setSelectedService(provider.service)} className={`group grid min-h-[68px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 rounded-xl border px-3 py-2 text-left transition ${selectedService === provider.service ? "border-[#E7A47E] bg-[#FFF5EE] shadow-[inset_0_0_0_1px_#F2C2A6]" : "border-[#E5E6EB] bg-white hover:border-[#D9A487] hover:bg-[#FFFAF7]"}`}>
                    <ProviderIcon provider={provider} />
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-[#1D2129]">{provider.displayName}</span>
                      <span className="mt-0.5 block truncate text-xs text-[#86909C]">{provider.categoryLabels.slice(0, 2).join(" · ") || provider.authTypes.map(authLabel).join(" / ")}</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className={`h-2 w-2 rounded-full ${provider.status === "connected" ? "bg-[#00B42A]" : provider.status === "needs_attention" ? "bg-[#F7BA1E]" : "bg-[#C9CDD4]"}`} />
                      <ChevronRight className="h-4 w-4 text-[#A9AFBA]" />
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </aside>

          <main className="min-h-0 overflow-y-auto overscroll-contain p-5 [scrollbar-gutter:stable]">
            {error ? <ErrorNotice message={error} /> : null}
            {selectedProvider ? (
              <ProviderDetailPane
                provider={selectedProvider}
                teamName={activeTeam}
                actionsEnabled={catalog?.appsStatus === "ready"}
                onChanged={refreshCatalog}
              />
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-[#86909C]">选择一个平台查看连接方式和账号</div>
            )}
          </main>
        </div>
      )}
    </div>
  );
}

function ProviderDetailPane({
  provider,
  teamName,
  actionsEnabled,
  onChanged,
}: {
  provider: WantaProvider;
  teamName: string;
  actionsEnabled: boolean;
  onChanged: () => Promise<void>;
}) {
  const [detail, setDetail] = useState<WantaProviderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAuth, setSelectedAuth] = useState<WantaAuthType | null>(provider.authTypes[0] ?? null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setError(null);
    setDetail(null);
    setSelectedAuth(provider.authTypes[0] ?? null);
    setValues({});
    void getWantaProviderDetail(provider).then((next) => {
      if (current) setDetail(next);
    }).catch((cause) => {
      if (current) setError(errorMessage(cause));
    }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; };
  }, [provider]);

  const fields = useMemo(() => {
    if (!detail || !selectedAuth) return [];
    if (selectedAuth === "api_key") return detail.apiKeyConfig?.extraFields ?? [];
    if (selectedAuth === "custom_credential") return detail.customCredentialConfig?.fields ?? [];
    if (selectedAuth === "federated") return detail.federatedCredentialConfig?.fields ?? [];
    return [];
  }, [detail, selectedAuth]);

  const submit = async () => {
    if (!selectedAuth) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await connectWantaProvider({
        teamName,
        service: provider.service,
        authType: selectedAuth,
        apiKey: values.apiKey,
        values: Object.fromEntries(Object.entries(values).filter(([key]) => key !== "apiKey")),
      });
      if (result.authorizationUrl) await window.electron.invoke("shell:openExternal", result.authorizationUrl);
      else await onChanged();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSubmitting(false);
    }
  };

  const disconnect = async (appId: string) => {
    setSubmitting(true);
    setError(null);
    try {
      await disconnectWantaApp(teamName, appId);
      await onChanged();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl rounded-2xl border border-[#E5E6EB] bg-white p-6 shadow-sm">
      <div className="flex items-start justify-between gap-4 border-b border-[#E5E6EB] pb-5">
        <div className="flex min-w-0 items-start gap-4">
          <ProviderIcon provider={provider} size="lg" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-2xl font-semibold text-[#1D2129]">{provider.displayName}</h2>
              <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${provider.status === "connected" ? "bg-[#E8FFEA] text-[#00A870]" : provider.status === "needs_attention" ? "bg-[#FFF7E8] text-[#D46B08]" : "bg-[#F2F3F5] text-[#4E5969]"}`}>{statusLabel(provider)}</span>
            </div>
            <p className="mt-1 text-sm text-[#86909C]">{provider.categoryLabels.join(" · ") || provider.service}</p>
          </div>
        </div>
        {detail?.homepageUrl ? <button type="button" onClick={() => void window.electron.invoke("shell:openExternal", detail.homepageUrl)} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D9DDE5] px-3 text-xs text-[#4E5969] hover:bg-[#F7F8FA]"><ExternalLink className="h-3.5 w-3.5" />官网</button> : null}
      </div>

      {loading ? <LoadingState label="正在读取平台详情…" compact /> : null}
      {error ? <ErrorNotice message={error} /> : null}
      {detail ? (
        <>
          {detail.description ? <p className="mt-5 text-sm leading-6 text-[#4E5969]">{detail.description}</p> : null}
          <section className="mt-6">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#1D2129]">已连接账号</h3>
              <span className="text-xs text-[#86909C]">{provider.apps.length} 个连接</span>
            </div>
            <div className="mt-3 overflow-hidden rounded-xl border border-[#E5E6EB]">
              {provider.apps.length ? provider.apps.map((app) => (
                <div key={app.id} className="flex items-center justify-between gap-3 border-b border-[#E5E6EB] px-4 py-3 last:border-b-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2"><span className="truncate text-sm font-medium text-[#1D2129]">{app.alias || app.accountLabel || app.displayName || app.connectionName || "default"}</span>{app.isDefault ? <span className="rounded bg-[#F2F3F5] px-1.5 py-0.5 text-[11px] text-[#86909C]">默认</span> : null}</div>
                    <p className="mt-0.5 text-xs text-[#86909C]">{app.authType ? authLabel(app.authType) : "未知授权"} · {app.status === "active" ? "可用" : "需处理"}</p>
                  </div>
                  <button type="button" disabled={!actionsEnabled || submitting} onClick={() => void disconnect(app.id)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#FFD6D2] px-2.5 text-xs text-[#D4380D] hover:bg-[#FFF1F0] disabled:cursor-not-allowed disabled:opacity-50"><Unplug className="h-3.5 w-3.5" />断开</button>
                </div>
              )) : <div className="px-4 py-7 text-center text-sm text-[#86909C]">尚未连接账号</div>}
            </div>
          </section>

          <section className="mt-6 border-t border-[#E5E6EB] pt-5">
            <div className="flex items-center gap-2"><Plus className="h-4 w-4 text-[#D4743F]" /><h3 className="text-sm font-semibold text-[#1D2129]">添加连接</h3></div>
            {!actionsEnabled ? (
              <div className="mt-3 rounded-xl border border-dashed border-[#D9DDE5] bg-[#F7F8FA] px-4 py-3 text-xs leading-5 text-[#86909C]">
                当前团队的连接状态不可用或只有只读权限，平台目录仍可浏览，但暂不能新增或断开连接。
              </div>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              {provider.authTypes.map((authType) => <button key={authType} type="button" disabled={!actionsEnabled} onClick={() => { setSelectedAuth(authType); setValues({}); }} className={`rounded-lg border px-3 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${selectedAuth === authType ? "border-[#E7A47E] bg-[#FFF2E8] text-[#C45F2B]" : "border-[#D9DDE5] bg-white text-[#4E5969] hover:bg-[#F7F8FA]"}`}>{authLabel(authType)}</button>)}
            </div>
            <ConnectionFields authType={selectedAuth} detail={detail} fields={fields} values={values} onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))} />
            <button type="button" disabled={!actionsEnabled || !selectedAuth || submitting} onClick={() => void submit()} className="mt-4 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-[#D4743F] px-4 text-sm font-semibold text-white hover:bg-[#C56734] disabled:cursor-not-allowed disabled:opacity-60">
              {submitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : selectedAuth === "oauth2" ? <ExternalLink className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
              {selectedAuth === "oauth2" ? "使用浏览器授权" : selectedAuth === "no_auth" ? "启用平台" : "连接平台"}
            </button>
          </section>
        </>
      ) : null}
    </div>
  );
}

function ConnectionFields({ authType, detail, fields, values, onChange }: { authType: WantaAuthType | null; detail: WantaProviderDetail; fields: WantaCredentialField[]; values: Record<string, string>; onChange: (key: string, value: string) => void }) {
  if (!authType || authType === "oauth2" || authType === "no_auth") {
    return <div className="mt-4 rounded-xl border border-[#F2D3C2] bg-[#FFF8F3] px-4 py-3 text-xs leading-5 text-[#7A4B32]">{authType === "oauth2" ? "点击后将在系统浏览器打开官方授权页，完成后自动返回桌面端。" : "该平台无需账号凭据，可直接启用。"}</div>;
  }
  return (
    <div className="mt-4 grid gap-3 rounded-xl border border-[#E5E6EB] bg-[#F8F9FB] p-4">
      {authType === "api_key" ? <FieldInput field={{ key: "apiKey", label: detail.apiKeyConfig?.label || "API Key / Token", placeholder: detail.apiKeyConfig?.placeholder, description: detail.apiKeyConfig?.description, required: true, secret: true }} value={values.apiKey ?? ""} onChange={onChange} /> : null}
      {fields.map((field) => <FieldInput key={field.key} field={field} value={values[field.key] ?? ""} onChange={onChange} />)}
    </div>
  );
}

function FieldInput({ field, value, onChange }: { field: WantaCredentialField; value: string; onChange: (key: string, value: string) => void }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-xs font-medium text-[#1D2129]">{field.label}{field.required ? <span className="ml-1 text-[#F53F3F]">必填</span> : null}</span>
      <input type={field.secret ? "password" : field.valueType === "number" ? "number" : "text"} value={value} onChange={(event) => onChange(field.key, event.target.value)} placeholder={field.placeholder} className="h-10 rounded-lg border border-[#D9DDE5] bg-white px-3 text-sm text-[#1D2129] outline-none focus:border-[#D4743F]" />
      {field.description ? <span className="text-xs leading-5 text-[#86909C]">{field.description}</span> : null}
    </label>
  );
}

function LoadingState({ label, compact = false }: { label: string; compact?: boolean }) {
  return <div className={`flex items-center justify-center text-sm text-[#86909C] ${compact ? "py-10" : "min-h-[720px] flex-1 rounded-2xl border border-[#E5E6EB] bg-white"}`}><LoaderCircle className="mr-2 h-4 w-4 animate-spin" />{label}</div>;
}

function ErrorNotice({ message }: { message: string }) {
  return <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#FFD6D2] bg-[#FFF1F0] px-4 py-3 text-sm text-[#D4380D]"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /><span className="min-w-0 break-words">{message}</span></div>;
}
