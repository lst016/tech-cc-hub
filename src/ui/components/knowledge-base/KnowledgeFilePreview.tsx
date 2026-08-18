// 上游来源：src/renderer/components/FilePreview/* 与 knowledge/sections/KnowledgePageDetailSection.tsx。
// 本适配保留内嵌详情、固定返回栏、Markdown 预览/源码切换和就地错误状态。
import { useState } from "react";
import { ArrowLeft, CircleAlert, FileText, Loader2 } from "lucide-react";
import MDContent from "../../render/markdown";

export type KnowledgeFilePreviewValue = {
  id?: string;
  name: string;
  content?: string;
  language?: "markdown" | "text";
  sourceRoot?: string;
  status: "loading" | "ready" | "error";
  error?: string;
};

export function KnowledgeFilePreview({
  value,
  onBack,
}: {
  value: KnowledgeFilePreviewValue;
  onBack: () => void;
}) {
  const [mode, setMode] = useState<"preview" | "source">("preview");
  const isMarkdown = value.language === "markdown";

  return (
    <section
      aria-label={value.name}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-transparent text-ink-900"
    >
      <div className="relative flex h-11 min-h-11 shrink-0 items-center gap-2 px-3 after:pointer-events-none after:absolute after:inset-x-3 after:bottom-0 after:border-b after:border-black/8 after:content-['']">
        <button
          type="button"
          aria-label="返回数据源"
          onClick={onBack}
          className="grid h-6 w-6 shrink-0 place-items-center rounded text-muted transition-colors hover:bg-surface-secondary hover:text-ink-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded bg-surface-secondary">
          <FileText className="h-3.5 w-3.5 text-info" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">
          {value.name}
        </span>
        {isMarkdown && value.status === "ready" && (
          <div className="flex shrink-0 rounded-lg bg-surface-secondary p-0.5 text-xs">
            {(["preview", "source"] as const).map((nextMode) => (
              <button
                key={nextMode}
                type="button"
                onClick={() => setMode(nextMode)}
                className={`rounded-md px-2.5 py-1 transition-colors ${mode === nextMode ? "bg-white text-ink-900 shadow-sm" : "text-muted hover:text-ink-900"}`}
              >
                {nextMode === "preview" ? "预览" : "源码"}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {value.status === "loading" ? (
          <div
            role="status"
            className="flex h-full items-center justify-center gap-2 text-sm text-muted"
          >
            <Loader2 className="h-4 w-4 animate-spin" />
            正在读取文件…
          </div>
        ) : value.status === "error" ? (
          <div
            role="alert"
            className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center"
          >
            <CircleAlert className="h-7 w-7 text-error" />
            <strong className="text-sm">无法预览此文件</strong>
            <span className="max-w-xl text-xs leading-5 text-muted">
              {value.error}
            </span>
          </div>
        ) : isMarkdown && mode === "preview" ? (
          <article className="mx-auto w-full max-w-4xl px-6 py-5">
            <MDContent text={value.content ?? ""} sourceRoot={value.sourceRoot} />
          </article>
        ) : (
          <pre className="min-h-full whitespace-pre-wrap break-words px-5 py-4 font-mono text-[13px] leading-6 text-ink-700">
            {value.content}
          </pre>
        )}
      </div>
    </section>
  );
}
