// 上游来源：src/renderer/pages/knowledge/panels/ragConfig/RagConfigPanel.tsx、panelPrimitives.tsx、
// FileProcessingSection.tsx、EmbeddingSection.tsx、RerankSection.tsx、RetrievalSection.tsx 与 ChunkingSection.tsx。
import { ChevronDown, FileCog, Info, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { KnowledgeEmbeddingModelSelect } from "./KnowledgeEmbeddingModelSelect";

type RagBase = {
  id: string;
  embeddingModelId: string | null;
  rerankModelId?: string | null;
  fileProcessorId?: string | null;
  documentCount?: number;
  threshold?: number;
  chunkStrategy?: "structured" | "delimiter";
  chunkSeparator?: string;
  chunkSize: number;
  chunkOverlap: number;
};

type RagValues = {
  embeddingModelId: string;
  rerankModelId: string;
  fileProcessorId: string | null;
  documentCount: number;
  threshold: number;
  chunkStrategy: "structured" | "delimiter";
  chunkSeparator: string;
  chunkSize: string;
  chunkOverlap: string;
};

const valuesFromBase = (base: RagBase): RagValues => ({
  embeddingModelId: base.embeddingModelId ?? "",
  rerankModelId: base.rerankModelId ?? "",
  fileProcessorId: base.fileProcessorId ?? "local",
  documentCount: base.documentCount ?? 6,
  threshold: base.threshold ?? 0,
  chunkStrategy: base.chunkStrategy ?? "structured",
  chunkSeparator: base.chunkSeparator ?? "\\n\\n",
  chunkSize: String(base.chunkSize),
  chunkOverlap: String(base.chunkOverlap),
});

export function KnowledgeRagConfigPanel({
  base,
  onClose,
  onSave,
}: {
  base: RagBase;
  onClose: () => void;
  onSave: (patch: Record<string, unknown>) => Promise<void>;
}) {
  const initialValues = useMemo(() => valuesFromBase(base), [base]);
  const [values, setValues] = useState(initialValues);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [processorOpen, setProcessorOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => setValues(initialValues), [initialValues]);
  const isDirty = JSON.stringify(values) !== JSON.stringify(initialValues);
  const validChunks =
    Number(values.chunkSize) > 0 &&
    Number(values.chunkOverlap) >= 0 &&
    Number(values.chunkOverlap) < Number(values.chunkSize);

  const handleSave = async () => {
    if (!isDirty || !validChunks || saving) return;
    setSaving(true);
    try {
      await onSave({
        embeddingModelId: values.embeddingModelId || null,
        rerankModelId: values.rerankModelId || null,
        fileProcessorId:
          values.fileProcessorId === "local" ? null : values.fileProcessorId,
        documentCount: values.documentCount,
        threshold: values.threshold,
        chunkStrategy: values.chunkStrategy,
        chunkSeparator: values.chunkSeparator,
        chunkSize: Number(values.chunkSize),
        chunkOverlap: Number(values.chunkOverlap),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="absolute inset-0 z-[100] flex justify-end bg-black/42"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="知识库设置"
        className="my-2 mr-2 flex h-[calc(100%-16px)] w-[500px] min-w-[420px] flex-col overflow-hidden rounded-[24px] bg-white shadow-2xl"
      >
        <header className="flex h-[72px] shrink-0 items-center px-7">
          <h2 className="flex-1 text-xl font-bold">知识库设置</h2>
          <button
            type="button"
            aria-label="关闭知识库设置"
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface-secondary hover:text-ink-900"
          >
            <X className="h-4 w-4" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto px-7 py-4">
          <div className="flex flex-col gap-5">
            <section className="relative">
              <RagFieldLabel
                label="文档处理"
                hint="选择知识文件转换为可索引文本的处理方式。"
              />
              <button
                type="button"
                aria-label="文档处理"
                aria-expanded={processorOpen}
                onClick={() => setProcessorOpen((open) => !open)}
                className="flex h-10 w-full items-center gap-2 rounded-lg border border-black/10 bg-white px-3 text-left text-sm"
              >
                <span className="grid h-5 w-5 place-items-center rounded bg-error/70 text-white">
                  <FileCog className="h-3.5 w-3.5" />
                </span>
                <span className="flex-1">本地文档解析</span>
                <ChevronDown
                  className={`h-4 w-4 text-muted transition-transform ${processorOpen ? "rotate-180" : ""}`}
                />
              </button>
              {processorOpen && (
                <div
                  role="listbox"
                  aria-label="文档处理选项"
                  className="absolute inset-x-0 top-full z-20 mt-1 rounded-xl border border-black/10 bg-white p-1.5 shadow-xl"
                >
                  <button
                    type="button"
                    role="option"
                    aria-selected="true"
                    onClick={() => setProcessorOpen(false)}
                    className="flex h-9 w-full items-center gap-2 rounded-lg bg-surface-secondary px-2.5 text-left text-sm"
                  >
                    <span className="grid h-5 w-5 place-items-center rounded bg-error/70 text-white">
                      <FileCog className="h-3.5 w-3.5" />
                    </span>
                    本地文档解析
                  </button>
                </div>
              )}
            </section>
            <section>
              <RagFieldLabel
                label="嵌入模型"
                hint="将文本转换为向量，用于语义检索。"
              />
              <KnowledgeEmbeddingModelSelect
                value={values.embeddingModelId}
                onChange={(embeddingModelId) =>
                  setValues((current) => ({ ...current, embeddingModelId }))
                }
              />
            </section>
            <section>
              <RagFieldLabel
                label="重排模型"
                hint="对初步召回的结果重新排序，提高相关性。"
              />
              <KnowledgeEmbeddingModelSelect
                capability="rerank"
                label="重排模型"
                value={values.rerankModelId}
                onChange={(rerankModelId) =>
                  setValues((current) => ({ ...current, rerankModelId }))
                }
              />
            </section>
            <RagSliderField
              label="Top K"
              hint="每次检索返回的最大文档数量。"
              value={values.documentCount}
              min={1}
              max={50}
              step={1}
              onChange={(documentCount) =>
                setValues((current) => ({ ...current, documentCount }))
              }
            />
            <div className="border-y border-black/7">
              <button
                type="button"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((open) => !open)}
                className="flex h-14 w-full items-center text-left font-semibold"
              >
                <span className="flex-1">高级设置</span>
                <ChevronDown
                  className={`h-4 w-4 text-muted transition-transform ${advancedOpen ? "rotate-180" : ""}`}
                />
              </button>
              {advancedOpen && (
                <div className="flex flex-col gap-4 pb-5">
                  <RagFieldRow label="智能分块" hint="按文档结构识别段落边界。">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={values.chunkStrategy === "structured"}
                      onClick={() =>
                        setValues((current) => ({
                          ...current,
                          chunkStrategy:
                            current.chunkStrategy === "structured"
                              ? "delimiter"
                              : "structured",
                        }))
                      }
                      className={`relative h-5 w-9 rounded-full transition ${values.chunkStrategy === "structured" ? "bg-accent" : "bg-black/15"}`}
                    >
                      <span
                        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${values.chunkStrategy === "structured" ? "left-[18px]" : "left-0.5"}`}
                      />
                    </button>
                  </RagFieldRow>
                  <RagInlineField
                    label="分块分隔符"
                    value={values.chunkSeparator}
                    onChange={(chunkSeparator) =>
                      setValues((current) => ({ ...current, chunkSeparator }))
                    }
                  />
                  <RagInlineField
                    label="分块大小"
                    value={values.chunkSize}
                    suffix="Tokens"
                    numeric
                    onChange={(chunkSize) =>
                      setValues((current) => ({
                        ...current,
                        chunkSize: chunkSize.replace(/\D/g, ""),
                      }))
                    }
                  />
                  <RagInlineField
                    label="分块重叠"
                    value={values.chunkOverlap}
                    suffix="Tokens"
                    numeric
                    onChange={(chunkOverlap) =>
                      setValues((current) => ({
                        ...current,
                        chunkOverlap: chunkOverlap.replace(/\D/g, ""),
                      }))
                    }
                  />
                  {values.rerankModelId && (
                    <RagSliderField
                      label="相关度阈值"
                      value={values.threshold}
                      min={0}
                      max={1}
                      step={0.1}
                      format={(value) => value.toFixed(1)}
                      onChange={(threshold) =>
                        setValues((current) => ({ ...current, threshold }))
                      }
                    />
                  )}
                  {!validChunks && (
                    <p className="rounded-md border border-error/20 bg-error/5 px-2.5 py-1.5 text-xs text-error">
                      分块大小必须大于 0，且分块重叠必须小于分块大小。
                    </p>
                  )}
                  <p className="text-xs leading-5 text-warning">
                    修改分块设置后，需要重新索引已有数据源。
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
        <footer className="flex h-[72px] shrink-0 items-center border-t border-black/7 px-7">
          <button
            type="button"
            disabled={!isDirty || saving}
            onClick={() => setValues(initialValues)}
            className="mr-auto inline-flex items-center gap-2 text-sm text-muted disabled:opacity-35"
          >
            <RotateCcw className="h-4 w-4" />
            恢复默认
          </button>
          <button
            type="button"
            disabled={!isDirty || !validChunks || saving}
            onClick={() => void handleSave()}
            className="rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white disabled:bg-black/30"
          >
            {saving ? "保存中…" : "保存"}
          </button>
        </footer>
      </section>
    </div>
  );
}

function RagFieldLabel({ label, hint }: { label: string; hint?: string }) {
  return (
    <div className="mb-2 flex items-center gap-1.5">
      <span className="text-sm font-medium">{label}</span>
      {hint && (
        <span title={hint} className="inline-flex cursor-help text-muted">
          <Info className="h-3 w-3" />
        </span>
      )}
    </div>
  );
}
function RagFieldRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <RagFieldLabel label={label} hint={hint} />
      <div>{children}</div>
    </div>
  );
}
function RagInlineField({
  label,
  value,
  suffix,
  numeric,
  onChange,
}: {
  label: string;
  value: string;
  suffix?: string;
  numeric?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <RagFieldRow label={label}>
      <div className="relative w-44">
        <input
          value={value}
          inputMode={numeric ? "numeric" : "text"}
          onChange={(event) => onChange(event.target.value)}
          className={`h-9 w-full rounded-lg border border-black/10 px-3 text-sm outline-none focus:border-accent/50 ${suffix ? "pr-16" : ""}`}
        />
        {suffix && (
          <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">
            {suffix}
          </span>
        )}
      </div>
    </RagFieldRow>
  );
}
function RagSliderField({
  label,
  hint,
  value,
  min,
  max,
  step,
  format = String,
  onChange,
}: {
  label: string;
  hint?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  format?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  return (
    <section>
      <div className="mb-2 flex items-center justify-between">
        <RagFieldLabel label={label} hint={hint} />
        <span className="text-xs tabular-nums text-muted">{format(value)}</span>
      </div>
      <input
        aria-label={label}
        type="range"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer accent-[var(--color-accent)]"
      />
      <div className="mt-1 flex justify-between text-xs text-muted">
        <span>{format(min)}</span>
        <span>{format(max)}</span>
      </div>
    </section>
  );
}
