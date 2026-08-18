import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { z } from "zod";

import {
  backendPageSpecSchema,
  runtimeManifestSchema,
} from "../../../shared/backend-demo.js";

const idSchema = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const dateTimeSchema = z.string().datetime({ offset: true });
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/i);

const backendProjectEndpointInputSchema = z.object({
  backendProjectId: idSchema,
  wooMetadataProjectId: idSchema,
  testEndpoint: z.url(),
}).strict();

function isLocalHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === "localhost"
    || normalized === "127.0.0.1"
    || normalized === "::1"
    || normalized === "[::1]"
    || normalized.endsWith(".localhost");
}

function normalizeTestEndpointUrl(value: string): string {
  const endpoint = new URL(value);
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error("Test endpoint cannot contain credentials, query parameters, or fragments.");
  }
  const localHttp = endpoint.protocol === "http:" && isLocalHostname(endpoint.hostname);
  if (endpoint.protocol !== "https:" && !localHttp) {
    throw new Error("Remote test endpoints must use HTTPS.");
  }
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, "") || "/";
  return endpoint.toString().replace(/\/$/, "");
}

export function normalizeBackendProjectEndpoint(input: unknown): BackendProjectEndpoint {
  const parsed = backendProjectEndpointInputSchema.parse(input);
  return {
    ...parsed,
    testEndpoint: normalizeTestEndpointUrl(parsed.testEndpoint),
  };
}

export const backendProjectEndpointSchema = backendProjectEndpointInputSchema.superRefine((value, context) => {
  try {
    if (normalizeTestEndpointUrl(value.testEndpoint) !== value.testEndpoint) {
      context.addIssue({
        code: "custom",
        path: ["testEndpoint"],
        message: "Test endpoint must be normalized before storage.",
      });
    }
  } catch (error) {
    context.addIssue({
      code: "custom",
      path: ["testEndpoint"],
      message: error instanceof Error ? error.message : "Test endpoint is invalid.",
    });
  }
});

export type BackendProjectEndpoint = z.infer<typeof backendProjectEndpointInputSchema>;

export function deriveBackendDemoManifestUrl(endpoint: BackendProjectEndpoint): string {
  return new URL(
    "techcc/backend-demo/manifest",
    endpoint.testEndpoint.endsWith("/") ? endpoint.testEndpoint : `${endpoint.testEndpoint}/`,
  ).toString();
}

const manifestCacheSchema = z.object({
  backendProjectId: idSchema,
  testEndpoint: z.url(),
  manifestUrl: z.url(),
  skillUrl: z.url(),
  fetchedAt: dateTimeSchema,
  manifest: runtimeManifestSchema,
}).strict().superRefine((value, context) => {
  if (value.backendProjectId !== value.manifest.backendProjectId) {
    context.addIssue({
      code: "custom",
      path: ["backendProjectId"],
      message: "Manifest cache project does not match its manifest.",
    });
  }
  try {
    const endpoint = normalizeTestEndpointUrl(value.testEndpoint);
    if (endpoint !== value.testEndpoint) {
      context.addIssue({
        code: "custom",
        path: ["testEndpoint"],
        message: "Manifest cache endpoint must be normalized.",
      });
      return;
    }
    const endpointRecord: BackendProjectEndpoint = {
      backendProjectId: value.backendProjectId,
      wooMetadataProjectId: value.backendProjectId,
      testEndpoint: endpoint,
    };
    const expectedManifestUrl = deriveBackendDemoManifestUrl(endpointRecord);
    const expectedSkillUrl = new URL(
      value.manifest.skill.path,
      endpoint.endsWith("/") ? endpoint : `${endpoint}/`,
    ).toString();
    if (value.manifestUrl !== expectedManifestUrl) {
      context.addIssue({
        code: "custom",
        path: ["manifestUrl"],
        message: "Manifest cache URL does not match its test endpoint.",
      });
    }
    if (value.skillUrl !== expectedSkillUrl) {
      context.addIssue({
        code: "custom",
        path: ["skillUrl"],
        message: "Manifest Skill URL does not match its test endpoint.",
      });
    }
  } catch (error) {
    context.addIssue({
      code: "custom",
      path: ["testEndpoint"],
      message: error instanceof Error ? error.message : "Manifest cache endpoint is invalid.",
    });
  }
});

export type BackendDemoManifestCache = z.infer<typeof manifestCacheSchema>;

const skillCacheSchema = z.object({
  backendProjectId: idSchema,
  testEndpoint: z.url(),
  sha256: sha256Schema,
  sourceUrl: z.url(),
  status: z.enum(["trusted", "candidate"]),
  content: z.string().min(1).max(262_144),
  fetchedAt: dateTimeSchema,
}).strict().superRefine((value, context) => {
  const actualHash = createHash("sha256").update(value.content, "utf8").digest("hex");
  if (actualHash !== value.sha256.toLowerCase()) {
    context.addIssue({
      code: "custom",
      path: ["sha256"],
      message: "Skill cache hash does not match its content.",
    });
  }
  try {
    const endpoint = normalizeTestEndpointUrl(value.testEndpoint);
    const sourceUrl = new URL(value.sourceUrl);
    const endpointUrl = new URL(endpoint);
    const endpointPrefix = endpointUrl.pathname === "/"
      ? "/"
      : `${endpointUrl.pathname.replace(/\/+$/, "")}/`;
    if (
      endpoint !== value.testEndpoint
      || sourceUrl.username
      || sourceUrl.password
      || sourceUrl.search
      || sourceUrl.hash
      || sourceUrl.origin !== endpointUrl.origin
      || !sourceUrl.pathname.startsWith(endpointPrefix)
    ) {
      context.addIssue({
        code: "custom",
        path: ["sourceUrl"],
        message: "Skill cache source must stay under its normalized test endpoint.",
      });
    }
  } catch (error) {
    context.addIssue({
      code: "custom",
      path: ["testEndpoint"],
      message: error instanceof Error ? error.message : "Skill cache endpoint is invalid.",
    });
  }
});

export type BackendDemoSkillCache = z.infer<typeof skillCacheSchema>;

const draftSchema = z.object({
  sessionId: idSchema,
  status: z.enum(["draft", "confirmed"]),
  pageSpec: backendPageSpecSchema,
}).strict();

export type BackendDemoDraft = z.infer<typeof draftSchema>;

const storeFileSchema = z.object({
  schemaVersion: z.literal(1),
  projects: z.array(backendProjectEndpointSchema),
  manifests: z.array(manifestCacheSchema),
  skills: z.array(skillCacheSchema),
  drafts: z.array(draftSchema),
}).strict();

type StoreFile = z.infer<typeof storeFileSchema>;

const EMPTY_STORE: StoreFile = {
  schemaVersion: 1,
  projects: [],
  manifests: [],
  skills: [],
  drafts: [],
};

function isMissing(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function sameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

export class BackendDemoStore {
  readonly #filePath: string;
  #writes: Promise<void> = Promise.resolve();

  constructor(filePath: string) {
    this.#filePath = filePath;
  }

  async listProjects(): Promise<BackendProjectEndpoint[]> {
    const store = await this.#readAfterWrites();
    return clone(store.projects);
  }

  async getProject(backendProjectId: string): Promise<BackendProjectEndpoint | null> {
    const store = await this.#readAfterWrites();
    return clone(store.projects.find((project) => project.backendProjectId === backendProjectId) ?? null);
  }

  saveProject(input: unknown): Promise<BackendProjectEndpoint> {
    const project = backendProjectEndpointSchema.parse(normalizeBackendProjectEndpoint(input));
    return this.#enqueue(async () => {
      const store = await this.#read();
      const owner = store.projects.find((item) => (
        item.wooMetadataProjectId === project.wooMetadataProjectId
        && item.backendProjectId !== project.backendProjectId
      ));
      if (owner) {
        throw new Error("Woo metadata project is already mapped to another backend project.");
      }
      store.projects = store.projects.filter((item) => item.backendProjectId !== project.backendProjectId);
      store.projects.push(project);
      await this.#write(store);
      return clone(project);
    });
  }

  async getManifest(
    backendProjectId: string,
    skillHash?: string,
    testEndpoint?: string,
  ): Promise<BackendDemoManifestCache | null> {
    const store = await this.#readAfterWrites();
    const matches = store.manifests
      .filter((record) => (
        record.backendProjectId === backendProjectId
        && (!skillHash || record.manifest.skill.sha256.toLowerCase() === skillHash.toLowerCase())
        && (!testEndpoint || record.testEndpoint === testEndpoint)
      ))
      .sort((left, right) => right.fetchedAt.localeCompare(left.fetchedAt));
    return clone(matches[0] ?? null);
  }

  saveManifest(input: unknown): Promise<BackendDemoManifestCache> {
    const record = manifestCacheSchema.parse(input);
    return this.#enqueue(async () => {
      const store = await this.#read();
      store.manifests = store.manifests.filter((item) => !(
        item.backendProjectId === record.backendProjectId
        && item.testEndpoint === record.testEndpoint
        && item.manifest.skill.sha256.toLowerCase() === record.manifest.skill.sha256.toLowerCase()
      ));
      store.manifests.push(record);
      await this.#write(store);
      return clone(record);
    });
  }

  async getTrustedSkill(
    backendProjectId: string,
    testEndpoint?: string,
  ): Promise<BackendDemoSkillCache | null> {
    const store = await this.#readAfterWrites();
    const match = store.skills
      .filter((skill) => (
        skill.backendProjectId === backendProjectId
        && skill.status === "trusted"
        && (!testEndpoint || skill.testEndpoint === testEndpoint)
      ))
      .sort((left, right) => right.fetchedAt.localeCompare(left.fetchedAt))[0];
    return clone(match ?? null);
  }

  async getSkillCandidate(
    backendProjectId: string,
    hash: string,
  ): Promise<BackendDemoSkillCache | null> {
    const store = await this.#readAfterWrites();
    return clone(store.skills.find((skill) => (
      skill.backendProjectId === backendProjectId
      && skill.status === "candidate"
      && skill.sha256.toLowerCase() === hash.toLowerCase()
    )) ?? null);
  }

  saveSkill(input: unknown): Promise<BackendDemoSkillCache> {
    const record = skillCacheSchema.parse(input);
    return this.#enqueue(async () => {
      const store = await this.#read();
      store.skills = store.skills.filter((skill) => !(
        skill.backendProjectId === record.backendProjectId
        && skill.testEndpoint === record.testEndpoint
        && skill.sha256.toLowerCase() === record.sha256.toLowerCase()
      ));
      store.skills.push(record);
      await this.#write(store);
      return clone(record);
    });
  }

  async listDrafts(sessionId: string): Promise<BackendDemoDraft[]> {
    const store = await this.#readAfterWrites();
    return clone(store.drafts.filter((draft) => draft.sessionId === sessionId));
  }

  async getDraft(sessionId: string, pageSpecId: string): Promise<BackendDemoDraft | null> {
    const store = await this.#readAfterWrites();
    return clone(store.drafts.find((draft) => (
      draft.sessionId === sessionId && draft.pageSpec.id === pageSpecId
    )) ?? null);
  }

  saveDraft(input: unknown): Promise<BackendDemoDraft> {
    const draft = draftSchema.parse(input);
    return this.#enqueue(async () => {
      const store = await this.#read();
      const existing = store.drafts.find((item) => (
        item.sessionId === draft.sessionId && item.pageSpec.id === draft.pageSpec.id
      ));
      if (existing && draft.pageSpec.revision < existing.pageSpec.revision) {
        throw new Error("PageSpec revision cannot move backwards.");
      }
      if (
        existing
        && draft.pageSpec.revision === existing.pageSpec.revision
        && !sameValue(existing, draft)
      ) {
        throw new Error("A changed PageSpec must use a newer revision.");
      }
      store.drafts = store.drafts.filter((item) => !(
        item.sessionId === draft.sessionId && item.pageSpec.id === draft.pageSpec.id
      ));
      store.drafts.push(draft);
      await this.#write(store);
      return clone(draft);
    });
  }

  deleteDraft(sessionId: string, pageSpecId: string): Promise<void> {
    return this.#enqueue(async () => {
      const store = await this.#read();
      store.drafts = store.drafts.filter((draft) => !(
        draft.sessionId === sessionId && draft.pageSpec.id === pageSpecId
      ));
      await this.#write(store);
    });
  }

  #enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.#writes.then(operation, operation);
    this.#writes = result.then(() => undefined, () => undefined);
    return result;
  }

  async #readAfterWrites(): Promise<StoreFile> {
    await this.#writes;
    return await this.#read();
  }

  async #read(): Promise<StoreFile> {
    let source: string;
    try {
      source = await readFile(this.#filePath, "utf8");
    } catch (error) {
      if (isMissing(error)) return clone(EMPTY_STORE);
      throw error;
    }
    return storeFileSchema.parse(JSON.parse(source) as unknown);
  }

  async #write(store: StoreFile): Promise<void> {
    const normalized = storeFileSchema.parse({
      ...store,
      projects: [...store.projects].sort((left, right) => (
        left.backendProjectId.localeCompare(right.backendProjectId)
      )),
      manifests: [...store.manifests].sort((left, right) => left.fetchedAt.localeCompare(right.fetchedAt)),
      skills: [...store.skills].sort((left, right) => left.fetchedAt.localeCompare(right.fetchedAt)),
      drafts: [...store.drafts].sort((left, right) => (
        `${left.sessionId}:${left.pageSpec.id}`.localeCompare(`${right.sessionId}:${right.pageSpec.id}`)
      )),
    });
    const directory = dirname(this.#filePath);
    const tempPath = `${this.#filePath}.tmp-${process.pid}-${randomUUID()}`;
    await mkdir(directory, { recursive: true });
    try {
      await writeFile(tempPath, `${JSON.stringify(normalized, null, 2)}\n`, {
        encoding: "utf8",
        flag: "wx",
        mode: 0o600,
      });
      await rename(tempPath, this.#filePath);
    } finally {
      await rm(tempPath, { force: true }).catch(() => undefined);
    }
  }
}
