import type {
  CanonicalPluginManifest,
  PluginActivityRailDescriptor,
  PluginSurfaceDescriptor,
  PluginSurfacePlacement,
} from "../../shared/plugin-platform/types.js";
import type { WorkspacePluginDescriptor } from "../../shared/workspace-plugins.js";

export type PluginCatalogRecordForRenderer = {
  manifest: CanonicalPluginManifest;
  activityRail: PluginActivityRailDescriptor | null;
  surfaces: PluginSurfaceDescriptor[];
  enabled?: boolean;
};

export const PLUGIN_ENABLEMENT_CHANGED_EVENT = "tech-cc-hub:plugin-enablement-changed";

export type PluginEnablementChangedDetail = {
  pluginId: string;
  enabled: boolean;
};

export type PluginPackageRow = {
  id: string;
  name: string;
  kind: string;
  version: string;
  description: string;
  detail: string;
  sourcePath: string;
  sourceLabel: string;
  permissions: string[];
  enabled: boolean;
};

type PluginPackageRowRecord = {
  packageName?: string;
  enabled?: boolean;
  manifest: CanonicalPluginManifest;
};

export type PluginSurfaceCatalogItem =
  | Extract<PluginSurfaceDescriptor, { source: "enhanced" }>
  | (Extract<PluginSurfaceDescriptor, { source: "legacy-workspace" }> & {
      workspace: WorkspacePluginDescriptor;
    });

export type PluginActivityRailCatalogItem =
  | {
      pluginId: string;
      surfaceId: string;
      label: string;
      source: "enhanced";
      entry: string;
    }
  | {
      pluginId: string;
      surfaceId: string;
      label: string;
      source: "legacy-workspace";
      workspace: WorkspacePluginDescriptor;
    };

function matchesEnhancedSurfaceDeclaration(
  manifest: CanonicalPluginManifest,
  descriptor: Extract<PluginSurfaceDescriptor, { source: "enhanced" }>,
): boolean {
  if (descriptor.pluginId !== manifest.id || descriptor.label !== manifest.displayName) return false;
  return manifest.contributions.surfaces.some((surface) => (
    surface.id === descriptor.surfaceId
    && surface.placement === descriptor.placement
    && surface.entry === descriptor.entry
  ));
}

export function projectPluginSurfaceCatalog(
  records: readonly PluginCatalogRecordForRenderer[],
): PluginSurfaceCatalogItem[] {
  const catalog: PluginSurfaceCatalogItem[] = [];

  for (const record of records) {
    for (const descriptor of record.surfaces) {
      if (descriptor.source === "enhanced") {
        if (matchesEnhancedSurfaceDeclaration(record.manifest, descriptor)) {
          catalog.push({ ...descriptor });
        }
        continue;
      }

      const workspace = record.manifest.legacyWorkspace;
      if (
        descriptor.pluginId !== record.manifest.id
        || descriptor.label !== record.manifest.displayName
        || !workspace
        || workspace.id !== descriptor.pluginId
      ) {
        continue;
      }
      catalog.push({
        ...descriptor,
        workspace: {
          id: workspace.id,
          label: descriptor.label,
          surface: workspace.surface,
          permissions: [...workspace.permissions],
        },
      });
    }
  }

  return catalog;
}

export function getPluginSurfaceCatalogByPlacement(
  catalog: readonly PluginSurfaceCatalogItem[],
  placement: PluginSurfacePlacement,
): PluginSurfaceCatalogItem[] {
  return catalog.filter((item) => item.placement === placement);
}

export function projectPluginActivityRailCatalog(
  records: readonly PluginCatalogRecordForRenderer[],
): PluginActivityRailCatalogItem[] {
  const catalog: PluginActivityRailCatalogItem[] = [];

  for (const record of records) {
    if (record.enabled === false) continue;
    const descriptor = record.activityRail;
    if (!descriptor || descriptor.pluginId !== record.manifest.id) continue;

    if (descriptor.source === "enhanced") {
      catalog.push({
        pluginId: descriptor.pluginId,
        surfaceId: descriptor.surfaceId,
        label: descriptor.label,
        source: descriptor.source,
        entry: descriptor.entry,
      });
      continue;
    }

    const workspace = record.manifest.legacyWorkspace;
    if (!workspace || workspace.id !== descriptor.pluginId) continue;
    catalog.push({
      pluginId: descriptor.pluginId,
      surfaceId: descriptor.surfaceId,
      label: descriptor.label,
      source: descriptor.source,
      workspace: {
        id: workspace.id,
        label: descriptor.label,
        surface: workspace.surface,
        permissions: [...workspace.permissions],
      },
    });
  }

  return catalog;
}

function derivePluginPackageKind(manifest: CanonicalPluginManifest): string {
  if (manifest.legacyWorkspace || manifest.contributions.surfaces.length > 0) return "workspace-plugin";
  if (manifest.contributions.mcpServers) return "mcp-plugin";
  return "declarative-plugin";
}

function formatPluginPackageDetail(manifest: CanonicalPluginManifest): string {
  const parts = [manifest.runtimeClass === "native-local" ? "本地进程" : "声明式"];
  if (manifest.contributions.skills) parts.push("技能包");
  if (manifest.contributions.mcpServers) parts.push("MCP 服务");
  const surfaceCount = manifest.contributions.surfaces.length + (manifest.legacyWorkspace ? 1 : 0);
  if (surfaceCount > 0) parts.push(`${surfaceCount} 个界面入口`);
  if (manifest.contributions.commands.length > 0) parts.push(`${manifest.contributions.commands.length} 个命令`);
  if (manifest.contributions.hooks.length > 0) parts.push(`${manifest.contributions.hooks.length} 个钩子`);
  return parts.join(" · ");
}

export function projectPluginPackageRows(
  records: readonly PluginPackageRowRecord[],
  options: { excludeIds?: readonly string[] } = {},
): PluginPackageRow[] {
  const excluded = new Set(options.excludeIds ?? []);
  const rows: PluginPackageRow[] = [];

  for (const record of records) {
    const { manifest } = record;
    if (excluded.has(manifest.id) || rows.some((row) => row.id === manifest.id)) continue;
    const permissions = manifest.capabilities.required.length > 0
      ? [...manifest.capabilities.required]
      : [...(manifest.legacyWorkspace?.permissions ?? [])];
    rows.push({
      id: manifest.id,
      name: manifest.displayName,
      kind: derivePluginPackageKind(manifest),
      version: manifest.version,
      description: manifest.description ?? "该插件包未提供描述。",
      detail: formatPluginPackageDetail(manifest),
      sourcePath: `plugins/${record.packageName ?? manifest.id}`,
      sourceLabel: "本地插件包",
      permissions,
      enabled: record.enabled !== false,
    });
  }

  return rows;
}

export function getLegacyWorkspacePluginsFromCatalog(
  catalog: readonly PluginActivityRailCatalogItem[],
): WorkspacePluginDescriptor[] {
  return catalog
    .filter((item): item is Extract<PluginActivityRailCatalogItem, { source: "legacy-workspace" }> => (
      item.source === "legacy-workspace"
    ))
    .map((item) => item.workspace);
}
