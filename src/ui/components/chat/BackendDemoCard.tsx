import { useCallback, useRef, useState } from "react";
import {
  Database,
  Eye,
  LoaderCircle,
  MonitorPlay,
  RotateCcw,
  X,
} from "lucide-react";

import {
  backendPageSpecSchema,
  type BackendPageSpec,
} from "../../../shared/backend-demo.js";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/;

export type BackendPageSpecDirectiveExtraction = {
  requestId: string | null;
  pageSpec: BackendPageSpec | null;
  visibleText: string;
  error: string | null;
};

const pageSpecBlockPattern = () => (
  /<techcc_page_spec\b([^>]*)>([\s\S]*?)<\/techcc_page_spec>/gi
);

// Parser and card intentionally share one protocol boundary so invalid payloads cannot bypass validation.
// eslint-disable-next-line react-refresh/only-export-components
export function extractBackendPageSpecDirective(
  text: string,
): BackendPageSpecDirectiveExtraction | null {
  const markerPattern = /<\/?techcc_page_spec\b/i;
  const firstMarkerIndex = text.search(markerPattern);
  if (firstMarkerIndex < 0) return null;
  const firstMarker = text.slice(firstMarkerIndex).match(markerPattern)?.[0] ?? "";
  const orphanClosingMarker = firstMarker.startsWith("</");

  const matches = Array.from(text.matchAll(pageSpecBlockPattern()));
  const strippedText = text.replace(pageSpecBlockPattern(), "");
  const hasResidualMarker = markerPattern.test(strippedText);
  const visibleText = orphanClosingMarker
    ? ""
    : matches.length === 1 && !hasResidualMarker
    ? strippedText.trim()
    : text.slice(0, firstMarkerIndex).trim();

  if (matches.length !== 1 || hasResidualMarker) {
    return {
      requestId: null,
      pageSpec: null,
      visibleText,
      error: "Invalid PageSpec directive. Ask the Agent to regenerate it.",
    };
  }

  const attributes = matches[0]?.[1] ?? "";
  const requestIdMatch = attributes.match(/\brequest_id\s*=\s*(["'])(.*?)\1/i);
  const requestId = requestIdMatch?.[2]?.trim() ?? "";
  if (!REQUEST_ID_PATTERN.test(requestId)) {
    return {
      requestId: null,
      pageSpec: null,
      visibleText,
      error: "Invalid PageSpec request ID. Ask the Agent to regenerate it.",
    };
  }

  try {
    const parsed = backendPageSpecSchema.safeParse(JSON.parse(matches[0]?.[2] ?? ""));
    if (!parsed.success) {
      const issues = parsed.error.issues.slice(0, 4).map((issue) => {
        const path = issue.path.length > 0 ? issue.path.map(String).join(".") : "PageSpec";
        return `${path}：${issue.message}`;
      });
      const remaining = parsed.error.issues.length - issues.length;
      return {
        requestId,
        pageSpec: null,
        visibleText,
        error: `测试页面方案校验失败：${issues.join("；")}${remaining > 0 ? `；另有 ${remaining} 项错误` : ""}。原始配置已隐藏，请让 Agent 修正后重新生成。`,
      };
    }
    return {
      requestId,
      pageSpec: parsed.data,
      visibleText,
      error: null,
    };
  } catch {
    return {
      requestId,
      pageSpec: null,
      visibleText,
      error: "Invalid PageSpec JSON. Ask the Agent to regenerate it.",
    };
  }
}

type DemoStatus = "idle" | "opening" | "open" | "error";
type DemoControlChannel =
  | "backend-demo-control:open"
  | "backend-demo-control:close";

const invokeDemoControl = async <T,>(
  channel: DemoControlChannel,
  input: unknown,
): Promise<T> => await window.electron.invoke<T>(channel, input);

const toErrorMessage = (error: unknown): string => {
  if (error instanceof Error && error.message.trim()) {
    const message = error.message.trim();
    if (/did not render within/i.test(message)) {
      return "预览页面未能在限定时间内完成渲染，请确认本地项目已启动后重试。";
    }
    if (/failed before rendering/i.test(message)) {
      return "预览运行时在渲染前发生错误，请检查页面配置后重试。";
    }
    return message;
  }
  return "测试页面打开失败，请检查项目测试配置后重试。";
};

const createDemoControlSessionId = (requestId: string): string => {
  const instanceId = globalThis.crypto?.randomUUID?.() ?? requestId;
  return `demo:${instanceId}`.slice(0, 160);
};

export function BackendDemoCard({
  requestId,
  pageSpec,
  techCcSessionId,
}: {
  requestId: string;
  pageSpec: BackendPageSpec;
  techCcSessionId: string;
}) {
  const [status, setStatus] = useState<DemoStatus>("idle");
  const [error, setError] = useState<string | null>(null);
  const [skillRequired, setSkillRequired] = useState(false);
  const openAttemptRef = useRef(0);
  const [controlSessionId] = useState(() => createDemoControlSessionId(requestId));
  const sourceCount = pageSpec.dataset.sources.length;
  const localActionCount = pageSpec.actions.filter(
    (action) => action.execution === "local-only",
  ).length;

  const openDemo = useCallback(async () => {
    if (!techCcSessionId.trim()) {
      setStatus("error");
      setError("当前会话不可用，无法打开测试页面。");
      return;
    }
    const attempt = ++openAttemptRef.current;
    setStatus("opening");
    setError(null);
    setSkillRequired(false);
    try {
      await invokeDemoControl("backend-demo-control:open", {
        techCcSessionId,
        controlSessionId,
        backendProjectId: pageSpec.project.backendProjectId,
        pageSpec,
        bounds: { x: 0, y: 0, width: 1, height: 1 },
      });
      if (openAttemptRef.current !== attempt) {
        await invokeDemoControl<boolean>("backend-demo-control:close", {
          techCcSessionId,
          controlSessionId,
        }).catch(() => undefined);
        return;
      }
      setStatus("open");
      setSkillRequired(false);
    } catch (openError) {
      if (openAttemptRef.current !== attempt) return;
      setStatus("error");
      const message = toErrorMessage(openError);
      setSkillRequired(/trusted project skill|skill.*candidate/i.test(message));
      setError(message);
    }
  }, [controlSessionId, pageSpec, techCcSessionId]);

  const installProjectSkill = useCallback(async () => {
    setStatus("opening");
    setError(null);
    try {
      await window.electron.invoke("backend-demo-skill:install", {
        backendProjectId: pageSpec.project.backendProjectId,
      });
      setSkillRequired(false);
      await openDemo();
    } catch (installError) {
      setStatus("error");
      setSkillRequired(true);
      setError(toErrorMessage(installError));
    }
  }, [openDemo, pageSpec.project.backendProjectId]);

  const closeDemo = useCallback(async () => {
    openAttemptRef.current += 1;
    try {
      await invokeDemoControl<boolean>("backend-demo-control:close", {
        techCcSessionId,
        controlSessionId,
      });
      setStatus("idle");
      setError(null);
      setSkillRequired(false);
    } catch (closeError) {
      setError(toErrorMessage(closeError));
    }
  }, [controlSessionId, techCcSessionId]);

  return (
    <section
      data-techcc-backend-demo={requestId}
      data-techcc-backend-demo-status={status}
      className="overflow-hidden rounded-[16px] border border-slate-200 bg-white shadow-[0_2px_10px_rgba(30,38,52,0.06)]"
    >
      <div className="flex flex-wrap items-center gap-3 px-4 py-3.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-600">
          <MonitorPlay className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-ink-900">{pageSpec.title}</div>
          <div className="mt-0.5 text-xs text-muted">
            {pageSpec.pageType === "crud" ? "CRUD 表格" : "自定义页面"} · {sourceCount} 张数据表
          </div>
        </div>
        <div className="flex items-center gap-2">
          {(status === "idle" || (status === "error" && !skillRequired) || status === "open") && (
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => void openDemo()}
              disabled={!techCcSessionId.trim()}
            >
              {status === "error" ? <RotateCcw className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {status === "error" ? "重试" : status === "open" ? "刷新预览" : "打开预览"}
            </button>
          )}
          {status === "error" && skillRequired && (
            <button
              type="button"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 text-xs font-semibold text-white transition hover:bg-blue-700"
              onClick={() => void installProjectSkill()}
            >
              <RotateCcw className="h-3.5 w-3.5" /> 安装项目 Skill 并打开
            </button>
          )}
          {status === "opening" && (
            <span className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-slate-100 px-3.5 text-xs font-medium text-muted">
              <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> 正在打开
            </span>
          )}
          {status === "open" && (
            <button
              type="button"
              aria-label="关闭测试页面"
              className="grid h-9 w-9 place-items-center rounded-xl border border-black/8 bg-white text-muted hover:border-red-200 hover:text-red-600"
              onClick={() => void closeDemo()}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-black/6 bg-slate-50/70 px-4 py-2.5 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5"><Database className="h-3.5 w-3.5" />{pageSpec.queries.length} 个只读查询</span>
        <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 font-medium text-blue-700">read-only</span>
        <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 font-medium text-amber-700">{localActionCount} 个操作 · local-only</span>
        {status === "open" && (
          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />预览已渲染
          </span>
        )}
      </div>

      {error && (
        <div data-techcc-backend-demo-error className="border-t border-red-100 bg-red-50 px-4 py-2.5 text-xs leading-5 text-red-700">
          {error}
        </div>
      )}

    </section>
  );
}
