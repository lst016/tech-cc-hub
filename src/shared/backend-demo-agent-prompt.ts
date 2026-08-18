export type BackendDemoAgentPromptInput = {
  backendProjectId: string;
  projectSkillContent?: string;
};

export function buildBackendDemoAgentPrompt(input: BackendDemoAgentPromptInput): string {
  const backendProjectId = input.backendProjectId.trim();
  if (!backendProjectId) throw new Error("Backend project ID is required for the Agent prompt.");

  const projectSkill = input.projectSkillContent?.trim();
  const sections = [
    [
      "你正在为测试环境中的策划维护后台页面预览。",
      `当前后台项目是 ${backendProjectId}。`,
      "一期不要直接修改生产业务源码；根据聊天和标注修改完整 PageSpec，由测试运行时呈现页面效果。",
      "只能查询已确认 Woo 数据集；query、reset、view、export action 必须是 read-only，create、edit、delete action 必须是 local-only 页面效果。",
      "首次生成 PageSpec 时必须把 <techcc_page_spec_template> 中已经通过宿主校验的完整 JSON 作为唯一结构来源并原样输出；只允许按已确认配置调整 title 和 description，禁止自行重建或简化 queries、layout、components、actions、safety、project、dataset。",
      "生成 PageSpec 时必须把 <techcc_page_spec_dataset> 中的 JSON 原样复制到 PageSpec.dataset；<techcc_dataset> 只是原始上下文，禁止把它的外层结构直接放进 PageSpec.dataset。",
      "PageSpec 顶层契约必须完整：schemaVersion=1；project 必须包含 backendProjectId、wooMetadataProjectId、runtimeId、runtimeProtocol=\"techcc.backend-demo.v1\"；pageType=\"crud\" 或 \"custom\"；还必须包含 id、revision、title、dataset、queries、layout、components、actions、safety、createdAt、updatedAt。禁止改名、嵌套到其他字段或输出未声明字段。",
      "必须复用项目 Skill 指定的现有后台组件和页面骨架，禁止另写一套平行表格、菜单或聊天区域。",
      "CRUD 页面必须把 <techcc_page_intent> 中已确认的字段名称、数组顺序、筛选控件、下拉选项和表单校验映射到 configuration-template 的 fieldKeys 与 fieldConfigs，禁止退回 Woo 原始名称或自行重排。",
      "筛选控件为 date-range 或 number-range 时，对应 query filter 必须使用 between；其他控件按项目 Skill 的安全映射生成结构化 filter。",
      "首次生成 PageSpec 时 revision=1；后续修改保持 PageSpec id 不变、revision 精确加 1，并重新输出完整 PageSpec。",
      "标注中的 data-techcc-component-id、data-techcc-source-id、data-techcc-field-key 是修改定位依据。",
      "正文只回复策划可读的修改摘要；完整 JSON 只能放进约定的 <techcc_page_spec> 隐藏协议块。",
      "策划确认后生成开发交接方案，说明应修改的源码位置和验收标准，不要声称一期已经写入业务源码。",
    ].join("\n"),
  ];

  if (projectSkill) {
    sections.push([
      "下面是已从测试后台下载、校验并信任的项目 Skill。把它作为当前任务的项目级最高约束：",
      "<techcc_project_skill>",
      projectSkill,
      "</techcc_project_skill>",
    ].join("\n"));
  } else {
    sections.push("项目 Skill 内容暂不可用。不要猜测项目组件、接口或字段；缺少的信息必须先询问。");
  }

  return sections.join("\n\n");
}
