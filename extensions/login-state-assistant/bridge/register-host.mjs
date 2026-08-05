// 注册 tech-cc-hub 登录态 native messaging host（Windows）
// 用法: node register-host.mjs
// 写入 HKCU 注册表，让 Chrome 能通过 connectNative("com.techcchub.loginbridge")
// 启动 bridge/login-bridge-host.cjs，进而连到 Electron 的 LoginStateBridge。
import { execFileSync } from "node:child_process";
import { writeFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOST_NAME = "com.techcchub.loginbridge";
const EXT_ID = "dklbacnjedjnefologlkbbppaggodjmi";
const HOST_SCRIPT = join(HERE, "login-bridge-host.cjs");

if (!existsSync(HOST_SCRIPT)) {
  console.error(`host script not found: ${HOST_SCRIPT}`);
  process.exit(1);
}

// 生成 .cmd 包装（ELECTRON_RUN_AS_NODE=1 让 Electron 二进制以 Node 模式跑脚本）
const cmdPath = join(HERE, "login-bridge-host.cmd");
const electronPath = join(process.execPath); // node.exe 或 electron.exe
const cmd = `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${electronPath}" "${HOST_SCRIPT}"\r\n`;
writeFileSync(cmdPath, cmd, "utf8");

// manifest
const manifest = {
  name: HOST_NAME,
  description: "tech-cc-hub 登录态助手 native messaging bridge",
  path: cmdPath,
  type: "stdio",
  allowed_origins: [`chrome-extension://${EXT_ID}/`],
};
const manifestPath = join(HERE, "login-bridge-host.manifest.json");
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), "utf8");

// 注册表
const regPath = `HKEY_CURRENT_USER\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`;
try {
  execFileSync("reg", ["add", regPath, "/ve", "/t", "REG_SZ", "/d", manifestPath, "/f"], {
    windowsHide: true,
    encoding: "utf8",
  });
  console.log("OK: registered native messaging host");
  console.log("  reg:", regPath);
  console.log("  -> ", manifestPath);
} catch (err) {
  console.error("FAILED to register registry:", err.message);
  process.exit(1);
}
