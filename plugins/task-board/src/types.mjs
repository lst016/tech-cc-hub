export const TB_BOARD_CAPABILITIES = {
  executing: true,
  today: true,
  overdue: true,
  pending: true,
  bugWriteback: true,
  defects: false,
};

export const FEISHU_PROJECT_BOARD_CAPABILITIES = {
  executing: true,
  today: true,
  overdue: true,
  pending: false,
  bugWriteback: false,
  defects: true,
};

export const FEISHU_PROJECT_MCP_CONFIG_URL =
  "https://boke.feishu.cn/docx/ZESQdt8VgoaidPxkRJvcmW6fnig";

export const FEISHU_PROJECT_MCP_ENDPOINT_DEFAULT = "https://project.feishu.cn/mcp_server/v1";

export const TB_MCP_SSE_URL_DEFAULT = "http://tbtest.pocketcity.com/sse";

export function emptyTbSummary(message, extras = {}) {
  return {
    provider: "tb",
    capabilities: TB_BOARD_CAPABILITIES,
    authed: false,
    success: false,
    message,
    executing: [],
    today: [],
    overdue: [],
    defects: [],
    pending: [],
    ...extras,
  };
}

export function emptyFeishuSummary(extras = {}) {
  return {
    provider: "feishu-project",
    capabilities: FEISHU_PROJECT_BOARD_CAPABILITIES,
    authed: false,
    success: false,
    executing: [],
    today: [],
    overdue: [],
    defects: [],
    pending: [],
    ...extras,
  };
}
