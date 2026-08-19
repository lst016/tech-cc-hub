import { Globe2, History, Search } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { normalizeWorkbenchUrl } from "../utils/workbench-url";

const BROWSER_HISTORY_KEY = "tech-cc-hub:browser-workbench:recent-local-targets";

type BrowserStartPageProps = {
  value: string;
  workspaceKey: string;
  onValueChange: (value: string) => void;
  onEditingChange: (editing: boolean) => void;
  onSubmit: (value: string) => void;
  onOpenHistoryEntry: (url: string) => void;
};

export function resolveBrowserStartTarget(value: string, searchEngine: "baidu" | "google" = "baidu"): string {
  const input = value.trim();
  if (normalizeWorkbenchUrl(input)) return normalizeWorkbenchUrl(input)!;
  const searchUrl = searchEngine === "google" ? "https://www.google.com/search?q=" : "https://www.baidu.com/s?wd=";
  return `${searchUrl}${encodeURIComponent(input)}`;
}

function readHistory(workspaceKey: string) {
  try {
    const raw = window.localStorage.getItem(`${BROWSER_HISTORY_KEY}:${encodeURIComponent(workspaceKey || "__global__")}`);
    const values: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(values)) return [];
    return values.filter((value): value is string => typeof value === "string").slice(0, 20).map((url) => {
      try {
        return { url, title: new URL(url).host || url };
      } catch {
        return { url, title: url };
      }
    });
  } catch {
    return [];
  }
}

export function BrowserStartPage({
  value,
  workspaceKey,
  onValueChange,
  onEditingChange,
  onSubmit,
  onOpenHistoryEntry,
}: BrowserStartPageProps) {
  const [showHistory, setShowHistory] = useState(false);
  const [searchEngine, setSearchEngine] = useState<"baidu" | "google">("baidu");
  const [searchEngineMenuOpen, setSearchEngineMenuOpen] = useState(false);
  const history = useMemo(() => readHistory(workspaceKey), [workspaceKey, showHistory]);
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSubmit(resolveBrowserStartTarget(value, searchEngine));
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto border-b border-black/8 bg-white px-4 pb-12 pt-8" data-testid="browser-start-page">
      <div className="mx-auto w-full max-w-[704px]">
        <header className="flex flex-col items-center text-center">
          <span className="grid h-16 w-16 place-items-center rounded-2xl bg-surface-secondary text-ink-600">
            <Globe2 className="h-8 w-8" strokeWidth={1.8} aria-hidden="true" />
          </span>
          <h2 className="mt-3 text-[24px] font-semibold leading-8 tracking-[-0.02em] text-ink-900">浏览器</h2>
        </header>

        <form className="mx-auto mt-7 flex h-[54px] max-w-[648px] items-center gap-3 rounded-full bg-surface-secondary px-5 focus-within:ring-2 focus-within:ring-accent/25" onSubmit={handleSubmit}>
          <Search className="h-5 w-5 shrink-0 text-muted" strokeWidth={1.8} aria-hidden="true" />
          <input
            value={value}
            onChange={(event) => { onEditingChange(true); onValueChange(event.target.value); }}
            onBlur={() => onEditingChange(false)}
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink-800 outline-none placeholder:text-muted"
            placeholder="输入网址或搜索内容..."
            aria-label="输入网址或搜索内容"
            spellCheck={false}
          />
        </form>
        <section className="mt-9 rounded-xl border border-black/6 bg-white">
          <button
            type="button"
            onClick={() => setShowHistory((current) => !current)}
            className="flex min-h-12 w-full items-center gap-3 px-4 text-left"
            aria-expanded={showHistory}
          >
            <History className="h-4 w-4 text-muted" strokeWidth={1.8} aria-hidden="true" />
            <span className="flex-1 text-sm text-ink-800">历史</span>
            <svg viewBox="0 0 24 24" className={`h-4 w-4 text-muted transition ${showHistory ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          <div className={`grid transition-[grid-template-rows] duration-200 ${showHistory ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
            <div className="overflow-hidden">
              <div className="border-t border-black/6">
                {history.length > 0 ? history.map((entry) => (
                  <button key={entry.url} type="button" onClick={() => onOpenHistoryEntry(entry.url)} className="flex min-h-14 w-full items-center gap-3 border-b border-black/6 px-4 text-left last:border-b-0 hover:bg-surface-secondary">
                    <History className="h-4 w-4 shrink-0 text-muted" strokeWidth={1.8} aria-hidden="true" />
                    <span className="min-w-0 flex-1"><span className="block truncate text-sm text-ink-800">{entry.title}</span><span className="mt-0.5 block truncate text-xs text-muted">{entry.url}</span></span>
                  </button>
                )) : <p className="px-4 py-5 text-sm text-muted">暂无浏览记录</p>}
              </div>
            </div>
          </div>
        </section>

        <section className="relative mt-4 rounded-xl border border-black/6 bg-white">
          <button
            type="button"
            onClick={() => setSearchEngineMenuOpen((current) => !current)}
            className="flex min-h-12 w-full items-center gap-3 px-4 text-left"
            aria-expanded={searchEngineMenuOpen}
          >
            <Search className="h-4 w-4 text-muted" strokeWidth={1.8} aria-hidden="true" />
            <span className="flex-1 text-sm text-ink-800">默认搜索引擎</span>
            <span className="text-sm text-muted">{searchEngine === "baidu" ? "百度" : "Google"}</span>
            <svg viewBox="0 0 24 24" className={`h-4 w-4 text-muted transition ${searchEngineMenuOpen ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
          </button>
          {searchEngineMenuOpen && (
            <div className="absolute right-3 top-[calc(100%+0.5rem)] z-10 min-w-32 overflow-hidden rounded-xl border border-black/8 bg-white p-1 shadow-[0_12px_28px_rgba(15,23,42,0.14)]">
              {(["baidu", "google"] as const).map((engine) => (
                <button
                  key={engine}
                  type="button"
                  onClick={() => {
                    setSearchEngine(engine);
                    setSearchEngineMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm transition ${searchEngine === engine ? "bg-accent-subtle text-accent" : "text-ink-700 hover:bg-surface-secondary"}`}
                >
                  {engine === "baidu" ? "百度" : "Google"}
                  {searchEngine === engine && <span aria-hidden="true">✓</span>}
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
