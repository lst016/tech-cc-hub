import { randomUUID } from "node:crypto";
import type { PluginShell } from "@tech-cc-hub/plugin-sdk";
import { BACKEND_DATASET_UI_KIND, type DatasetConfigLaunch } from "../../../src/shared/backend-config.js";
import { buildConfirmedDatasetPrompt } from "./workflow.js";

const HOST_CHANNELS = [
  "backend-dataset:overview",
  "backend-dataset:list-repositories",
  "backend-dataset:list-entities",
  "backend-dataset:entity-detail",
  "backend-dataset:save",
] as const;

type BackendDatasetChannel = typeof HOST_CHANNELS[number];

function isBackendDatasetChannel(value: string): value is BackendDatasetChannel {
  return (HOST_CHANNELS as readonly string[]).includes(value);
}

export async function activate(shell: PluginShell): Promise<void> {
  for (const channel of HOST_CHANNELS) {
    shell.registerChannel(channel, async (payload) => {
      const response = await shell.invokeHost(channel, payload);
      if (!response.ok) throw new Error(response.error.message);
      return response.value;
    });
  }
  // The composer command is a local UI action.  Starting it through an LLM
  // turn made the whole chat wait for a model to decide to call the same
  // local tool, which can leave the desktop UI looking frozen when a provider
  // is slow or unavailable.  Return the launch contract directly instead.
  const startWorkflow = (): { launch: DatasetConfigLaunch } => ({
    launch: {
      ui: BACKEND_DATASET_UI_KIND,
      requestId: randomUUID(),
      title: "配置后台数据集",
    },
  });
  shell.registerChannel("workflow:start", startWorkflow);
  shell.registerChannel("command:backend-dataset.configure", startWorkflow);
  shell.registerChannel("workflow:confirm", async (payload) => {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("Confirmed dataset payload is invalid.");
    }
    const input = payload as { dataset?: unknown; requestId?: unknown };
    if (!input.dataset || typeof input.dataset !== "object" || typeof input.requestId !== "string") {
      throw new Error("Confirmed dataset and request ID are required.");
    }
    const projects = await shell.invokeHost<Array<{
      backendProjectId: string;
      wooMetadataProjectId: string;
      testEndpoint: string;
    }>>("backend-demo-project:list");
    if (!projects.ok) throw new Error(projects.error.message);
    const prompt = await buildConfirmedDatasetPrompt({
      dataset: input.dataset as { projectId: string },
      requestId: input.requestId,
      projects: projects.value,
      installProjectSkill: async (backendProjectId) => {
        const installed = await shell.invokeHost<BackendDemoSkillInstallResult>("backend-demo-agent-prompt:resolve", {
          backendProjectId,
          dataset: input.dataset,
        });
        if (!installed.ok) throw new Error(installed.error.message);
        return installed.value;
      },
    });
    return { prompt };
  });
  shell.logger.info("Backend dataset plugin runtime is ready.");
}

type BackendDemoSkillInstallResult = {
  agentPrompt: string;
  pageSpecTemplate?: unknown;
  warning?: string;
};

export async function deactivate(): Promise<void> {
  // The host-owned service remains available for the legacy IPC bridge during
  // migration. Plugin channels are discarded by PluginRuntimeState cleanup.
}

export function isSupportedChannel(channel: string): boolean {
  return isBackendDatasetChannel(channel);
}
