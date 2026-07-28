import {
  createSdkMcpServer,
  tool,
  type McpSdkServerConfigWithInstance,
} from "@anthropic-ai/claude-agent-sdk";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { BACKEND_DATASET_UI_KIND } from "../../../../shared/backend-config.js";
import { WooAuthenticationRequiredError } from "../../woo/woo-auth-manager.js";
import { toTextToolResult } from "../tool-result.js";
import {
  WooApiContractError,
  WooMetadataClient,
  type WooEntityKind,
  type WooMetadataClientPort,
  type WooMetadataRepository,
} from "./client.js";

export const WOO_TOOL_NAMES = [
  "woo_get_current_user",
  "woo_list_metadata_repositories",
  "woo_list_metadata_entities",
  "woo_get_metadata_entity_detail",
  "woo_search_metadata",
  "woo_configure_dataset",
] as const;

const WOO_MCP_SERVER_NAME = "tech-cc-hub-woo";
const WOO_MCP_SERVER_VERSION = "1.0.0";
const entityKindsSchema = z.array(z.enum(["table", "view", "unknown"])).max(3).optional();

function toWooErrorResult(action: string, error: unknown): CallToolResult {
  const code = error instanceof WooAuthenticationRequiredError
    ? "WOO_LOGIN_REQUIRED"
    : error instanceof WooApiContractError
      ? "WOO_API_CONTRACT_ERROR"
      : "WOO_API_ERROR";
  return toTextToolResult({
    action,
    success: false,
    code,
    error: error instanceof Error ? error.message : "Woo 请求失败。",
  }, true);
}

function repositoryMatches(repository: WooMetadataRepository, query: string): boolean {
  const normalized = query.toLocaleLowerCase();
  const folderMatches = (folders: WooMetadataRepository["folders"]): boolean => folders.some((folder) => (
    folder.folderKey.toLocaleLowerCase().includes(normalized) || folderMatches(folder.children)
  ));
  return repository.repoKey.toLocaleLowerCase().includes(normalized)
    || repository.repoEngine.toLocaleLowerCase().includes(normalized)
    || folderMatches(repository.folders);
}

export function getWooMcpServer(
  options: { client?: WooMetadataClientPort } = {},
): McpSdkServerConfigWithInstance {
  const client = options.client ?? new WooMetadataClient();

  const currentUserTool = tool(
    "woo_get_current_user",
    "Read the current Tech CC Hub Woo account. Reuses the existing encrypted Woo login session and never returns access or refresh tokens.",
    {},
    async () => {
      const action = "woo_get_current_user";
      try {
        return toTextToolResult({ action, success: true, user: await client.getCurrentUser() });
      } catch (error) {
        return toWooErrorResult(action, error);
      }
    },
  );

  const listRepositoriesTool = tool(
    "woo_list_metadata_repositories",
    "List Woo metadata repositories and their folder trees. These are database metadata sources, not business row data.",
    {
      query: z.string().trim().min(1).max(200).optional(),
    },
    async (input) => {
      const action = "woo_list_metadata_repositories";
      try {
        const repositories = (await client.listRepositories())
          .filter((repository) => !input.query || repositoryMatches(repository, input.query));
        return toTextToolResult({ action, success: true, count: repositories.length, repositories });
      } catch (error) {
        return toWooErrorResult(action, error);
      }
    },
  );

  const listEntitiesTool = tool(
    "woo_list_metadata_entities",
    "List tables or views inside one Woo metadata folder. Use the exact string folderId returned by woo_list_metadata_repositories.",
    {
      folderId: z.string().trim().regex(/^\d+$/),
      query: z.string().trim().min(1).max(200).optional(),
      entityKinds: entityKindsSchema,
      maxResults: z.number().int().min(1).max(500).optional(),
    },
    async (input) => {
      const action = "woo_list_metadata_entities";
      try {
        const query = input.query?.toLocaleLowerCase();
        const allowedKinds = new Set<WooEntityKind>(input.entityKinds ?? []);
        const maxResults = input.maxResults ?? 200;
        const entities = (await client.listEntities(input.folderId))
          .filter((entity) => allowedKinds.size === 0 || allowedKinds.has(entity.entityKind))
          .filter((entity) => !query
            || entity.entityName.toLocaleLowerCase().includes(query)
            || entity.displayComment?.toLocaleLowerCase().includes(query))
          .slice(0, maxResults);
        return toTextToolResult({ action, success: true, folderId: input.folderId, count: entities.length, entities });
      } catch (error) {
        return toWooErrorResult(action, error);
      }
    },
  );

  const entityDetailTool = tool(
    "woo_get_metadata_entity_detail",
    "Read one Woo table/view definition, including fields and indexes. Use the exact string entityId returned by a Woo metadata list/search tool.",
    {
      entityId: z.string().trim().regex(/^\d+$/),
    },
    async (input) => {
      const action = "woo_get_metadata_entity_detail";
      try {
        return toTextToolResult({
          action,
          success: true,
          entity: await client.getEntityDetail(input.entityId),
        });
      } catch (error) {
        return toWooErrorResult(action, error);
      }
    },
  );

  const searchMetadataTool = tool(
    "woo_search_metadata",
    "Search table/view names and comments across Woo metadata sources. Returns compact matches; call woo_get_metadata_entity_detail for fields and indexes.",
    {
      query: z.string().trim().min(1).max(200),
      repoKey: z.string().trim().min(1).max(200).optional(),
      folderKey: z.string().trim().min(1).max(200).optional(),
      entityKinds: entityKindsSchema,
      maxResults: z.number().int().min(1).max(200).optional(),
    },
    async (input) => {
      const action = "woo_search_metadata";
      try {
        const matches = await client.searchMetadata(input);
        return toTextToolResult({ action, success: true, count: matches.length, matches });
      } catch (error) {
        return toWooErrorResult(action, error);
      }
    },
  );

  const configureDatasetTool = tool(
    "woo_configure_dataset",
    "Open Tech CC Hub's inline dataset configurator in the current chat. Use this when the user wants to select a Woo project, test address, table/view, and fields before generating an admin page. The user confirms the structured dataset back to the agent.",
    {
      projectId: z.string().trim().min(1).max(128).optional(),
      title: z.string().trim().min(1).max(100).optional(),
    },
    async (input) => toTextToolResult({
      action: "woo_configure_dataset",
      success: true,
      ui: BACKEND_DATASET_UI_KIND,
      requestId: randomUUID(),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      title: input.title ?? "数据集配置",
      instruction: "Wait for the user to confirm the inline dataset. Continue from the structured dataset payload returned in the next user message.",
    }),
  );

  return createSdkMcpServer({
    name: WOO_MCP_SERVER_NAME,
    version: WOO_MCP_SERVER_VERSION,
    tools: [
      currentUserTool,
      listRepositoriesTool,
      listEntitiesTool,
      entityDetailTool,
      searchMetadataTool,
      configureDatasetTool,
    ],
  });
}

export type {
  WooMetadataClientPort,
  WooMetadataEntity,
  WooMetadataEntityDetail,
  WooMetadataRepository,
  WooMetadataSearchInput,
  WooMetadataSearchMatch,
  WooUserInfo,
} from "./client.js";
