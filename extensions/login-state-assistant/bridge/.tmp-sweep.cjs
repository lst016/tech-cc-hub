// 全量枚举 + 拉取统计：list.domains 后逐个 pull，统计实际能拉到多少数据
const net = require("net");
const fs = require("fs");
const loc = JSON.parse(fs.readFileSync("extensions/login-state-assistant/bridge/bridge-location.json", "utf8"));
console.log("bridge at " + loc.port + "\n");

const sock = net.connect(loc.port, "127.0.0.1", () => {
  sock.write(JSON.stringify({ type: "auth", token: loc.token }) + "\n");
});

let buf = "";
let phase = "auth";
let listed = [];
let pullIdx = 0;
const MAX_PULL = 20; // 最多拉前 20 个域（避免超时）
let summary = { total: 0, cookies: 0, lsTabs: 0, bytes: 0, ok: 0, fail: 0 };
const t0 = Date.now();

function nextPull() {
  if (pullIdx >= Math.min(listed.length, MAX_PULL)) {
    finish();
    return;
  }
  const d = listed[pullIdx];
  pullIdx += 1;
  sock.write(JSON.stringify({ type: "pull.request", requestId: "p-" + pullIdx, domains: [d.domain] }) + "\n");
}

function finish() {
  const ms = Date.now() - t0;
  console.log("\n=== 汇总（耗时 " + ms + "ms）===");
  console.log("枚举到域总数:", listed.length);
  console.log("尝试拉取:", pullIdx, "成功:", summary.ok, "失败:", summary.fail);
  console.log("cookie 总数:", summary.cookies);
  console.log("localStorage tab 总数:", summary.lsTabs);
  console.log("JSON 总字节:", summary.bytes, "(" + (summary.bytes / 1024).toFixed(1) + " KB)");
  sock.destroy();
  process.exit(0);
}

sock.on("data", (d) => {
  buf += d.toString();
  const lines = buf.split("\n").filter(Boolean);
  buf = "";
  for (const line of lines) {
    let msg; try { msg = JSON.parse(line); } catch { continue; }
    if (msg.type === "auth.ok" && phase === "auth") {
      phase = "list";
      sock.write(JSON.stringify({ type: "list.domains", requestId: "list-1" }) + "\n");
    } else if (msg.type === "list.result" && phase === "list") {
      listed = msg.domains || [];
      console.log("=== 枚举到 " + listed.length + " 个有 cookie 的域 ===");
      listed.slice(0, MAX_PULL).forEach((d, i) => {
        console.log(`  ${i + 1}. ${d.domain}\t${d.count}c${d.session ? " (" + d.session + " session)" : ""}`);
      });
      if (listed.length > MAX_PULL) console.log(`  ... 共 ${listed.length} 个（将拉取前 ${MAX_PULL} 个）`);
      phase = "pull";
      nextPull();
    } else if (msg.type === "pull.result" && phase === "pull") {
      const snaps = msg.domains || [];
      const s = snaps[0];
      if (s) {
        summary.ok += 1;
        const c = (s.cookies || []).length;
        const ls = (s.localStorage || []).length;
        const bytes = Buffer.byteLength(JSON.stringify(s));
        summary.cookies += c;
        summary.lsTabs += ls;
        summary.bytes += bytes;
        console.log(`  [${s.domain}] cookies=${c} lsTabs=${ls} ${(bytes / 1024).toFixed(1)}KB`);
      } else {
        summary.fail += 1;
        console.log(`  [${listed[pullIdx - 1]?.domain}] 空/失败`);
      }
      nextPull();
    } else if (msg.type === "list.result" && msg.error) {
      console.log("list ERROR:", msg.error);
      sock.destroy();
      process.exit(2);
    }
  }
});
sock.on("error", (e) => { console.error("ERR", e.message); process.exit(1); });
setTimeout(() => { console.error("TIMEOUT（30s）"); sock.destroy(); process.exit(3); }, 30000);
