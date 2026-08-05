// tech-cc-hub 登录态 native messaging host
// 由 Chrome 启动（nativeMessaging 注册的 stdio 进程），桥接扩展与 Electron 主进程。
//
// 协议：
//   Chrome <-> host : 4-byte LE length + JSON 消息（Chrome native messaging 标准）
//   host <-> Electron: 127.0.0.1:<port> TCP，JSON 行（\n 分隔），首条为握手 token
//
// 读取 Electron 的监听地址：resources 下 bridge-location.json（主进程启动时写入）。

const net = require("net");
const fs = require("fs");
const path = require("path");

const LOCATION_FILE = process.env.TECH_CC_HUB_BRIDGE_LOCATION || findDefaultLocationFile();

function findDefaultLocationFile() {
  // Packaged layout: userData/login-bridge/bridge/login-bridge-host.cjs.
  // The main process writes the live endpoint one level above the host script.
  // Prefer it so a stale adjacent dev file left by an older package cannot
  // shadow the current port and token.
  const packaged = path.join(__dirname, "..", "bridge-location.json");
  if (fs.existsSync(packaged)) return packaged;

  // 开发环境：extensions/login-state-assistant/bridge/bridge-location.json
  const dev = path.join(__dirname, "bridge-location.json");
  if (fs.existsSync(dev)) return dev;
  // 打包环境：主进程写 userData/login-bridge/bridge-location.json
  // Windows: %APPDATA%\tech-cc-hub\login-bridge\bridge-location.json
  // macOS:   ~/Library/Application Support/tech-cc-hub/login-bridge/bridge-location.json
  // Linux:   ~/.config/tech-cc-hub/login-bridge/bridge-location.json
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || "", "AppData", "Roaming");
    return path.join(appData, "tech-cc-hub", "login-bridge", "bridge-location.json");
  }
  if (process.platform === "darwin") {
    const home = process.env.HOME || "";
    return path.join(home, "Library", "Application Support", "tech-cc-hub", "login-bridge", "bridge-location.json");
  }
  const home = process.env.HOME || "";
  return path.join(home, ".config", "tech-cc-hub", "login-bridge", "bridge-location.json");
}

function readLocation() {
  try {
    const raw = fs.readFileSync(LOCATION_FILE, "utf8");
    const data = JSON.parse(raw);
    return { port: data.port, token: data.token };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Chrome native messaging 帧解析（stdin 读取）
// ---------------------------------------------------------------------------

const chromeFrames = [];
let chromeBuffer = Buffer.alloc(0);

function onChromeData(chunk) {
  chromeBuffer = Buffer.concat([chromeBuffer, chunk]);
  while (chromeBuffer.length >= 4) {
    const len = chromeBuffer.readUInt32LE(0);
    if (chromeBuffer.length < 4 + len) break;
    const payload = chromeBuffer.subarray(4, 4 + len).toString("utf8");
    chromeBuffer = chromeBuffer.subarray(4 + len);
    try {
      chromeFrames.push(JSON.parse(payload));
    } catch {
      // ignore malformed frame
    }
  }
  flushChromeFrames();
}

function flushChromeFrames() {
  if (!socket || !socket.writable) return;
  while (chromeFrames.length) {
    const msg = chromeFrames.shift();
    try {
      socket.write(JSON.stringify(msg) + "\n");
    } catch {
      return;
    }
  }
}

// ---------------------------------------------------------------------------
// Electron 主进程 TCP 连接
// ---------------------------------------------------------------------------

let socket = null;
let handshakeSent = false;
let hostBuffer = Buffer.alloc(0);
let hostLines = [];

function connectToElectron() {
  const location = readLocation();
  if (!location) {
    // Electron 未启动，稍后重试
    process.exitCode = 1;
    return;
  }
  const client = net.connect({ host: "127.0.0.1", port: location.port }, () => {
    socket = client;
    // 首条发送握手 token
    socket.write(JSON.stringify({ type: "auth", token: location.token }) + "\n");
    handshakeSent = true;
    flushChromeFrames();
  });
  client.on("data", (chunk) => {
    hostBuffer = Buffer.concat([hostBuffer, chunk]);
    let idx;
    while ((idx = hostBuffer.indexOf(0x0a)) !== -1) {
      const line = hostBuffer.subarray(0, idx).toString("utf8");
      hostBuffer = hostBuffer.subarray(idx + 1);
      if (line) hostLines.push(line);
    }
    flushHostLines();
  });
  client.on("error", () => {
    socket = null;
  });
  client.on("close", () => {
    socket = null;
    process.exit(0);
  });
}

function flushHostLines() {
  while (hostLines.length) {
    const line = hostLines.shift();
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      continue;
    }
    // 写入 stdout：4-byte LE length + JSON
    const payload = Buffer.from(JSON.stringify(msg), "utf8");
    const header = Buffer.alloc(4);
    header.writeUInt32LE(payload.length, 0);
    process.stdout.write(Buffer.concat([header, payload]));
  }
}

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------

process.stdin.on("data", onChromeData);
process.stdin.on("end", () => {
  process.exit(0);
});

connectToElectron();
