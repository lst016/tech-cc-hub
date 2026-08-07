import { execFile } from "child_process";
import { promisify } from "util";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "fs";
import { basename, join } from "path";

const execFileAsync = promisify(execFile);

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

export const LOGIN_BRIDGE_HOST_NAME = "com.techcchub.loginbridge";
export const LOGIN_BRIDGE_EXTENSION_ID = "dklbacnjedjnefologlkbbppaggodjmi";

// Windows native messaging host 注册表路径（HKCU，免管理员）
const WINDOWS_NATIVE_HOST_REG_PATH =
  "HKEY_CURRENT_USER\\Software\\Google\\Chrome\\NativeMessagingHosts\\" + LOGIN_BRIDGE_HOST_NAME;

// macOS / Linux 的 native messaging host manifest 目录
const MAC_HOST_MANIFEST_DIR =
  join(process.env.HOME ?? "", "Library", "Application Support", "Google", "Chrome", "NativeMessagingHosts");
const LINUX_HOST_MANIFEST_DIR =
  join(process.env.HOME ?? "", ".config", "google-chrome", "NativeMessagingHosts");

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type RegisterNativeHostResult = {
  ok: boolean;
  platform: NodeJS.Platform;
  hostName: string;
  manifestPath?: string;
  registryPath?: string;
  error?: string;
};

// ---------------------------------------------------------------------------
// 实现
// ---------------------------------------------------------------------------

/**
 * 生成 native messaging host manifest JSON。
 * @param hostScriptPath host 脚本绝对路径（login-bridge-host.cjs）
 */
export function buildNativeHostManifest(hostScriptPath: string): string {
  return JSON.stringify(
    {
      name: LOGIN_BRIDGE_HOST_NAME,
      description: "tech-cc-hub 登录态助手 native messaging bridge",
      path: hostScriptPath,
      type: "stdio",
      allowed_origins: [`chrome-extension://${LOGIN_BRIDGE_EXTENSION_ID}/`],
    },
    null,
    2,
  );
}

/**
 * 注册 native messaging host。
 *
 * @param hostScriptPath host 脚本绝对路径（dev 用 extensions/.../bridge/login-bridge-host.cjs）
 * @param manifestDir    host manifest 写入目录（打包用 process.resourcesPath）
 */
export async function registerNativeHost(
  hostScriptPath: string,
): Promise<RegisterNativeHostResult> {
  const platform = process.platform as NodeJS.Platform;

  if (!existsSync(hostScriptPath)) {
    return { ok: false, platform, hostName: LOGIN_BRIDGE_HOST_NAME, error: `host script not found: ${hostScriptPath}` };
  }

  try {
    if (platform === "win32") {
      return await registerWindowsNativeHost(hostScriptPath);
    }
    if (platform === "darwin") {
      return await registerPosixNativeHost(hostScriptPath, MAC_HOST_MANIFEST_DIR);
    }
    if (platform === "linux") {
      return await registerPosixNativeHost(hostScriptPath, LINUX_HOST_MANIFEST_DIR);
    }
    return { ok: false, platform, hostName: LOGIN_BRIDGE_HOST_NAME, error: `unsupported platform: ${platform}` };
  } catch (err) {
    return {
      ok: false,
      platform,
      hostName: LOGIN_BRIDGE_HOST_NAME,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function registerWindowsNativeHost(hostScriptPath: string): Promise<RegisterNativeHostResult> {
  // Windows 注册表指向一个 .cmd 包装（因为 registry path 不能带参数）。
  // 用系统 node 运行 host 脚本（纯 Node：net/fs/path，无需 Electron API），
  // 避免依赖 electron 二进制的 execPath（打包构建时 execPath 是构建环境路径，运行时不可用）。
  const cmdPath = hostScriptPath.replace(/\.cjs$/i, ".cmd");
  writeFileSync(
    cmdPath,
    `@echo off\r\nnode "%~dp0${basename(hostScriptPath)}"\r\n`,
    { encoding: "utf8" },
  );

  const manifestPath = hostScriptPath.replace(/\.cjs$/i, ".host-manifest.json");
  writeFileSync(manifestPath, buildNativeHostManifest(cmdPath), { encoding: "utf8" });

  // 写入 HKCU 注册表：默认值指向 manifest 路径
  await execFileAsync("reg", ["add", WINDOWS_NATIVE_HOST_REG_PATH, "/ve", "/t", "REG_SZ", "/d", manifestPath, "/f"], {
    windowsHide: true,
    timeout: 15000,
  });

  return {
    ok: true,
    platform: "win32",
    hostName: LOGIN_BRIDGE_HOST_NAME,
    manifestPath,
    registryPath: WINDOWS_NATIVE_HOST_REG_PATH,
  };
}

function quotePosixShellArgument(value: string): string {
  return `'${value.replace(/'/g, "'\"'\"'")}'`;
}

export function buildPosixNativeHostLauncher(
  hostScriptPath: string,
  executablePath = process.execPath,
): string {
  return [
    "#!/bin/sh",
    "export ELECTRON_RUN_AS_NODE=1",
    `exec ${quotePosixShellArgument(executablePath)} ${quotePosixShellArgument(hostScriptPath)}`,
    "",
  ].join("\n");
}

async function registerPosixNativeHost(
  hostScriptPath: string,
  manifestDir: string,
): Promise<RegisterNativeHostResult> {
  // Chrome on macOS/Linux launches the manifest path directly. A .cjs file is
  // not executable by itself, so create a shell launcher that runs it through
  // the bundled Electron binary in Node compatibility mode.
  const launcherPath = hostScriptPath.replace(/\.cjs$/i, ".sh");
  writeFileSync(launcherPath, buildPosixNativeHostLauncher(hostScriptPath), { encoding: "utf8", mode: 0o755 });
  chmodSync(launcherPath, 0o755);

  mkdirSync(manifestDir, { recursive: true });
  const manifestPath = join(manifestDir, LOGIN_BRIDGE_HOST_NAME + ".json");
  writeFileSync(manifestPath, buildNativeHostManifest(launcherPath), { encoding: "utf8" });
  return {
    ok: true,
    platform: process.platform as NodeJS.Platform,
    hostName: LOGIN_BRIDGE_HOST_NAME,
    manifestPath,
  };
}
