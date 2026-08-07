import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPosixNativeHostLauncher } from '../../src/electron/libs/login-bridge/login-bridge-register.js';
import test from 'node:test';
import { randomBytes } from 'node:crypto';

// ---------------------------------------------------------------------------
// 协议工具（与扩展 bridge 共享的 native messaging 帧格式）
// ---------------------------------------------------------------------------

function chromeFrame(payload: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

function collectStdout(child: ChildProcess, timeoutMs = 5000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => reject(new Error('stdout timeout')), timeoutMs);
    child.stdout?.on('data', (c) => {
      chunks.push(c);
      const joined = Buffer.concat(chunks);
      // 等到同时解析出 auth.ok + push.result 两帧为止
      const frames = parseChromeFrames(joined);
      if (frames.some((f) => (f as { type?: string })?.type === 'push.result')) {
        clearTimeout(timer);
        resolve(joined);
      }
    });
    child.on('error', reject);
  });
}

function parseChromeFrames(buf: Buffer): unknown[] {
  const frames: unknown[] = [];
  let offset = 0;
  while (offset + 4 <= buf.length) {
    const len = buf.readUInt32LE(offset);
    if (offset + 4 + len > buf.length) break;
    frames.push(JSON.parse(buf.subarray(offset + 4, offset + 4 + len).toString('utf8')));
    offset += 4 + len;
  }
  return frames;
}

// ---------------------------------------------------------------------------
// 测试
// ---------------------------------------------------------------------------

test('login-bridge-host 与模拟 bridge 完成握手并双向转发', async (t) => {
  const token = randomBytes(16).toString('hex');
  let receivedAuth: unknown = null;
  let receivedSnapshot: unknown = null;

  // 1. 启动模拟 bridge（等价于主进程 LoginStateBridge 的协议侧）
  const server = createServer((socket: Socket) => {
    let buffer = Buffer.alloc(0);
    socket.on('error', () => { /* host 退出时可能触发 ECONNRESET，忽略 */ });
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      let idx: number;
      while ((idx = buffer.indexOf(0x0a)) !== -1) {
        const line = buffer.subarray(0, idx).toString('utf8');
        buffer = buffer.subarray(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.type === 'auth') {
          receivedAuth = msg;
          socket.write(JSON.stringify({ type: 'auth.ok' }) + '\n');
        } else if (msg.type === 'login.snapshot') {
          receivedSnapshot = msg;
          socket.write(JSON.stringify({ type: 'push.result', ok: true, imported: msg.cookies?.length ?? 0 }) + '\n');
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object', 'bridge should listen');
  const port = (address as { port: number }).port;

  // 2. 写 location 文件
  const dir = mkdtempSync(join(tmpdir(), 'login-bridge-test-'));
  writeFileSync(join(dir, 'bridge-location.json'), JSON.stringify({ port, token }));

  // 3. spawn host 脚本（通过 env 传入 location 文件路径）
  const hostScript = join('extensions', 'login-state-assistant', 'bridge', 'login-bridge-host.cjs');
  const child = spawn(process.execPath, [hostScript], {
    env: { ...process.env, TECH_CC_HUB_BRIDGE_LOCATION: join(dir, 'bridge-location.json') },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => {
    server.close();
  });

  // 4. 从 Chrome 侧发握手后消息（通过 host stdin）
  const stdoutPromise = collectStdout(child);
  child.stdin?.write(chromeFrame({ type: 'hello', version: '0.1.0' }));
  child.stdin?.write(chromeFrame({ type: 'login.snapshot', domain: 'woo.com', cookieHeader: 'a=b; c=d', cookies: [{ name: 'a', value: 'b', domain: '.woo.com', path: '/', secure: true, httpOnly: true }] }));

  // 5. 等 host 转发到 bridge
  await new Promise<void>((resolve) => setTimeout(resolve, 800));

  // 6. host 应把 bridge 的响应转发回 stdout（Chrome 帧）：auth.ok + push.result
  const stdout = await stdoutPromise;
  const frames = parseChromeFrames(stdout);
  assert.deepEqual(frames[0], { type: 'auth.ok' });
  assert.deepEqual(frames[1], { type: 'push.result', ok: true, imported: 1 });

  // 7. 验证 bridge 收到 auth + snapshot
  assert.ok(receivedAuth, 'bridge should receive auth');
  assert.equal((receivedAuth as { token?: string }).token, token);
  assert.ok(receivedSnapshot, 'bridge should receive snapshot');
  assert.equal((receivedSnapshot as { domain?: string }).domain, 'woo.com');

  // 8. 优雅收尾：关 stdin → host exit；再关 bridge
  child.stdin?.end();
  await new Promise<void>((resolve) => setTimeout(resolve, 200));
  try {
    child.kill();
  } catch { /* ignore */ }
});

test('packaged host prefers the parent runtime location over a stale adjacent location', async (t) => {
  const token = randomBytes(16).toString('hex');
  const server = createServer((socket: Socket) => {
    let buffer = Buffer.alloc(0);
    socket.on('error', () => { /* host shutdown can reset the socket */ });
    socket.on('data', (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      const newline = buffer.indexOf(0x0a);
      if (newline === -1) return;
      const message = JSON.parse(buffer.subarray(0, newline).toString('utf8'));
      if (message.type === 'auth') {
        socket.write(JSON.stringify({ type: 'auth.ok' }) + '\n');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object', 'bridge should listen');

  const runtimeDir = mkdtempSync(join(tmpdir(), 'login-bridge-packaged-test-'));
  const bridgeDir = join(runtimeDir, 'bridge');
  mkdirSync(bridgeDir);
  const sourceHost = join('extensions', 'login-state-assistant', 'bridge', 'login-bridge-host.cjs');
  const packagedHost = join(bridgeDir, 'login-bridge-host.cjs');
  copyFileSync(sourceHost, packagedHost);
  writeFileSync(join(runtimeDir, 'bridge-location.json'), JSON.stringify({ port: address.port, token }));
  writeFileSync(join(bridgeDir, 'bridge-location.json'), JSON.stringify({ port: 1, token: 'stale' }));

  const hostEnv = { ...process.env };
  delete hostEnv.TECH_CC_HUB_BRIDGE_LOCATION;
  const child = spawn(process.execPath, [packagedHost], {
    env: hostEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => {
    child.stdin?.end();
    try {
      child.kill();
    } catch { /* ignore */ }
    server.close();
  });

  const authFrame = new Promise<unknown[]>((resolve, reject) => {
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => reject(new Error('auth.ok timeout')), 3000);
    child.stdout?.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
      const frames = parseChromeFrames(Buffer.concat(chunks));
      if (frames.some((frame) => (frame as { type?: string })?.type === 'auth.ok')) {
        clearTimeout(timer);
        resolve(frames);
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`host exited before auth.ok (code=${code ?? 'null'})`));
    });
    child.once('error', reject);
  });

  child.stdin?.write(chromeFrame({ type: 'hello', version: 'packaged-test' }));
  const frames = await authFrame;
  assert.deepEqual(frames[0], { type: 'auth.ok' });
});

test('POSIX native host launcher invokes the bundled runtime with the bridge script', () => {
  const launcher = buildPosixNativeHostLauncher(
    '/Users/example/Library/Application Support/tech-cc-hub/login-bridge/bridge/login-bridge-host.cjs',
    '/Applications/tech-cc-hub.app/Contents/MacOS/tech-cc-hub',
  );

  assert.match(launcher, /^#!\/bin\/sh\n/);
  assert.match(launcher, /ELECTRON_RUN_AS_NODE=1/);
  assert.match(launcher, /exec '.*tech-cc-hub' '.*login-bridge-host\.cjs'/);
  assert.match(
    buildPosixNativeHostLauncher("/Users/example/O'Reilly/login-bridge-host.cjs", "/Applications/O'Reilly/tech-cc-hub"),
    /exec '\/Applications\/O'"'"'Reilly\/tech-cc-hub' '\/Users\/example\/O'"'"'Reilly\/login-bridge-host\.cjs'/,
  );
});
