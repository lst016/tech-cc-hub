// 上游来源：src/renderer/pages/knowledge/panels/dataSource/KnowledgeItemChunkDetailPanel.tsx。
import { ArrowLeft, CircleAlert, FileText, Loader2 } from "lucide-react";

export type KnowledgeChunk = { id: string; index: number; content: string };
export type KnowledgeChunkPreviewValue = {
  name: string;
  status: "loading" | "ready" | "error";
  chunks?: KnowledgeChunk[];
  error?: string;
};

export function KnowledgeChunkPreview({
  value,
  onBack,
}: {
  value: KnowledgeChunkPreviewValue;
  onBack: () => void;
}) {
  return (
    <section
      aria-label={`${value.name} Chunks`}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <div className="relative flex h-11 shrink-0 items-center gap-2 px-3 after:pointer-events-none after:absolute after:inset-x-3 after:bottom-0 after:border-b after:border-black/8 after:content-['']">
        <button
          type="button"
          aria-label="返回数据源"
          onClick={onBack}
          className="grid h-6 w-6 place-items-center rounded text-muted hover:bg-surface-secondary hover:text-ink-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <span className="grid h-6 w-6 place-items-center rounded bg-surface-secondary">
          <FileText className="h-3.5 w-3.5 text-info" />
        </span>
        <div className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">
            {value.name}
          </span>
          <span className="text-xs text-muted">
            {value.status === "ready"
              ? `${value.chunks?.length ?? 0} 个 Chunks`
              : "索引片段"}
          </span>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
        {value.status === "loading" ? (
          <div className="flex h-full items-center justify-center gap-2 text-sm text-muted">
            <Loader2 className="h-4 w-4 animate-spin" />
            正在读取 Chunks…
          </div>
        ) : value.status === "error" ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-sm">
            <CircleAlert className="h-7 w-7 text-error" />
            <strong>无法读取 Chunks</strong>
            <span className="text-xs text-muted">{value.error}</span>
          </div>
        ) : value.chunks?.length ? (
          <div className="space-y-2">
            {value.chunks.map((chunk) => (
              <article
                key={chunk.id}
                className="rounded-lg border border-black/8 bg-white p-3 transition hover:border-black/15"
              >
                <div className="mb-2 flex items-center gap-2">
                  <span className="grid h-5 w-5 place-items-center rounded bg-accent-subtle text-xs text-accent">
                    {chunk.index + 1}
                  </span>
                  <span className="text-xs text-muted">
                    Chunk {chunk.index + 1}
                  </span>
                </div>
                <p className="whitespace-pre-wrap break-words text-sm leading-6 text-ink-700">
                  {chunk.content}
                </p>
              </article>
            ))}
          </div>
        ) : (
          <div className="grid h-full place-items-center text-sm text-muted">
            暂无 Chunks
          </div>
        )}
      </div>
    </section>
  );
}
