import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, X } from "lucide-react";
import type { RuntimeReasoningMode } from "../../types";
import type { ModelOption } from "../models/ModelSelect";
import {
  lookupEnableGroups,
  MODEL_DEPLOYMENT_KIND_FILTER_LABELS,
  MODEL_DEPLOYMENT_KIND_OPTIONS,
  type ModelDeploymentKind,
} from "../../../shared/models/model-deployment-kind.js";
import { loadBokeEnableGroups } from "./model-deployment-groups.js";
import {
  buildComposerModelOptionDeployment,
  filterComposerModelOptions,
  type ComposerModelOption,
} from "./composer-model-search.js";
import { MODEL_USAGE_CHANGED_EVENT, getModelUsageCounts } from "./model-usage-count";

type ComposerModelMenuProps = {
  modelValue: string;
  modelOptions: ModelOption[];
  reasoningMode: RuntimeReasoningMode;
  disabled?: boolean;
  onModelChange: (model: string) => void;
  onReasoningModeChange: (mode: RuntimeReasoningMode) => void;
  placeholder?: string;
};

const CONTEXT_OPTIONS = [
  { value: "200K", label: "200K", defaultFor: ["gpt", "claude"] },
  { value: "400K", label: "400K", defaultFor: [] },
  { value: "1M", label: "1M", defaultFor: ["deepseek", "qwen", "glm", "kimi", "minimax"] },
];

const REASONING_OPTIONS: Array<{ value: RuntimeReasoningMode; label: string; description: string }> = [
  { value: "disabled", label: "关闭", description: "不启用额外思考" },
  { value: "low", label: "低", description: "快速响应" },
  { value: "medium", label: "中", description: "平衡速度和质量" },
  { value: "high", label: "高", description: "更充分推理" },
  { value: "xhigh", label: "超高", description: "最强思考" },
];

type ContextDisplayOption = {
  value: string;
  label: string;
};

export function ComposerModelMenu({
  modelValue,
  modelOptions,
  reasoningMode,
  disabled = false,
  onModelChange,
  onReasoningModeChange,
  placeholder = "选择模型",
}: ComposerModelMenuProps) {
  const labelId = useId();
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);
  const [modelFilter, setModelFilter] = useState("");
  const [deploymentFilters, setDeploymentFilters] = useState<ModelDeploymentKind[]>([]);
  const [enableGroupsByModel, setEnableGroupsByModel] = useState<Record<string, string[]>>({});
  const [menuMaxHeight, setMenuMaxHeight] = useState(560);
  const [activeOptionIndex, setActiveOptionIndex] = useState(0);
  // 使用次数计数：仅作为排序依据，不在 UI 显示。计数在发送消息时累加，
  // 通过 window 自定义事件通知此处刷新。
  const [usageCounts, setUsageCounts] = useState(() => getModelUsageCounts());

  const displayOptions = useMemo(
    () => buildComposerModelOptions(modelOptions, enableGroupsByModel),
    [enableGroupsByModel, modelOptions],
  );
  const filteredOptions = useMemo(
    () => filterComposerModelOptions(displayOptions, modelFilter, deploymentFilters),
    [deploymentFilters, displayOptions, modelFilter],
  );
  const sortedOptions = useMemo(
    () => sortOptionsByUsage(filteredOptions, modelFilter, usageCounts),
    [filteredOptions, modelFilter, usageCounts],
  );
  const selectedOption = displayOptions.find((option) => option.value === modelValue);
  const selectedLabel = selectedOption?.displayLabel || modelValue || placeholder;
  const selectedKind = getModelKind(selectedOption?.value ?? modelValue, selectedOption?.displayLabel);
  const selectedContext = getContextDisplay(selectedOption?.contextWindow, selectedKind);

  const closeMenu = useCallback(() => {
    setOpen(false);
    setModelFilter("");
    setDeploymentFilters([]);
  }, []);

  const getInitialActiveOptionIndex = useCallback(() => {
    const selectedIndex = sortedOptions.findIndex((option) => option.value === modelValue);
    return selectedIndex >= 0 ? selectedIndex : 0;
  }, [modelValue, sortedOptions]);

  const toggleMenu = useCallback(() => {
    setOpen((current) => {
      if (current) {
        setModelFilter("");
        setDeploymentFilters([]);
      } else {
        setActiveOptionIndex(getInitialActiveOptionIndex());
      }
      return !current;
    });
  }, [getInitialActiveOptionIndex]);

  const selectModel = useCallback((model: string) => {
    onModelChange(model);
    closeMenu();
  }, [closeMenu, onModelChange]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        closeMenu();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (sortedOptions.length === 0) return;
        event.preventDefault();
        event.stopPropagation();
        setActiveOptionIndex((current) => (
          event.key === "ArrowDown"
            ? (current + 1) % sortedOptions.length
            : (current - 1 + sortedOptions.length) % sortedOptions.length
        ));
        return;
      }
      if (event.key === "Enter" && sortedOptions.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        selectModel(sortedOptions[activeOptionIndex]?.value ?? sortedOptions[0].value);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [activeOptionIndex, closeMenu, open, selectModel, sortedOptions]);

  // 计数在发送消息时累加（发生在其他组件），通过 window 自定义事件通知此处刷新排序。
  useEffect(() => {
    const handleUsageChanged = () => setUsageCounts(getModelUsageCounts());
    window.addEventListener(MODEL_USAGE_CHANGED_EVENT, handleUsageChanged);
    return () => window.removeEventListener(MODEL_USAGE_CHANGED_EVENT, handleUsageChanged);
  }, []);

  // 打开菜单时拉取波克定价目录的 enable_groups，用于识别企业自建（local）/ 外部（outer）。
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void loadBokeEnableGroups().then((groups) => {
      if (!cancelled) setEnableGroupsByModel(groups);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const updateMenuMaxHeight = () => {
      const triggerTop = containerRef.current?.getBoundingClientRect().top ?? window.innerHeight;
      setMenuMaxHeight(Math.max(160, Math.min(560, triggerTop - 12)));
    };
    updateMenuMaxHeight();
    window.addEventListener("resize", updateMenuMaxHeight);
    return () => window.removeEventListener("resize", updateMenuMaxHeight);
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex items-center text-[13px] text-ink-700">
      <button
        type="button"
        id={labelId}
        className="inline-flex h-8 max-w-[320px] items-center gap-2 rounded-md bg-transparent px-1.5 text-[13px] font-medium text-[#171b23] transition hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-60"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        disabled={disabled}
        onClick={toggleMenu}
        title={selectedOption?.title ?? selectedOption?.description ?? modelValue}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate">{selectedLabel}</span>
        </span>
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 text-[#6f7480] transition ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>

      {open && !disabled && (
        <div
          className="absolute bottom-full left-0 z-50 mb-2 flex items-stretch overflow-hidden rounded-xl border border-[#d9dde3] bg-white text-[#171b23] shadow-[0_18px_50px_rgba(30,38,52,0.14)]"
          style={{ maxHeight: menuMaxHeight }}
        >
          <div
            className="flex w-[400px] flex-col border-r border-[#e6e9ee]"
            style={{ maxHeight: menuMaxHeight }}
          >
            <div className="grid shrink-0 gap-2 border-b border-[#f0f2f5] px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="shrink-0 text-[12px] font-semibold text-[#73777f]">
                  模型数量：{sortedOptions.length} / {displayOptions.length}
                </span>
                <label className="relative min-w-0 flex-1">
                  <span className="sr-only">筛选模型</span>
                  <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9ca0a7]" aria-hidden="true" />
                  <input
                    type="search"
                    value={modelFilter}
                    onChange={(event) => {
                      setModelFilter(event.target.value);
                      setActiveOptionIndex(0);
                    }}
                    className="h-7 w-full rounded-md border border-[#d9dde3] bg-white pl-7 pr-2 text-[12px] font-medium text-[#171b23] outline-none transition placeholder:text-[#a6a8ad] focus:border-accent focus:ring-2 focus:ring-accent-subtle"
                    placeholder="筛选模型"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </label>
              </div>
              <div className="grid gap-1.5" aria-label="按模型部署方式筛选">
                <div className="flex items-center gap-1.5">
                  <span className="text-[12px] font-semibold text-[#73777f]">模型部署方式</span>
                  {deploymentFilters.length > 0 && (
                    <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-accent-subtle px-1.5 text-[10px] font-semibold text-accent">
                      {deploymentFilters.length}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {MODEL_DEPLOYMENT_KIND_OPTIONS.map((kind) => {
                    const selected = deploymentFilters.includes(kind);
                    const label = MODEL_DEPLOYMENT_KIND_FILTER_LABELS[kind];
                    return (
                      <button
                        key={kind}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setDeploymentFilters((current) => (
                            current.includes(kind)
                              ? current.filter((item) => item !== kind)
                              : [...current, kind]
                          ));
                          setActiveOptionIndex(0);
                        }}
                        className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[11px] font-medium transition ${
                          selected
                            ? "border-accent bg-accent-subtle text-accent"
                            : "border-transparent bg-surface-secondary text-ink-600 hover:border-ink-900/10 hover:text-ink-800"
                        }`}
                      >
                        {label}
                        {selected && <X className="h-3 w-3" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
            <div
              id={listboxId}
              role="listbox"
              aria-labelledby={labelId}
              className="grid min-h-0 flex-1 content-start gap-1 overflow-y-auto p-1.5"
            >
              {sortedOptions.map((option, index) => (
                <ComposerModelRow
                  key={option.value}
                  option={option}
                  selected={option.value === modelValue}
                  active={index === activeOptionIndex}
                  onSelect={selectModel}
                />
              ))}
              {sortedOptions.length === 0 && (
                <div className="px-3 py-8 text-center text-[13px] font-medium text-[#8a8f98]">
                  没有匹配模型
                </div>
              )}
            </div>
          </div>

          <div className="w-[280px] overflow-y-auto px-3 py-3" style={{ maxHeight: menuMaxHeight }}>
            <div className="mb-4">
              <div className="mb-2 px-1 text-[12px] font-semibold text-[#73777f]">Context</div>
              <div className="grid gap-1">
                {selectedContext.options.map((option) => {
                  const selected = option.value === selectedContext.value;
                  return (
                    <div
                      key={option.value}
                      className="flex h-8 items-center justify-between rounded-md px-2 text-[13px] text-[#171b23]"
                    >
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span>{option.label}</span>
                        {selected && <span className="text-[12px] font-medium text-[#8a8f98]">{selectedContext.sourceLabel}</span>}
                      </span>
                      {selected && <Check className="h-4 w-4 text-[#6f7480]" aria-hidden="true" />}
                    </div>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="mb-2 px-1 text-[12px] font-semibold text-[#73777f]">思维强度</div>
              <div className="grid gap-1">
                {REASONING_OPTIONS.map((option) => {
                  const selected = option.value === reasoningMode;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className={`flex min-h-9 items-center justify-between gap-3 rounded-md px-2 py-1.5 text-left text-[13px] transition ${
                        selected ? "bg-[#f4f6f8] text-[#171b23]" : "text-[#313743] hover:bg-[#f4f6f8]"
                      }`}
                      onClick={() => onReasoningModeChange(option.value)}
                    >
                      <span className="min-w-0">
                        <span className="block font-medium">{option.label}</span>
                        <span className="mt-0.5 block truncate text-[11px] text-[#8a8f98]">{option.description}</span>
                      </span>
                      {selected && <Check className="h-4 w-4 shrink-0 text-[#6f7480]" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>

          </div>
        </div>
      )}
    </div>
  );
}

function ComposerModelRow({
  option,
  selected,
  active,
  onSelect,
}: {
  option: ComposerModelOption;
  selected: boolean;
  active: boolean;
  onSelect: (value: string) => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      title={option.title ?? option.description ?? option.value}
      className={`flex min-h-[52px] min-w-0 items-center justify-between gap-3 rounded-md px-3 py-2 text-left text-[13px] transition ${
        active || selected ? "bg-[#f4f6f8] text-[#171b23]" : "text-[#313743] hover:bg-[#f4f6f8]"
      }`}
      onClick={() => onSelect(option.value)}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium leading-5">{option.displayLabel}</span>
        <span className="mt-1.5 flex flex-wrap gap-1">
          <DeploymentKindBadge kind={option.deploymentKind} label={option.deploymentTagLabel} />
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        {option.ownedBy && (
          <span className={`text-[11px] font-medium leading-4 ${selected ? "text-[#6f7480]" : "text-[#9ca0a7]"}`}>
            {option.ownedBy}
          </span>
        )}
        {option.detailLabel && (
          <span className={`text-[11px] font-medium leading-4 ${selected ? "text-[#6f7480]" : "text-[#b0b4bb]"}`}>
            {option.detailLabel}
          </span>
        )}
      </span>
    </button>
  );
}

function DeploymentKindBadge({
  kind,
  label,
}: {
  kind: ModelDeploymentKind;
  label: string;
}) {
  return (
    <span
      title={kind === "enterprise" ? "企业自建模型（enable_groups 含 local）" : "外部通用模型"}
      className={`inline-flex h-[18px] items-center rounded-md border px-1.5 text-[10px] leading-none ${
        kind === "enterprise"
          ? "border-emerald-500/20 bg-emerald-50 text-emerald-700"
          : "border-ink-900/10 bg-surface-secondary text-ink-600"
      }`}
    >
      {label}
    </span>
  );
}

function buildComposerModelOptions(
  options: ModelOption[],
  enableGroupsByModel: Record<string, string[]>,
): ComposerModelOption[] {
  return options.map((option) => {
    const groupsFromPricing = lookupEnableGroups(option.label || option.value, enableGroupsByModel);
    const deploymentMeta = buildComposerModelOptionDeployment(option, groupsFromPricing);
    return {
      ...option,
      displayLabel: option.label,
      detailLabel: option.badge ?? "",
      ownedBy: option.ownedBy,
      ...deploymentMeta,
    };
  });
}

/**
 * 无搜索词时按使用次数降序排（常用模型靠上），次数并列时保留原顺序，
 * 让未使用过的模型维持 profile 配置顺序。有搜索词时不重排，避免干扰相关性查找。
 */
function sortOptionsByUsage(
  options: ComposerModelOption[],
  query: string,
  usageCounts: Record<string, number>,
): ComposerModelOption[] {
  if (query.trim()) return options;
  if (options.length <= 1) return options;

  return options
    .map((option, index) => ({ option, index, count: usageCounts[option.value] ?? 0 }))
    .sort((a, b) => b.count - a.count || a.index - b.index)
    .map((entry) => entry.option);
}

function getModelKind(value: string, label = value): string {
  const model = `${value} ${label}`.toLowerCase();
  if (/deepseek/.test(model)) return "deepseek";
  if (/qwen/.test(model)) return "qwen";
  if (/glm/.test(model)) return "glm";
  if (/kimi|moonshot/.test(model)) return "kimi";
  if (/minimax/.test(model)) return "minimax";
  if (/gpt/.test(model)) return "gpt";
  if (/claude/.test(model)) return "claude";
  return "new";
}

function getDefaultContextValue(kind: string): string {
  return CONTEXT_OPTIONS.find((option) => option.defaultFor.includes(kind))?.value ?? "200K";
}

function getContextDisplay(contextWindow: number | undefined, kind: string): {
  value: string;
  sourceLabel: string;
  options: ContextDisplayOption[];
} {
  const configuredValue = formatContextWindow(contextWindow);
  const value = configuredValue ?? getDefaultContextValue(kind);
  const sourceLabel = configuredValue ? "配置" : "Default";
  const options = CONTEXT_OPTIONS.map((option) => ({
    value: option.value,
    label: option.label,
  }));

  if (configuredValue && !options.some((option) => option.value === configuredValue)) {
    options.unshift({ value: configuredValue, label: configuredValue });
  }

  return {
    value,
    sourceLabel,
    options,
  };
}

function formatContextWindow(value: number | undefined): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return undefined;
  }

  if (value >= 1_000_000 && value % 1_000_000 === 0) {
    return `${value / 1_000_000}M`;
  }
  if (value >= 1_000 && value % 1_000 === 0) {
    return `${value / 1_000}K`;
  }
  return value.toLocaleString("en-US");
}
