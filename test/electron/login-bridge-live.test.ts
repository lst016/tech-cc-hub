import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// ---------------------------------------------------------------------------
// 可选的真实 Electron bridge 连通性测试。
// 仅当 dev/主进程正在运行且已写入 bridge-location.json 时才执行：
//   验证 扩展 -> native host -> Electron LoginStateBridge 的握手管道。
// 不发送任何 cookie 数据，只发 hello 并期望 auth.ok 回流。
// ---------------------------------------------------------------------------

function chromeFrame(payload: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

function collectFrames(child: ChildProcess, timeoutMs = 8000): Promise<unknown[]> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const frames: unknown[] = [];
    const timer = setTimeout(() => reject(new Error('bridge response timeout')), timeoutMs);
    child.stdout?.on('data', (c) => {
      chunks.push(c);
      const joined = Buffer.concat(chunks);
      let offset = 0;
      while (offset + 4 <= joined.length) {
        const len = joined.readUInt32LE(offset);
        if (offset + 4 + len > joined.length) break;
        frames.push(JSON.parse(joined.subarray(offset + 4, offset + 4 + len).toString('utf8')));
        offset += 4 + len;
      }
      if (frames.some((f) => (f as { type?: string })?.type === 'auth.ok')) {
        clearTimeout(timer);
        resolve(frames);
      }
    });
    child.on('error', reject);
  });
}

test('native host 与运行中的 Electron LoginStateBridge 完成握手（需 dev 已启动）', (t) => {
  const locationPath = join('extensions', 'login-state-assistant', 'bridge', 'bridge-location.json');
  if (!existsSync(locationPath)) {
    t.skip('bridge-location.json 不存在：dev/主进程未启动，跳过');
    return;
  }
  const location = JSON.parse(readFileSync(locationPath, 'utf8'));
  assert.ok(location.port > 0, 'bridge location should contain a port');

  const hostScript = join('extensions', 'login-state-assistant', 'bridge', 'login-bridge-host.cjs');
  const child = spawn(process.execPath, [hostScript], {
    env: { ...process.env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => {
    child.stdin?.end();
    setTimeout(() => { try { child.kill(); } catch { /* ignore */ } }, 200);
  });

  const framesPromise = collectFrames(child);
  child.stdin?.write(chromeFrame({ type: 'hello', version: '0.1.0' }));

  return framesPromise.then((frames) => {
    const authOk = frames.find((f) => (f as { type?: string })?.type === 'auth.ok');
    assert.ok(authOk, 'bridge should respond auth.ok to hello');
  });
});
