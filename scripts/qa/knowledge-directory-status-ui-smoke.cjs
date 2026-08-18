const { chromium, expect } = require("@playwright/test");
const { existsSync, mkdirSync } = require("node:fs");
const path = require("node:path");

const repoRoot = path.resolve(__dirname, "..", "..");
const artifactDir = path.join(repoRoot, ".omx", "artifacts");
const previewUrl =
  process.env.KNOWLEDGE_UI_QA_URL ||
  "http://localhost:4183/?__tech_cc_hub_browser_preview=1";

const findBrowserExecutable = () =>
  [
    process.env.CHROME_PATH,
    process.env.EDGE_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  ]
    .filter(Boolean)
    .find((candidate) => existsSync(candidate));

async function main() {
  mkdirSync(artifactDir, { recursive: true });
  const executablePath = findBrowserExecutable();
  const browser = await chromium.launch({
    headless: true,
    ...(executablePath ? { executablePath } : {}),
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    await page.goto(previewUrl, {
      waitUntil: "domcontentloaded",
      timeout: 20_000,
    });
    await page.waitForFunction(() => Boolean(window.electron?.invoke), null, {
      timeout: 10_000,
    });
    await page.evaluate(() => {
      const originalElectron = window.electron;
      const originalInvoke = originalElectron.invoke.bind(originalElectron);
      let itemReads = 0;
      let baseName = "项目知识库";
      let failedRetryCompleted = false;
      const buildBase = () => ({
        id: "qa-base",
        name: baseName,
        itemCount: 1,
        updatedAt: new Date().toISOString(),
        embeddingModelId: "qa-profile::Qwen3-Embedding-8B",
        rerankModelId: null,
        fileProcessorId: null,
        chunkStrategy: "structured",
        chunkSeparator: "\\n\\n",
        chunkSize: 1024,
        chunkOverlap: 200,
        threshold: 0,
        documentCount: 6,
      });
      const invoke = async (channel, ...args) => {
        if (channel === "knowledge-base:list") return [buildBase()];
        if (channel === "knowledge-base:update") {
          baseName = args[0]?.patch?.name || baseName;
          return buildBase();
        }
        if (channel === "knowledge-base:items") {
          itemReads += 1;
          return [
            {
              id: "qa-directory",
              name: "Obsidian Vault",
              type: "directory",
              status: itemReads < 2 ? "processing" : "completed",
              error: null,
              createdAt: new Date().toISOString(),
            },
          ];
        }
        if (channel === "knowledge-base:directory-items") {
          const browsePath = args[0]?.browsePath || "";
          if (!browsePath)
            return [
              {
                id: "qa-directory::产品资料",
                name: "产品资料",
                type: "directory",
                status: failedRetryCompleted ? "completed" : "failed",
                error: failedRetryCompleted ? null : "1 个文件处理失败",
                createdAt: new Date().toISOString(),
                browsePath: "产品资料",
                virtual: true,
              },
              {
                id: "qa-root-file",
                name: "欢迎.md",
                type: "file",
                status: "completed",
                error: null,
                createdAt: new Date().toISOString(),
                browsePath: "欢迎.md",
                virtual: false,
              },
            ];
          return [
            {
              id: "qa-nested-file",
              name: "产品说明.md",
              type: "file",
              status: failedRetryCompleted ? "completed" : "failed",
              error: failedRetryCompleted ? null : "向量模型请求失败",
              createdAt: new Date().toISOString(),
              browsePath: "产品资料/产品说明.md",
              virtual: false,
            },
          ];
        }
        if (channel === "knowledge-base:item-preview")
          return {
            id: "qa-nested-file",
            name: "产品说明.md",
            content: "# 产品说明\n\n这是知识文件的详细内容。",
            language: "markdown",
          };
        if (channel === "knowledge-base:item-chunks")
          return [
            {
              id: "qa-chunk-1",
              index: 0,
              content: "这是知识文件的第一个索引片段。",
            },
            {
              id: "qa-chunk-2",
              index: 1,
              content: "这是知识文件的第二个索引片段。",
            },
          ];
        if (channel === "knowledge-base:reindex-item")
          return {
            id: "qa-nested-file",
            name: "产品说明.md",
            type: "file",
            status: "completed",
            error: null,
            createdAt: new Date().toISOString(),
          };
        if (channel === "knowledge-base:reindex-failed") {
          failedRetryCompleted = true;
          return { total: 1, succeeded: 1, failed: 0, errors: [] };
        }
        if (channel === "knowledge-base:search")
          return [
            {
              itemId: "qa-nested-file",
              name: "产品说明.md",
              text: "这是召回测试返回的知识片段。",
              score: 0.873245,
            },
          ];
        return originalInvoke(channel, ...args);
      };
      window.electron = new Proxy(originalElectron, {
        get: (target, property) => {
          if (property === "invoke") return invoke;
          if (property === "getApiConfig")
            return async () => ({
              currentId: "qa-profile",
              profiles: [
                {
                  id: "qa-profile",
                  name: "QA 模型服务",
                  enabled: true,
                  models: [
                    {
                      name: "Qwen3-Embedding-8B",
                      alias: "Qwen3 Embedding 8B",
                      supportedEndpointTypes: ["embeddings"],
                    },
                    {
                      name: "Qwen3-Reranker-8B",
                      alias: "Qwen3 Reranker 8B",
                      supportedEndpointTypes: ["rerank"],
                    },
                  ],
                },
              ],
            });
          return target[property];
        },
      });
    });
    await page.getByRole("button", { name: "知识库", exact: true }).click();
    const modal = page.getByRole("dialog", { name: "知识库" });
    await expect(modal).toBeVisible();
    await expect(modal.getByText("Obsidian Vault")).toBeVisible();
    await expect(modal.getByText("处理中", { exact: true })).toBeVisible();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-directory-processing.png"),
      fullPage: true,
    });
    await expect(modal.getByText("已完成", { exact: true })).toBeVisible({
      timeout: 4_000,
    });
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-directory-completed.png"),
      fullPage: true,
    });
    await modal.getByRole("button", { name: /Obsidian Vault/ }).click();
    await expect(modal.getByText("返回上级", { exact: true })).toBeVisible();
    await expect(modal.getByRole("button", { name: /产品资料/ })).toBeVisible();
    await expect(modal.getByText("欢迎.md", { exact: true })).toBeVisible();
    await modal.getByRole("button", { name: /产品资料/ }).click();
    await expect(modal.getByText("产品说明.md", { exact: true })).toBeVisible();
    await expect(
      modal.getByRole("button", { name: "一键重试失败索引" }),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-retry-failed-button.png"),
      fullPage: true,
    });
    await modal
      .getByRole("button", { name: "一键重试失败索引" })
      .click();
    await expect(modal.getByText("已重试 1 项", { exact: true })).toBeVisible();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-retry-failed-indexes.png"),
      fullPage: true,
    });
    await modal.getByRole("button", { name: /^选择 产品说明\.md / }).click();
    await expect(
      modal.getByRole("heading", { name: "产品说明" }),
    ).toBeVisible();
    await expect(
      modal.getByText("这是知识文件的详细内容。", { exact: true }),
    ).toBeVisible();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-file-preview.png"),
      fullPage: true,
    });
    await modal.getByRole("button", { name: "返回数据源" }).click();
    await expect(modal.getByText("产品说明.md", { exact: true })).toBeVisible();
    await modal
      .getByRole("button", { name: "更多操作 产品说明.md", exact: true })
      .click();
    await expect(
      modal.getByRole("menuitem", { name: "预览原文" }),
    ).toBeVisible();
    await expect(
      modal.getByRole("menuitem", { name: "查看 Chunks" }),
    ).toBeVisible();
    await expect(
      modal.getByRole("menuitem", { name: "重新索引" }),
    ).toBeVisible();
    await expect(modal.getByRole("menuitem", { name: "删除" })).toBeVisible();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-row-actions-menu.png"),
      fullPage: true,
    });
    await modal.getByRole("menuitem", { name: "查看 Chunks" }).click();
    await expect(
      modal.getByText("这是知识文件的第一个索引片段。", { exact: true }),
    ).toBeVisible();
    await expect(modal.getByText("2 个 Chunks", { exact: true })).toBeVisible();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-chunks-preview.png"),
      fullPage: true,
    });
    await modal.getByRole("button", { name: "返回数据源" }).click();
    await modal
      .getByRole("button", { name: "更多操作 产品说明.md", exact: true })
      .click();
    await modal.getByRole("menuitem", { name: "重新索引" }).click();
    await expect(modal.getByText("产品说明.md", { exact: true })).toBeVisible();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-directory-drilldown.png"),
      fullPage: true,
    });
    await modal.getByText("返回上级", { exact: true }).click();
    await expect(modal.getByRole("button", { name: /产品资料/ })).toBeVisible();
    await modal.getByText("返回上级", { exact: true }).click();
    await expect(
      modal.getByRole("button", { name: /Obsidian Vault/ }),
    ).toBeVisible();
    await modal.getByRole("button", { name: "修改知识库名称" }).click();
    const nameInput = modal.getByRole("textbox", { name: "知识库名称" });
    await expect(nameInput).toBeFocused();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-base-name-editing.png"),
      fullPage: true,
    });
    await nameInput.fill("研发资料库");
    await nameInput.press("Enter");
    await expect(
      modal.getByRole("button", { name: "修改知识库名称" }),
    ).toHaveText("研发资料库");
    await expect(modal.getByText("研发资料库", { exact: true })).toHaveCount(2);
    await modal.getByRole("button", { name: "修改知识库名称" }).click();
    await modal.getByRole("textbox", { name: "知识库名称" }).fill("不应保存");
    await modal.getByRole("textbox", { name: "知识库名称" }).press("Escape");
    await expect(
      modal.getByRole("button", { name: "修改知识库名称" }),
    ).toHaveText("研发资料库");
    await modal.getByRole("button", { name: "知识库设置" }).click();
    const ragDialog = page.getByRole("dialog", { name: "知识库设置" });
    await expect(ragDialog).toBeVisible();
    await expect(
      ragDialog.getByText("文档处理", { exact: true }),
    ).toBeVisible();
    await expect(
      ragDialog.getByText("嵌入模型", { exact: true }).first(),
    ).toBeVisible();
    await expect(
      ragDialog.getByText("重排模型", { exact: true }).first(),
    ).toBeVisible();
    await expect(ragDialog.getByText("Top K", { exact: true })).toBeVisible();
    await expect(
      ragDialog.getByText("高级设置", { exact: true }),
    ).toBeVisible();
    await ragDialog.getByRole("button", { name: "文档处理" }).click();
    await expect(
      ragDialog.getByRole("option", { name: "本地文档解析" }),
    ).toBeVisible();
    await ragDialog.getByRole("option", { name: "本地文档解析" }).click();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-rag-config-panel.png"),
      fullPage: true,
    });
    await ragDialog.getByRole("button", { name: "高级设置" }).click();
    await expect(
      ragDialog.getByText("智能分块", { exact: true }),
    ).toBeVisible();
    await ragDialog.getByRole("button", { name: "关闭知识库设置" }).click();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-base-renamed.png"),
      fullPage: true,
    });
    await modal.getByRole("button", { name: "召回测试" }).click();
    await modal
      .getByRole("textbox", { name: "输入问题测试召回效果" })
      .fill("产品说明");
    await modal.getByRole("button", { name: "测试", exact: true }).click();
    await expect(
      modal.getByText("这是召回测试返回的知识片段。", { exact: true }),
    ).toBeVisible();
    await expect(modal.getByText("Score 0.8732", { exact: true })).toBeVisible();
    await page.screenshot({
      path: path.join(artifactDir, "knowledge-recall-score.png"),
      fullPage: true,
    });
    console.log("KNOWLEDGE_DIRECTORY_STATUS_UI_SMOKE_OK");
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
