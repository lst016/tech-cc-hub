import {
  getDefaultWooAuthManager,
  type WooAuthManager,
} from "../../woo/woo-auth-manager.js";

export type WooEntityKind = "table" | "view" | "unknown";

export type WooUserInfo = {
  universalUserId: string;
  realName?: string;
  userHandle?: string;
  userEmail?: string;
  avatarUrl?: string;
  ifEnabled?: boolean;
};

export type WooMetadataFolder = {
  id: string;
  folderKey: string;
  folderType: number | null;
  children: WooMetadataFolder[];
};

export type WooMetadataRepository = {
  id: string;
  repoKey: string;
  repoType: number | null;
  repoEngine: string;
  folders: WooMetadataFolder[];
};

export type WooMetadataEntity = {
  id: string;
  entityName: string;
  entityType: number | null;
  entityKind: WooEntityKind;
  displayComment?: string;
};

export type WooMetadataEntityDetail = Record<string, unknown> & {
  id: string;
  folderId: string;
  entityName: string;
  entityType: number | null;
  entityKind: WooEntityKind;
};

export type WooMetadataSearchMatch = WooMetadataEntity & {
  repositoryId: string;
  repositoryKey: string;
  repositoryEngine: string;
  folderId: string;
  folderKey: string;
};

export type WooMetadataSearchInput = {
  query: string;
  repoKey?: string;
  folderKey?: string;
  entityKinds?: WooEntityKind[];
  maxResults?: number;
};

export interface WooMetadataClientPort {
  getCurrentUser(): Promise<WooUserInfo>;
  listRepositories(): Promise<WooMetadataRepository[]>;
  listEntities(folderId: string): Promise<WooMetadataEntity[]>;
  getEntityDetail(entityId: string): Promise<WooMetadataEntityDetail>;
  searchMetadata(input: WooMetadataSearchInput): Promise<WooMetadataSearchMatch[]>;
}

export type WooAuthenticatedApi = Pick<WooAuthManager, "requestAuthenticated">;

export class WooApiContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WooApiContractError";
  }
}

type FolderLocation = {
  repository: WooMetadataRepository;
  folder: WooMetadataFolder;
};

const MAX_SEARCH_FOLDERS = 50;
const SEARCH_CONCURRENCY = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requiredString(value: unknown, field: string): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  throw new WooApiContractError(`Woo API 响应缺少 ${field}。`);
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function largeId(value: unknown, field: string): string {
  if (typeof value === "string" && /^\d+$/.test(value.trim())) return value.trim();
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
  throw new WooApiContractError(`Woo API 响应中的 ${field} 不是安全的字符串 ID。`);
}

function enumNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && /^-?\d+$/.test(value.trim())) return Number(value);
  return null;
}

function entityKind(entityType: number | null): WooEntityKind {
  if (entityType === 1) return "table";
  if (entityType === 2) return "view";
  return "unknown";
}

function arrayPayload(value: unknown, endpoint: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new WooApiContractError(`Woo API ${endpoint} 未返回数组。`);
  }
  return value;
}

function normalizeFolder(value: unknown): WooMetadataFolder {
  if (!isRecord(value)) throw new WooApiContractError("Woo API 返回了非法的元数据目录。");
  return {
    id: largeId(value.id, "folder.id"),
    folderKey: requiredString(value.folderKey, "folder.folderKey"),
    folderType: enumNumber(value.folderType),
    children: Array.isArray(value.children) ? value.children.map(normalizeFolder) : [],
  };
}

function normalizeRepository(value: unknown): WooMetadataRepository {
  if (!isRecord(value)) throw new WooApiContractError("Woo API 返回了非法的元数据仓库。");
  return {
    id: largeId(value.id, "repository.id"),
    repoKey: requiredString(value.repoKey, "repository.repoKey"),
    repoType: enumNumber(value.repoType),
    repoEngine: optionalString(value.repoEngine) ?? "",
    folders: Array.isArray(value.folders) ? value.folders.map(normalizeFolder) : [],
  };
}

function normalizeEntity(value: unknown): WooMetadataEntity {
  if (!isRecord(value)) throw new WooApiContractError("Woo API 返回了非法的元数据实体。");
  const type = enumNumber(value.entityType);
  return {
    id: largeId(value.id, "entity.id"),
    entityName: requiredString(value.entityName, "entity.entityName"),
    entityType: type,
    entityKind: entityKind(type),
    displayComment: optionalString(value.displayComment),
  };
}

function normalizeEntityDetail(value: unknown): WooMetadataEntityDetail {
  if (!isRecord(value)) throw new WooApiContractError("Woo API 返回了非法的元数据实体详情。");
  const type = enumNumber(value.entityType);
  return {
    ...value,
    id: largeId(value.id, "entity.id"),
    folderId: largeId(value.folderId, "entity.folderId"),
    entityName: requiredString(value.entityName, "entity.entityName"),
    entityType: type,
    entityKind: entityKind(type),
  };
}

function flattenFolders(repository: WooMetadataRepository): FolderLocation[] {
  const locations: FolderLocation[] = [];
  const visit = (folder: WooMetadataFolder): void => {
    locations.push({ repository, folder });
    folder.children.forEach(visit);
  };
  repository.folders.forEach(visit);
  return locations;
}

function includesIgnoreCase(value: string | undefined, query: string): boolean {
  return Boolean(value?.toLocaleLowerCase().includes(query));
}

export class WooMetadataClient implements WooMetadataClientPort {
  constructor(
    private readonly resolveAuthManager: () => WooAuthenticatedApi = getDefaultWooAuthManager,
    private readonly projectId?: string,
  ) {}

  private async request(pathname: string, options: Parameters<WooAuthenticatedApi["requestAuthenticated"]>[1] = {}): Promise<unknown> {
    return await this.resolveAuthManager().requestAuthenticated(pathname, {
      ...options,
      ...(this.projectId ? { projectId: this.projectId } : {}),
    });
  }

  async getCurrentUser(): Promise<WooUserInfo> {
    const payload = await this.request("/api/v1/account/current");
    if (!isRecord(payload)) throw new WooApiContractError("Woo 当前账号接口未返回用户对象。");
    return {
      universalUserId: requiredString(payload.universalUserId, "user.universalUserId"),
      realName: optionalString(payload.realName),
      userHandle: optionalString(payload.userHandle),
      userEmail: optionalString(payload.userEmail),
      avatarUrl: optionalString(payload.avatarUrl),
      ifEnabled: typeof payload.ifEnabled === "boolean" ? payload.ifEnabled : undefined,
    };
  }

  async listRepositories(): Promise<WooMetadataRepository[]> {
    const payload = await this.request("/api/manage/metadata/repository/list");
    return arrayPayload(payload, "/api/manage/metadata/repository/list").map(normalizeRepository);
  }

  async listEntities(folderId: string): Promise<WooMetadataEntity[]> {
    const payload = await this.request("/api/manage/metadata/entity/list", {
      query: { folderId: requiredString(folderId, "folderId") },
    });
    return arrayPayload(payload, "/api/manage/metadata/entity/list").map(normalizeEntity);
  }

  async getEntityDetail(entityId: string): Promise<WooMetadataEntityDetail> {
    const payload = await this.request("/api/manage/metadata/entity/detail", {
      query: { id: requiredString(entityId, "entityId") },
    });
    return normalizeEntityDetail(payload);
  }

  async searchMetadata(input: WooMetadataSearchInput): Promise<WooMetadataSearchMatch[]> {
    const query = requiredString(input.query, "query").toLocaleLowerCase();
    const repoKey = input.repoKey?.trim().toLocaleLowerCase();
    const folderKey = input.folderKey?.trim().toLocaleLowerCase();
    const allowedKinds = new Set(input.entityKinds ?? []);
    const maxResults = Math.min(Math.max(input.maxResults ?? 50, 1), 200);
    const repositories = await this.listRepositories();
    const locations = repositories
      .filter((repository) => !repoKey || repository.repoKey.toLocaleLowerCase() === repoKey)
      .flatMap(flattenFolders)
      .filter(({ folder }) => !folderKey || folder.folderKey.toLocaleLowerCase() === folderKey)
      .slice(0, MAX_SEARCH_FOLDERS);

    const matches: WooMetadataSearchMatch[] = [];
    for (let offset = 0; offset < locations.length && matches.length < maxResults; offset += SEARCH_CONCURRENCY) {
      const batch = locations.slice(offset, offset + SEARCH_CONCURRENCY);
      const entitiesByFolder = await Promise.all(batch.map(async (location) => ({
        location,
        entities: await this.listEntities(location.folder.id),
      })));
      for (const { location, entities } of entitiesByFolder) {
        for (const entity of entities) {
          if (allowedKinds.size > 0 && !allowedKinds.has(entity.entityKind)) continue;
          if (!includesIgnoreCase(entity.entityName, query) && !includesIgnoreCase(entity.displayComment, query)) continue;
          matches.push({
            ...entity,
            repositoryId: location.repository.id,
            repositoryKey: location.repository.repoKey,
            repositoryEngine: location.repository.repoEngine,
            folderId: location.folder.id,
            folderKey: location.folder.folderKey,
          });
          if (matches.length >= maxResults) break;
        }
        if (matches.length >= maxResults) break;
      }
    }
    return matches;
  }
}
