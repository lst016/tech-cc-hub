#!/usr/bin/env node
// 以远程调试模式重启 Chrome（供 reload-login-extension.mjs 使用）
//
// 说明：Chrome 单实例，必须先完全退出再带 --remote-debugging-port 启动，
// 否则参数被忽略。此脚本会先 kill 现有 chrome.exe 再重新启动。
//
// 用法：node scripts/restart-chrome-debug.mjs
import { execSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";

const CHROME_CANDIDATES = [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  `${process.env.LOCALAPPDATA || ""}\\Google\\Chrome\\Application\\chrome.exe`,
];

const PORT = process.env.CHROME_DEBUG_PORT || "9222";

function findChrome() {
  return CHROME_CANDIDATES.find((p) => existsSync(p));
}

function killChrome() {
  try {
    execSync("taskkill //IM chrome.exe //F //T", { stdio: "ignore" });
    console.log("[restart-chrome] 已退出现有 Chrome");
  } catch {
    // 没有 Chrome 在跑，忽略
    console.log("[restart-chrome] 没有检测到运行中的 Chrome");
  }
}

function startChrome(chromePath) {
  // 用独立 profile + --load-extension 加载 tech-cc-hub 扩展。
  // 独立 profile 确保 --remote-debugging-port 生效（默认 profile 会被单实例拦截）；
  // --load-extension 显式加载扩展目录，ID 由 manifest key 派生（固定）。
  const extensionDir = new URL("../extensions/login-state-assistant", import.meta.url).pathname
    .replace(/^\/([A-Za-z]:)/, "$1").replace(/\//g, "\\");
  const profileDir = `${process.env.TEMP || "C:\\Temp"}\\chrome-debug-profile`;
  const args = [
    `--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profileDir}`,
    `--load-extension=${extensionDir}`,
  ];
  console.log(`[restart-chrome] 启动 Chrome @ ${PORT}`);
  console.log(`[restart-chrome] 加载扩展: ${extensionDir}`);
  const child = spawn(chromePath, args, {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}

const chrome = findChrome();
if (!chrome) {
  console.error("[restart-chrome] 未找到 Chrome，请手动确认安装路径");
  process.exit(1);
}

killChrome();
// 等 Chrome 完全退出
setTimeout(() => startChrome(chrome), 1500);
console.log("[restart-chrome] 完成，等待 Chrome 启动…");
