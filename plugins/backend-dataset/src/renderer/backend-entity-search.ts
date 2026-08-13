import type { WooMetadataEntity } from "../../../../src/electron/libs/mcp-tools/woo/client.js";

/**
 * Matches both the user-facing Chinese name and the technical table/view name.
 */
export function filterBackendEntities(
  entities: readonly WooMetadataEntity[],
  query: string,
): WooMetadataEntity[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery) return [...entities];

  return entities.filter((entity) => (
    entity.displayComment?.toLocaleLowerCase().includes(normalizedQuery)
    || entity.entityName.toLocaleLowerCase().includes(normalizedQuery)
  ));
}
