import type { BackendDataset } from "../../../src/shared/backend-config.js";
import { createBackendPageSpecDatasetSnapshot } from "../../../src/shared/backend-demo.js";

type BackendProjectEndpoint = {
  backendProjectId: string;
  wooMetadataProjectId: string;
  testEndpoint: string;
};

type BackendDemoSkillInstallResult = {
  agentPrompt: string;
  pageSpecTemplate?: unknown;
  warning?: string;
};

export const START_WORKFLOW_PROMPT = "帮我配置现有后台页面。请先调用 woo_configure_dataset，在当前聊天中打开数据集配置器让我选择数据集、页面类型和基础页面配置；等待我确认，不要提前生成页面。";

const previewOrigin = (testEndpoint: string): string => new URL(testEndpoint).origin;

export async function buildConfirmedDatasetPrompt(input: {
  dataset: BackendDataset;
  requestId: string;
  projects: BackendProjectEndpoint[];
  installProjectSkill: (backendProjectId: string) => Promise<BackendDemoSkillInstallResult>;
}): Promise<string> {
  const target = input.projects.find((project) => (
    project.wooMetadataProjectId === input.dataset.projectId
    || project.backendProjectId === input.dataset.projectId
  ));
  if (!target) {
    throw new Error("没有找到与当前 Woo 项目匹配的 Backend Demo 配置；不能生成替代页面。");
  }

  const installed = await input.installProjectSkill(target.backendProjectId);
  const agentPrompt = installed.agentPrompt.trim();
  if (!agentPrompt) throw new Error("当前项目的 Backend Demo PageSpec 协议不可用。");
  const pageSpecDataset = await createBackendPageSpecDatasetSnapshot(input.dataset);
  const pageSpecTemplate = installed.pageSpecTemplate;
  if (!pageSpecTemplate || typeof pageSpecTemplate !== "object") {
    throw new Error("当前项目无法生成合法的 Backend Demo PageSpec 模板。");
  }

  return [
    "我已在内嵌配置器中确认数据集和页面配置，请立即基于这份结构生成后台页面：",
    `<techcc_dataset request_id="${input.requestId}">`,
    JSON.stringify(input.dataset, null, 2),
    "</techcc_dataset>",
    "下面是已经过本地协议转换和哈希计算的 PageSpec.dataset。生成结果时必须逐字段原样复制，不要从原始数据集重新推导：",
    "<techcc_page_spec_dataset>",
    JSON.stringify(pageSpecDataset, null, 2),
    "</techcc_page_spec_dataset>",
    "下面是宿主生成并已通过本地 Zod 校验的完整初始 PageSpec。首次生成时必须原样输出这份 JSON，只允许根据已确认配置调整 title 和 description；不得改写 queries、layout、components、actions、safety 或 project：",
    "<techcc_page_spec_template>",
    JSON.stringify(pageSpecTemplate, null, 2),
    "</techcc_page_spec_template>",
    `目标后台是 ${target.backendProjectId}，入口地址是 ${previewOrigin(target.testEndpoint)}（接口基址 ${target.testEndpoint}）。先用 browser_open_page 打开这个现有后台。`,
    `<techcc_backend_demo_agent_prompt>\n${agentPrompt}\n</techcc_backend_demo_agent_prompt>`,
    installed.warning
      ? `Backend Demo 远端运行时暂不可用：${installed.warning}。仍须输出 PageSpec；如果 BackendDemoCard 打开失败，应报告注入阻塞，禁止改用独立页面。`
      : "",
    `严格按 Backend Demo 协议输出完整 <techcc_page_spec request_id="${input.requestId}">。request_id 必须原样复制当前 <techcc_dataset> 的 request_id，不得省略、改写或生成新 ID。让聊天中的 BackendDemoCard 调用 backend-demo-control:open，在右侧 BrowserView 的现有后台中完成注入。不要直接写业务源码，不要重复询问已确认的数据集、字段、页面类型、排序或操作。禁止手写独立 HTML、禁止新建静态站点、禁止启动替代性预览端口；不得用脱离现有后台的页面冒充注入结果。`,
  ].join("\n");
}
