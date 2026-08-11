import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync("src/ui/App.tsx", "utf8");

test("the empty-chat illustration respects Vite's relative production base path", () => {
  assert.match(source, /src=\{`\$\{import\.meta\.env\.BASE_URL\}chat-start-robot\.png`\}/);
  assert.doesNotMatch(source, /src="\/chat-start-robot\.png"/);
});
