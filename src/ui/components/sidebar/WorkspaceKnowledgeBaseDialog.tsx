import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";

type KnowledgeBaseOption = {
  id: string;
  name: string;
  itemCount: number;
};

export type WorkspaceKnowledgeBaseDialogState = {
  name: string;
  cwd?: string;
} | null;

export function WorkspaceKnowledgeBaseDialog({
  dialog,
  onOpenChange,
}: {
  dialog: WorkspaceKnowledgeBaseDialogState;
  onOpenChange: (open: boolean) => void;
}) {
  const [bases, setBases] = useState<KnowledgeBaseOption[]>([]);
  const [selectedBaseIds, setSelectedBaseIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!dialog?.cwd) return;
    let active = true;
    setLoading(true);
    setError(null);
    void Promise.all([
      window.electron.invoke("knowledge-base:list"),
      window.electron.invoke("knowledge-base:workspace-binding:get", dialog.cwd),
    ]).then(([nextBases, binding]) => {
      if (!active) return;
      setBases(nextBases as KnowledgeBaseOption[]);
      setSelectedBaseIds(binding as string[]);
    }).catch((reason) => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [dialog?.cwd]);

  const save = async () => {
    if (!dialog?.cwd) return;
    setSaving(true);
    setError(null);
    try {
      await window.electron.invoke("knowledge-base:workspace-binding:set", {
        workspaceCwd: dialog.cwd,
        baseIds: selectedBaseIds,
      });
      onOpenChange(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog.Root open={Boolean(dialog)} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[21000] bg-ink-900/40 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[21010] w-[min(460px,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl bg-white p-6 shadow-xl">
          <Dialog.Title className="text-lg font-semibold text-ink-800">关联知识库</Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted">
            为工作区“{dialog?.name ?? "未命名工作区"}”勾选知识库。该工作区内的所有会话都会使用这些关联。
          </Dialog.Description>

          <div className="mt-5 space-y-2">
            {loading ? (
              <div className="rounded-xl border border-black/8 bg-surface px-3 py-5 text-center text-sm text-muted">正在加载知识库…</div>
            ) : bases.length === 0 ? (
              <div className="rounded-xl border border-black/8 bg-surface px-3 py-5 text-center text-sm text-muted">还没有可关联的知识库，请先创建知识库。</div>
            ) : (
              <>
                <div className="px-1 text-xs text-muted">已选择 {selectedBaseIds.length} 个知识库</div>
                {bases.map((base) => {
                  const checked = selectedBaseIds.includes(base.id);
                  return (
                    <label key={base.id} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-3 transition ${checked ? "border-accent/30 bg-accent-subtle" : "border-black/8 hover:bg-surface-secondary"}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(event) => setSelectedBaseIds((current) => (
                          event.target.checked
                            ? [...current, base.id]
                            : current.filter((id) => id !== base.id)
                        ))}
                        className="h-4 w-4 rounded accent-[var(--color-accent)]"
                      />
                      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium text-ink-800">{base.name}</span><span className="mt-0.5 block text-xs text-muted">{base.itemCount} 个资料</span></span>
                    </label>
                  );
                })}
                {selectedBaseIds.length > 0 && (
                  <button type="button" onClick={() => setSelectedBaseIds([])} className="w-full rounded-lg px-3 py-2 text-left text-sm text-muted hover:bg-surface-secondary hover:text-error">清空关联</button>
                )}
              </>
            )}
          </div>
          {error && <p role="alert" className="mt-3 rounded-lg bg-error-light px-3 py-2 text-sm text-error">{error}</p>}

          <div className="mt-6 flex justify-end gap-2">
            <Dialog.Close asChild><button type="button" className="rounded-xl border border-black/10 bg-white px-4 py-2 text-sm text-ink-700 hover:bg-surface-secondary">取消</button></Dialog.Close>
            <button type="button" disabled={loading || saving} onClick={() => void save()} className="rounded-xl bg-accent px-4 py-2 text-sm font-medium text-white transition hover:bg-accent-hover disabled:opacity-50">{saving ? "保存中…" : "确认关联"}</button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
