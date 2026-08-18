import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import {
  getActiveScenarioId,
  getAllSkills,
  getTagsMap,
  insertSkill,
  setSkillActivationState,
  setTagsForSkill,
  updateSkillAfterReinstall,
} from "../skill-manager/db.js";
import { skillsDir as centralSkillsDir } from "../skill-manager/central-repo.js";
import { installSkillDirToDestination } from "../skill-manager/installer.js";
import { addSkillToScenarioAndSync } from "../skill-manager/scenarios.js";
import type {
  BackendDemoManagedSkillInstallPort,
  InstallBackendDemoManagedSkillInput,
} from "./backend-demo-skill-installer.js";

function safeSkillName(backendProjectId: string): string {
  return `backend-${backendProjectId}`.replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 120);
}

function installManagedProjectSkill(input: InstallBackendDemoManagedSkillInput): void {
  const projectTag = `backend-project:${input.backendProjectId}`;
  const tagsBySkillId = getTagsMap();
  const existing = getAllSkills().find((skill) => (
    tagsBySkillId[skill.id]?.includes(projectTag)
  ));
  const skillName = safeSkillName(input.backendProjectId);
  const destination = existing?.central_path ?? join(centralSkillsDir(), skillName);
  const tempRoot = mkdtempSync(join(tmpdir(), "techcc-backend-skill-"));
  const sourceDir = join(tempRoot, "source");
  const stagedDestination = `${destination}.staging-${randomUUID()}`;
  const backupDestination = `${destination}.backup-${randomUUID()}`;
  let backedUp = false;
  let promoted = false;

  try {
    mkdirSync(sourceDir, { recursive: true });
    writeFileSync(join(sourceDir, "SKILL.md"), input.content, "utf8");
    const installed = installSkillDirToDestination(sourceDir, skillName, stagedDestination);
    try {
      renameSync(destination, backupDestination);
      backedUp = true;
    } catch {
      // A first install has no destination to back up.
    }
    renameSync(stagedDestination, destination);
    promoted = true;

    const now = Date.now();
    const skillId = existing?.id ?? randomUUID();
    if (existing) {
      updateSkillAfterReinstall(
        existing.id,
        installed.name,
        installed.description ?? null,
        "backend-demo",
        input.sourceUrl,
        input.sha256,
        input.sha256,
        input.sourceUrl,
        basename(destination),
        null,
        input.sha256,
        "up_to_date",
      );
      setSkillActivationState(existing.id, true, "ok");
    } else {
      insertSkill({
        id: skillId,
        name: installed.name,
        description: installed.description ?? null,
        source_type: "backend-demo",
        source_ref: input.sourceUrl,
        source_ref_resolved: input.sourceUrl,
        source_subpath: basename(destination),
        source_branch: null,
        source_revision: input.sha256,
        remote_revision: input.sha256,
        central_path: destination,
        content_hash: input.sha256,
        enabled: true,
        created_at: now,
        updated_at: now,
        status: "ok",
        update_status: "up_to_date",
        last_checked_at: now,
        last_check_error: null,
      });
    }
    const currentTags = tagsBySkillId[skillId] ?? [];
    setTagsForSkill(skillId, Array.from(new Set([...currentTags, projectTag])).sort());
    const activeScenarioId = getActiveScenarioId();
    if (activeScenarioId) {
      try {
        addSkillToScenarioAndSync(skillId, activeScenarioId);
      } catch {
        // The managed Skill is already installed and trusted. Scenario binding is
        // best-effort, matching the Skill Manager install path, and must not roll
        // the filesystem back after the database record has been committed.
      }
    }
    if (backedUp) rmSync(backupDestination, { recursive: true, force: true });
  } catch (error) {
    if (promoted) rmSync(destination, { recursive: true, force: true });
    if (backedUp) renameSync(backupDestination, destination);
    throw error;
  } finally {
    rmSync(stagedDestination, { recursive: true, force: true });
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

export function createSkillManagerBackendDemoInstallPort(
  ensureSkillManager: () => void,
): BackendDemoManagedSkillInstallPort {
  return {
    async install(input) {
      ensureSkillManager();
      installManagedProjectSkill(input);
    },
  };
}
