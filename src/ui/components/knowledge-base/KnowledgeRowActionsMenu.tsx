// 上游来源：src/renderer/pages/knowledge/components/KnowledgeRowActionsMenu.tsx 与 KnowledgeItemRow.tsx。
import {
  BookOpen,
  Eye,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useState } from "react";

type Action = "preview" | "chunks" | "reindex" | "sync-directory" | "delete";

export function KnowledgeRowActionsMenu({
  itemName,
  status,
  busy,
  itemType,
  onAction,
}: {
  itemName: string;
  status: string;
  busy: boolean;
  itemType: "file" | "directory" | "url" | "note";
  onAction: (action: Action) => void;
}) {
  const [open, setOpen] = useState(false);
  const canViewChunks = status === "completed" && itemType !== "directory";
  const canReindex =
    (status === "completed" || status === "failed") && itemType !== "directory";
  const canSyncDirectory =
    itemType === "directory" && (status === "completed" || status === "failed");

  return (
    <div
      className="group/menu relative"
      onClick={(event) => event.stopPropagation()}
    >
      <button
        type="button"
        aria-label={`更多操作 ${itemName}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`grid h-6 w-6 place-items-center rounded-md text-muted transition group-hover/row:opacity-100 hover:bg-surface-secondary hover:text-ink-900 focus-visible:opacity-100 ${open ? "bg-surface-secondary text-ink-900 opacity-100" : "opacity-0"}`}
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="关闭操作菜单"
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setOpen(false)}
          />
          <div
            role="menu"
            className="absolute right-0 top-7 z-50 w-40 rounded-xl border border-black/8 bg-white p-1.5 shadow-xl"
          >
            {itemType !== "directory" && (
              <MenuButton
                icon={BookOpen}
                label="预览原文"
                onClick={() => {
                  setOpen(false);
                  onAction("preview");
                }}
              />
            )}
            {canViewChunks && (
              <MenuButton
                icon={Eye}
                label="查看 Chunks"
                onClick={() => {
                  setOpen(false);
                  onAction("chunks");
                }}
              />
            )}
            {canReindex && (
              <MenuButton
                icon={busy ? Loader2 : RefreshCw}
                label={busy ? "重新索引中…" : "重新索引"}
                disabled={busy}
                spin={busy}
                onClick={() => {
                  setOpen(false);
                  onAction("reindex");
                }}
              />
            )}
            {canSyncDirectory && (
              <MenuButton
                icon={busy ? Loader2 : RefreshCw}
                label={busy ? "重新扫描中…" : "重新扫描目录"}
                disabled={busy}
                spin={busy}
                onClick={() => {
                  setOpen(false);
                  onAction("sync-directory");
                }}
              />
            )}
            <div className="my-1 border-t border-black/8" />
            <MenuButton
              icon={Trash2}
              label="删除"
              destructive
              onClick={() => {
                setOpen(false);
                onAction("delete");
              }}
            />
          </div>
        </>
      )}
    </div>
  );
}

function MenuButton({
  icon: Icon,
  label,
  onClick,
  disabled = false,
  destructive = false,
  spin = false,
}: {
  icon: typeof BookOpen;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  destructive?: boolean;
  spin?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      className={`flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-sm transition disabled:opacity-50 ${destructive ? "text-error hover:bg-error/5" : "text-ink-800 hover:bg-surface-secondary"}`}
    >
      <Icon className={`h-3.5 w-3.5 ${spin ? "animate-spin" : ""}`} />
      {label}
    </button>
  );
}
