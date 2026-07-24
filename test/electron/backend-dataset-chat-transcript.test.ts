import assert from "node:assert/strict";
import test from "node:test";

import { BACKEND_DATASET_UI_KIND, parseDatasetConfigLaunch } from "../../src/shared/backend-config.js";
import type { StreamMessage } from "../../src/ui/types.js";
import { isProcessMessage } from "../../src/ui/utils/chat-process-message.js";

function datasetLaunchText(): string {
  return JSON.stringify({
    ui: BACKEND_DATASET_UI_KIND,
    requestId: "request-1",
    projectId: "ligu-manage",
    title: "配置 ligu-manage 后台数据集",
  });
}

test("dataset launch parser accepts SDK text-block wrappers", () => {
  const launch = parseDatasetConfigLaunch([{ type: "text", text: datasetLaunchText() }]);

  assert.equal(launch?.requestId, "request-1");
  assert.equal(launch?.projectId, "ligu-manage");
});

test("inline dataset configurators stay visible instead of folding into process history", () => {
  const message = {
    type: "user",
    message: {
      role: "user",
      content: [{
        type: "tool_result",
        tool_use_id: "tool-1",
        content: [{ type: "text", text: datasetLaunchText() }],
      }],
    },
  } as unknown as StreamMessage;

  assert.equal(isProcessMessage(message), false);
});
