import { useMemo } from "react";

import { parseDatasetConfigLaunch } from "../../../../src/shared/backend-config";
import { BackendDatasetConfigCard } from "./BackendDatasetConfigCard";

type InlineInteractionProps = {
  toolResultContents: unknown[];
  structuredResult?: unknown;
};

export function matches({ toolResultContents, structuredResult }: InlineInteractionProps): boolean {
  return parseDatasetConfigLaunch(structuredResult) !== null
    || toolResultContents.some((content) => parseDatasetConfigLaunch(content) !== null);
}

export default function BackendDatasetInlineInteraction({
  toolResultContents,
  structuredResult,
}: InlineInteractionProps) {
  const launch = useMemo(() => (
    parseDatasetConfigLaunch(structuredResult)
    ?? toolResultContents
      .map((content) => parseDatasetConfigLaunch(content))
      .find((candidate) => candidate !== null)
    ?? null
  ), [structuredResult, toolResultContents]);

  return launch ? <BackendDatasetConfigCard launch={launch} /> : null;
}
