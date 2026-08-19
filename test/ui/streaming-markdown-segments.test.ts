import assert from "node:assert/strict";
import test from "node:test";
import { splitStreamingMarkdown } from "../../src/ui/utils/streaming-markdown-segments.ts";

test("keeps loose lists in the pending segment until the response finishes", () => {
  const source = "1. 第一项\n\n2. 第二项\n";
  assert.deepEqual(splitStreamingMarkdown(source), {
    completed: [],
    pending: source,
  });
});

test("freezes a closed fenced code block and retains later text as pending", () => {
  const source = "说明文字\n\n```ts\nconst value = 1;\n```\n\n继续输出";
  assert.deepEqual(splitStreamingMarkdown(source), {
    completed: ["说明文字\n\n```ts\nconst value = 1;\n```\n"],
    pending: "\n继续输出",
  });
});

test("does not freeze an unclosed fenced code block", () => {
  const source = "```ts\nconst value = 1;\n";
  assert.deepEqual(splitStreamingMarkdown(source), {
    completed: [],
    pending: source,
  });
});
