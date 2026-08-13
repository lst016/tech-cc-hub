import { createHash } from "node:crypto";

import {
  runtimeManifestSchema,
  type BackendRuntimeManifest,
} from "../../../shared/backend-demo.js";
import {
  BackendDemoStore,
  deriveBackendDemoManifestUrl,
  normalizeBackendProjectEndpoint,
  type BackendDemoManifestCache,
  type BackendDemoSkillCache,
  type BackendProjectEndpoint,
} from "./backend-demo-store.js";

export {
  deriveBackendDemoManifestUrl,
  normalizeBackendProjectEndpoint,
  type BackendProjectEndpoint,
} from "./backend-demo-store.js";

const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_SKILL_BYTES = 256 * 1024;
const SAFE_DEMO_HASH_ROUTE = /^#\/[A-Za-z0-9/_-]+$/;

export type BackendDemoFetchResponse = {
  status: number;
  contentType?: string;
  body: string;
};

export interface BackendDemoFetchPort {
  fetch(url: string): Promise<BackendDemoFetchResponse>;
}

export interface ProjectSkillTrustPort {
  isTrusted(input: {
    backendProjectId: string;
    sha256: string;
    sourceUrl: string;
  }): Promise<boolean>;
}

export type ManagedSkillTrustSnapshot = {
  id: string;
  contentHash: string | null;
  enabled: boolean;
  status: string;
  tags: string[];
};

export function createManagedSkillTrustPort(
  loadInstalledSkills: () => Promise<ManagedSkillTrustSnapshot[]>,
): ProjectSkillTrustPort {
  return {
    async isTrusted(input) {
      const projectTag = `backend-project:${input.backendProjectId}`;
      const expectedHash = input.sha256.toLowerCase();
      const installedSkills = await loadInstalledSkills();
      return installedSkills.some((skill) => (
        skill.enabled
        && skill.status === "ok"
        && skill.contentHash?.toLowerCase() === expectedHash
        && skill.tags.includes(projectTag)
      ));
    },
  };
}

export type ValidatedBackendRuntimeManifest = {
  manifest: BackendRuntimeManifest;
  manifestUrl: string;
  skillUrl: string;
  queryPreviewUrl: string;
};

export type BackendDemoRuntimeResolution = {
  source: "remote" | "cache";
  manifest: BackendRuntimeManifest;
  skill:
    | { status: "trusted"; sha256: string; content: string }
    | { status: "candidate"; sha256: string };
};

function withTrailingSlash(value: string): string {
  return value.endsWith("/") ? value : `${value}/`;
}

function normalizeContentType(value: string | undefined): string {
  return value?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

class BackendDemoRefreshError extends Error {
  readonly allowCacheFallback: boolean;

  constructor(message: string, allowCacheFallback: boolean) {
    super(message);
    this.name = "BackendDemoRefreshError";
    this.allowCacheFallback = allowCacheFallback;
  }
}

function assertSuccessfulResponse(response: BackendDemoFetchResponse, label: string): void {
  if (!Number.isInteger(response.status) || response.status < 200 || response.status >= 300) {
    const retryable = response.status === 408
      || response.status === 429
      || response.status >= 500;
    throw new BackendDemoRefreshError(
      `${label} request failed with HTTP ${response.status}.`,
      retryable,
    );
  }
}

function assertBodySize(body: string, maxBytes: number, label: string): void {
  const bytes = Buffer.byteLength(body, "utf8");
  if (bytes < 1 || bytes > maxBytes) {
    throw new Error(`${label} body size is invalid.`);
  }
}

export function validateBackendRuntimeManifestForEndpoint(
  endpointInput: BackendProjectEndpoint,
  manifestInput: unknown,
): ValidatedBackendRuntimeManifest {
  const endpoint = normalizeBackendProjectEndpoint(endpointInput);
  const manifest = runtimeManifestSchema.parse(manifestInput);
  if (manifest.backendProjectId !== endpoint.backendProjectId) {
    throw new Error("Runtime manifest project does not match the configured backend project.");
  }

  const endpointUrl = new URL(endpoint.testEndpoint);
  const demoUrl = new URL(manifest.demoUrl);
  if (demoUrl.username || demoUrl.password || demoUrl.origin !== endpointUrl.origin) {
    throw new Error("Runtime demo URL origin does not match the configured test endpoint.");
  }
  if (demoUrl.search) {
    throw new Error("Runtime demo URL cannot contain query parameters.");
  }
  if (demoUrl.hash && !SAFE_DEMO_HASH_ROUTE.test(demoUrl.hash)) {
    throw new Error("Runtime demo hash must be a route without query or session state.");
  }

  const manifestUrl = deriveBackendDemoManifestUrl(endpoint);
  const skillUrl = new URL(manifest.skill.path, withTrailingSlash(endpoint.testEndpoint));
  const queryPreviewUrl = new URL(manifest.queryPreviewPath, endpointUrl.origin);
  if (skillUrl.origin !== endpointUrl.origin || queryPreviewUrl.origin !== endpointUrl.origin) {
    throw new Error("Runtime manifest resources must stay on the configured test origin.");
  }

  return {
    manifest,
    manifestUrl,
    skillUrl: skillUrl.toString(),
    queryPreviewUrl: queryPreviewUrl.toString(),
  };
}

function skillResolution(skill: BackendDemoSkillCache): BackendDemoRuntimeResolution["skill"] {
  return skill.status === "trusted"
    ? { status: "trusted", sha256: skill.sha256, content: skill.content }
    : { status: "candidate", sha256: skill.sha256 };
}

export class BackendDemoProjectService {
  readonly #store: BackendDemoStore;
  readonly #fetcher: BackendDemoFetchPort;
  readonly #skillTrust: ProjectSkillTrustPort;

  constructor(options: {
    store: BackendDemoStore;
    fetcher: BackendDemoFetchPort;
    skillTrust: ProjectSkillTrustPort;
  }) {
    this.#store = options.store;
    this.#fetcher = options.fetcher;
    this.#skillTrust = options.skillTrust;
  }

  async saveProject(input: unknown): Promise<BackendProjectEndpoint> {
    return await this.#store.saveProject(normalizeBackendProjectEndpoint(input));
  }

  async refreshRuntime(backendProjectId: string): Promise<BackendDemoRuntimeResolution> {
    const endpoint = await this.#store.getProject(backendProjectId);
    if (!endpoint) throw new Error(`Backend project "${backendProjectId}" is not configured.`);

    try {
      return await this.#refreshRemote(endpoint);
    } catch (error) {
      if (error instanceof BackendDemoRefreshError && error.allowCacheFallback) {
        const cached = await this.#resolveTrustedCache(endpoint);
        if (cached) return cached;
      }
      throw error;
    }
  }

  async #fetch(url: string, label: string): Promise<BackendDemoFetchResponse> {
    try {
      return await this.#fetcher.fetch(url);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new BackendDemoRefreshError(`${label} request failed: ${detail}`, true);
    }
  }

  async #refreshRemote(endpoint: BackendProjectEndpoint): Promise<BackendDemoRuntimeResolution> {
    const manifestUrl = deriveBackendDemoManifestUrl(endpoint);
    const manifestResponse = await this.#fetch(manifestUrl, "Runtime manifest");
    assertSuccessfulResponse(manifestResponse, "Runtime manifest");
    assertBodySize(manifestResponse.body, MAX_MANIFEST_BYTES, "Runtime manifest");
    const manifestContentType = normalizeContentType(manifestResponse.contentType);
    if (manifestContentType && manifestContentType !== "application/json") {
      throw new Error("Runtime manifest content type must be application/json.");
    }

    let manifestInput: unknown;
    try {
      manifestInput = JSON.parse(manifestResponse.body) as unknown;
    } catch {
      throw new Error("Runtime manifest is not valid JSON.");
    }
    if (manifestInput && typeof manifestInput === "object" && !Array.isArray(manifestInput)) {
      const envelope = manifestInput as Record<string, unknown>;
      if (envelope.code === 0 && envelope.data && typeof envelope.data === "object") {
        manifestInput = envelope.data;
      }
    }
    const validated = validateBackendRuntimeManifestForEndpoint(endpoint, manifestInput);

    const skillResponse = await this.#fetch(validated.skillUrl, "Project Skill");
    assertSuccessfulResponse(skillResponse, "Project Skill");
    assertBodySize(skillResponse.body, MAX_SKILL_BYTES, "Project Skill");
    const skillContentType = normalizeContentType(skillResponse.contentType);
    if (skillContentType !== "text/markdown" && skillContentType !== "text/plain") {
      throw new Error("Project Skill content type must be Markdown or plain text.");
    }

    const actualHash = createHash("sha256").update(skillResponse.body, "utf8").digest("hex");
    if (actualHash !== validated.manifest.skill.sha256.toLowerCase()) {
      throw new Error("Project Skill hash does not match the runtime manifest.");
    }

    let trusted = false;
    let trustUnavailable = false;
    try {
      trusted = await this.#skillTrust.isTrusted({
        backendProjectId: endpoint.backendProjectId,
        sha256: actualHash,
        sourceUrl: validated.skillUrl,
      });
    } catch {
      trustUnavailable = true;
    }
    const fetchedAt = new Date().toISOString();
    const existingTrusted = trustUnavailable
      ? await this.#store.getTrustedSkill(endpoint.backendProjectId, endpoint.testEndpoint)
      : null;
    const preserveExistingTrust = existingTrusted?.sha256.toLowerCase() === actualHash;
    const cachedSkill = preserveExistingTrust
      ? null
      : await this.#store.saveSkill({
        backendProjectId: endpoint.backendProjectId,
        testEndpoint: endpoint.testEndpoint,
        sha256: actualHash,
        sourceUrl: validated.skillUrl,
        status: trusted ? "trusted" : "candidate",
        content: skillResponse.body,
        fetchedAt,
      });
    await this.#store.saveManifest({
      backendProjectId: endpoint.backendProjectId,
      testEndpoint: endpoint.testEndpoint,
      manifestUrl: validated.manifestUrl,
      skillUrl: validated.skillUrl,
      fetchedAt,
      manifest: validated.manifest,
    });

    return {
      source: "remote",
      manifest: validated.manifest,
      skill: trusted && cachedSkill
        ? skillResolution(cachedSkill)
        : { status: "candidate", sha256: actualHash },
    };
  }

  async #resolveTrustedCache(
    endpoint: BackendProjectEndpoint,
  ): Promise<BackendDemoRuntimeResolution | null> {
    const skill = await this.#store.getTrustedSkill(
      endpoint.backendProjectId,
      endpoint.testEndpoint,
    );
    if (!skill) return null;
    const manifestRecord: BackendDemoManifestCache | null = await this.#store.getManifest(
      endpoint.backendProjectId,
      skill.sha256,
      endpoint.testEndpoint,
    );
    if (!manifestRecord) return null;
    const validated = validateBackendRuntimeManifestForEndpoint(endpoint, manifestRecord.manifest);
    return {
      source: "cache",
      manifest: validated.manifest,
      skill: skillResolution(skill),
    };
  }
}
