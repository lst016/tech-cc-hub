import type { BackendDemoProjectService } from "./backend-demo-service.js";
import type { BackendDemoStore } from "./backend-demo-store.js";
import { buildBackendDemoAgentPrompt } from "../../../shared/backend-demo-agent-prompt.js";

export type InstallBackendDemoManagedSkillInput = {
  backendProjectId: string;
  sha256: string;
  sourceUrl: string;
  content: string;
};

export type BackendDemoManagedSkillInstallPort = {
  install(input: InstallBackendDemoManagedSkillInput): Promise<void>;
};

export class BackendDemoSkillInstaller {
  constructor(
    private readonly store: BackendDemoStore,
    private readonly projectService: BackendDemoProjectService,
    private readonly installPort: BackendDemoManagedSkillInstallPort,
  ) {}

  async installCandidate(backendProjectId: string): Promise<{
    backendProjectId: string;
    sha256: string;
    status: "trusted";
    agentPrompt: string;
  }> {
    const runtime = await this.projectService.refreshRuntime(backendProjectId);
    if (runtime.skill.status === "trusted") {
      return {
        backendProjectId,
        sha256: runtime.skill.sha256,
        status: "trusted",
        agentPrompt: buildBackendDemoAgentPrompt({
          backendProjectId,
          projectSkillContent: runtime.skill.content,
        }),
      };
    }

    const endpoint = await this.store.getProject(backendProjectId);
    if (!endpoint) throw new Error(`Backend project "${backendProjectId}" is not configured.`);
    const candidate = await this.store.getSkillCandidate(
      backendProjectId,
      runtime.skill.sha256,
    );
    if (!candidate) throw new Error("Backend Demo Skill candidate is no longer available.");

    await this.installPort.install({
      backendProjectId,
      sha256: candidate.sha256,
      sourceUrl: candidate.sourceUrl,
      content: candidate.content,
    });

    const verified = await this.projectService.refreshRuntime(backendProjectId);
    if (verified.skill.status !== "trusted" || verified.skill.sha256 !== candidate.sha256) {
      throw new Error("Installed Backend Demo Skill did not pass managed Skill verification.");
    }
    return {
      backendProjectId,
      sha256: candidate.sha256,
      status: "trusted",
      agentPrompt: buildBackendDemoAgentPrompt({
        backendProjectId,
        projectSkillContent: verified.skill.content,
      }),
    };
  }
}
