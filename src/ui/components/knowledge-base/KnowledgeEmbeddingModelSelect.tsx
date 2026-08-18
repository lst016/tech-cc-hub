// 上游来源：src/renderer/pages/knowledge/components/KnowledgeModelSelect.tsx
// 与 KnowledgeEmbeddingModelSelect.tsx；仅将上游 useModels 接到本项目模型配置。
import { useEffect, useMemo, useState } from "react";
import type { ApiConfigSettings } from "../../types";
import { ModelSelect, type ModelOption } from "../models/ModelSelect";
import { inferModelCapabilities } from "../settings/model-catalog-utils";

type Capability = "embedding" | "rerank";

type Props = {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  capability?: Capability;
  label?: string;
  placeholder?: string;
  useConfiguredDefault?: boolean;
};

export function KnowledgeEmbeddingModelSelect({
  value,
  onChange,
  disabled,
  capability = "embedding",
  label = "嵌入模型",
  placeholder = "不使用",
  useConfiguredDefault = false,
}: Props) {
  const [settings, setSettings] = useState<ApiConfigSettings | null>(null);

  useEffect(() => {
    let active = true;
    window.electron
      .getApiConfig()
      .then((next) => {
        if (active) setSettings(next);
      })
      .catch(() => {
        if (active)
          setSettings({ profiles: [], currentId: "" } as ApiConfigSettings);
      });
    return () => {
      active = false;
    };
  }, []);

  const options = useMemo<ModelOption[]>(() => {
    if (!settings) return [];
    return settings.profiles
      .filter((profile) => profile.enabled)
      .flatMap((profile) =>
        (profile.models ?? [])
          .filter((model) => inferModelCapabilities(model).includes(capability))
          .map((model) => ({
            value: `${profile.id}::${model.name}`,
            label: model.alias?.trim() || model.name,
            description: `${profile.name} · ${model.name}`,
            ownedBy: model.ownedBy,
            supportedEndpointTypes: model.supportedEndpointTypes,
          })),
      );
  }, [capability, settings]);

  const configuredDefault = useMemo(() => {
    if (!useConfiguredDefault || !settings) return undefined;
    const profile = settings.profiles.find((item) => item.enabled && item.embeddingModel?.trim());
    return profile?.embeddingModel?.trim()
      ? `${profile.id}::${profile.embeddingModel.trim()}`
      : undefined;
  }, [settings, useConfiguredDefault]);

  useEffect(() => {
    if (useConfiguredDefault && !value && configuredDefault) onChange(configuredDefault);
  }, [configuredDefault, onChange, useConfiguredDefault, value]);

  const selectedValue = value || configuredDefault || "";
  const configuredDefaultOption = configuredDefault && !options.some((option) => option.value === configuredDefault)
    ? { value: configuredDefault, label: configuredDefault.split("::")[1] ?? configuredDefault, description: "当前知识库向量模型" }
    : undefined;

  return (
    <ModelSelect
      label={label}
      value={selectedValue}
      models={options.map((option) => option.value)}
      modelOptions={configuredDefaultOption ? [configuredDefaultOption, ...options] : options}
      onChange={onChange}
      disabled={disabled || !settings}
      placeholder={placeholder}
      searchPlaceholder={`搜索${label}`}
      emptyLabel={`没有可用的${label}`}
      emptyOption={{ value: "", label: "不使用" }}
      hideLabel
      className="gap-0 [&>button]:h-10 [&>button]:rounded-lg [&>button]:px-3"
    />
  );
}
