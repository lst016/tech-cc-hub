import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

type Listener = (...args: unknown[]) => void;

function createEvent() {
  const listeners: Listener[] = [];
  return {
    addListener(listener: Listener) {
      listeners.push(listener);
    },
    emit(...args: unknown[]) {
      for (const listener of listeners) listener(...args);
    },
  };
}

test('extension keeps a durable reconnect alarm while the native bridge is disconnected', async () => {
  const manifest = JSON.parse(
    readFileSync('extensions/login-state-assistant/manifest.json', 'utf8'),
  ) as { permissions?: string[] };
  assert.ok(manifest.permissions?.includes('alarms'), 'manifest should request the alarms permission');

  const alarmEvent = createEvent();
  const runtimeMessageEvent = createEvent();
  const runtimeStartupEvent = createEvent();
  const tabUpdatedEvent = createEvent();
  const tabActivatedEvent = createEvent();
  const tabCreatedEvent = createEvent();
  const cookieChangedEvent = createEvent();
  const activeAlarms = new Set<string>();
  let storedAuthorizedDomains = ['example.com'];
  const ports: Array<{
    onMessage: ReturnType<typeof createEvent>;
    onDisconnect: ReturnType<typeof createEvent>;
    postMessage: (message: unknown) => void;
    postedMessages: unknown[];
  }> = [];
  const scheduledTimers: Listener[] = [];
  let connectCalls = 0;

  const chromeMock = {
    storage: {
      local: {
        get: async () => ({ authorizedDomains: storedAuthorizedDomains }),
        set: async (value: { authorizedDomains?: string[] }) => {
          if (Array.isArray(value.authorizedDomains)) {
            storedAuthorizedDomains = [...value.authorizedDomains];
          }
        },
      },
    },
    runtime: {
      id: 'dklbacnjedjnefologlkbbppaggodjmi',
      onMessage: runtimeMessageEvent,
      onStartup: runtimeStartupEvent,
      connectNative: () => {
        connectCalls += 1;
        const postedMessages: unknown[] = [];
        const port = {
          onMessage: createEvent(),
          onDisconnect: createEvent(),
          postMessage: (message: unknown) => {
            postedMessages.push(message);
          },
          postedMessages,
        };
        ports.push(port);
        return port;
      },
    },
    alarms: {
      get: async (name: string) => activeAlarms.has(name) ? { name } : undefined,
      create: async (name: string) => {
        activeAlarms.add(name);
      },
      clear: async (name: string) => activeAlarms.delete(name),
      onAlarm: alarmEvent,
    },
    tabs: {
      query: async () => [],
      get: async () => ({}),
      onUpdated: tabUpdatedEvent,
      onActivated: tabActivatedEvent,
      onCreated: tabCreatedEvent,
    },
    cookies: {
      getAll: async () => [],
      onChanged: cookieChangedEvent,
    },
    scripting: {
      executeScript: async () => [],
    },
  };

  const source = readFileSync('extensions/login-state-assistant/service-worker.js', 'utf8');
  vm.runInNewContext(source, {
    chrome: chromeMock,
    URL,
    console,
    Map,
    Promise,
    Date,
    setTimeout: (listener: Listener) => {
      scheduledTimers.push(listener);
      return scheduledTimers.length;
    },
    clearTimeout: () => undefined,
  });
  await new Promise<void>((resolve) => setImmediate(resolve));

  assert.equal(connectCalls, 1, 'worker startup should attempt an immediate native connection');
  assert.ok(activeAlarms.size > 0, 'startup should arm a reconnect wakeup until the bridge authenticates');
  assert.deepEqual(
    (ports[0]?.postedMessages[0] as { authorizedDomains?: string[] })?.authorizedDomains,
    ['example.com'],
    'hello should restore the extension authorization list to the desktop bridge',
  );

  ports[0]?.onDisconnect.emit();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const callsBeforeAlarm = connectCalls;
  const reconnectAlarm = [...activeAlarms][0];
  assert.ok(reconnectAlarm, 'disconnect should keep the reconnect alarm armed');

  alarmEvent.emit({ name: reconnectAlarm });
  assert.equal(connectCalls, callsBeforeAlarm + 1, 'alarm wakeup should retry the native connection');

  ports.at(-1)?.onMessage.emit({ type: 'auth.ok' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(activeAlarms.size, 0, 'authenticated connection should clear the reconnect alarm');
  assert.ok(
    ports.at(-1)?.postedMessages.some((message) => (
      (message as { type?: string; domain?: string }).type === 'login.snapshot'
      && (message as { domain?: string }).domain === 'example.com'
    )),
    'authenticated connection should immediately capture already-authorized domains',
  );

  ports.at(-1)?.onMessage.emit({ type: 'authorize.domain', domain: 'new-site.test' });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.ok(storedAuthorizedDomains.includes('new-site.test'), 'desktop authorization should persist in the extension');
  assert.ok(
    ports.at(-1)?.postedMessages.some((message) => (
      (message as { type?: string; domain?: string }).type === 'login.snapshot'
      && (message as { domain?: string }).domain === 'new-site.test'
    )),
    'desktop authorization should trigger an immediate snapshot for the new domain',
  );
});
