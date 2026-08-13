import assert from "node:assert/strict";
import test from "node:test";

import { buildBackendDemoAgentPrompt } from "../../src/shared/backend-demo-agent-prompt.js";

test("Backend Demo prompt teaches the Agent how to revise a test-only PageSpec", () => {
  const prompt = buildBackendDemoAgentPrompt({
    backendProjectId: "ligu-manage",
    projectSkillContent: "# Ligu project rules\n- Reuse existing components.",
  });

  assert.match(prompt, /测试环境中的策划/);
  assert.match(prompt, /不要直接修改生产业务源码/);
  assert.match(prompt, /read-only/);
  assert.match(prompt, /local-only/);
  assert.match(prompt, /query、reset、view、export action 必须是 read-only/);
  assert.match(prompt, /<techcc_page_spec_template>/);
  assert.match(prompt, /<techcc_page_spec_dataset>/);
  assert.match(prompt, /schemaVersion=1/);
  assert.match(prompt, /runtimeProtocol="techcc\.backend-demo\.v1"/);
  assert.match(prompt, /pageType="crud" 或 "custom"/);
  assert.match(prompt, /queries、layout、components、actions、safety、createdAt、updatedAt/);
  assert.match(prompt, /revision 精确加 1/);
  assert.match(prompt, /字段名称、数组顺序、筛选控件、下拉选项和表单校验/);
  assert.match(prompt, /fieldKeys 与 fieldConfigs/);
  assert.match(prompt, /date-range 或 number-range/);
  assert.match(prompt, /data-techcc-component-id/);
  assert.match(prompt, /<techcc_page_spec>/);
  assert.match(prompt, /<techcc_project_skill>[\s\S]*Ligu project rules[\s\S]*<\/techcc_project_skill>/);
});

test("Backend Demo prompt blocks project guesses when the downloaded Skill is unavailable", () => {
  const prompt = buildBackendDemoAgentPrompt({ backendProjectId: "ligu-manage" });

  assert.match(prompt, /项目 Skill 内容暂不可用/);
  assert.match(prompt, /不要猜测项目组件、接口或字段/);
  assert.doesNotMatch(prompt, /<techcc_project_skill>/);
});
