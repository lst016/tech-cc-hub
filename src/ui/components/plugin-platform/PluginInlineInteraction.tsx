import type { ComponentType } from "react";

type PluginInlineInteractionProps = {
  toolResultContents: unknown[];
  structuredResult?: unknown;
};

type PluginInlineInteractionModule = {
  default: ComponentType<PluginInlineInteractionProps>;
  matches(input: PluginInlineInteractionProps): boolean;
};

const modules = Object.values(import.meta.glob<PluginInlineInteractionModule>(
  "../../../../plugins/*/src/renderer/inline-interaction.tsx",
  { eager: true },
));

const matchingModule = (input: PluginInlineInteractionProps) => (
  modules.find((module) => module.matches(input))
);

export function hasPluginInlineInteraction(input: PluginInlineInteractionProps): boolean {
  return matchingModule(input) !== undefined;
}

export function PluginInlineInteraction(input: PluginInlineInteractionProps) {
  const module = matchingModule(input);
  if (!module) return null;
  const Interaction = module.default;
  return <Interaction {...input} />;
}
