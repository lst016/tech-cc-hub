import { getModelSearchScore, type ModelOption } from "../models/ModelSelect.js";
import {
  MODEL_DEPLOYMENT_KIND_FILTER_LABELS,
  MODEL_DEPLOYMENT_KIND_TAG_LABELS,
  resolveModelDeploymentKind,
  type ModelDeploymentKind,
} from "../../../shared/models/model-deployment-kind.js";

export type ComposerModelOption = ModelOption & {
  displayLabel: string;
  detailLabel: string;
  ownedBy?: string;
  enableGroups?: string[];
  deploymentKind: ModelDeploymentKind;
  deploymentFilterLabel: string;
  deploymentTagLabel: string;
};

export function filterComposerModelOptions(
  options: ComposerModelOption[],
  query: string,
  deploymentKinds: ModelDeploymentKind[] | ModelDeploymentKind | "" = [],
): ComposerModelOption[] {
  const kinds = (Array.isArray(deploymentKinds)
    ? deploymentKinds
    : deploymentKinds
      ? [deploymentKinds]
      : [])
    .filter(Boolean);
  const filteredByKind = kinds.length > 0
    ? options.filter((option) => kinds.includes(option.deploymentKind))
    : options;

  if (!query.trim()) return filteredByKind;

  return filteredByKind.filter((option) => getModelSearchScore(
    [
      option.displayLabel,
      option.detailLabel,
      option.ownedBy,
      option.deploymentFilterLabel,
      option.deploymentTagLabel,
    ].filter(Boolean).join(" "),
    "",
    query,
  ) >= 0);
}

export function buildComposerModelOptionDeployment(
  option: Pick<ModelOption, "label" | "value" | "enableGroups">,
  enableGroupsOverride?: string[],
): Pick<ComposerModelOption, "enableGroups" | "deploymentKind" | "deploymentFilterLabel" | "deploymentTagLabel"> {
  const enableGroups = enableGroupsOverride?.length
    ? enableGroupsOverride
    : option.enableGroups;
  const deploymentKind = resolveModelDeploymentKind(enableGroups);
  return {
    enableGroups,
    deploymentKind,
    deploymentFilterLabel: MODEL_DEPLOYMENT_KIND_FILTER_LABELS[deploymentKind],
    deploymentTagLabel: MODEL_DEPLOYMENT_KIND_TAG_LABELS[deploymentKind],
  };
}
