#!/usr/bin/env node
'use strict';

/*
 * One-shot DBM query runner that receives the live BrowserView localStorage
 * authorization value through a loopback-only POST. The token is never printed,
 * returned to the agent, or passed as a command-line argument; it is only passed
 * to the PowerShell wrapper through DBM_AUTH_TOKEN.
 */

const http = require('node:http');
const { spawn } = require('node:child_process');
const path = require('node:path');

const WRAPPER_PATH_PS1 = path.join(__dirname, 'run_dbm_query_and_format.ps1');
const WRAPPER_PATH_JS = path.join(__dirname, 'run_dbm_query_and_format.js');
const IS_WINDOWS = process.platform === 'win32';
const WRAPPER_PATH = IS_WINDOWS ? WRAPPER_PATH_PS1 : WRAPPER_PATH_JS;

function fail(stage, code, originalError, extra = {}) {
  process.stdout.write(JSON.stringify({ ok: false, stage, code, originalError, ...extra }));
  process.exit(1);
}

function parseArgs(argv) {
  const out = { outputMode: 'auto', timeoutSec: 60, pollIntervalMs: 900, port: 18765, receiveTimeoutSec: 45, allowedTables: [], allowedFields: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    const next = argv[i + 1];
    switch (key) {
      case '--sql': out.sql = next; i += 1; break;
      case '--limit': out.limit = Number(next); i += 1; break;
      case '--account-hash-id': out.accountHashId = next; i += 1; break;
      case '--project-id': out.projectId = next; i += 1; break;
      case '--db-hash-id': out.dbHashId = next; i += 1; break;
      case '--db-name': out.dbName = next; i += 1; break;
      case '--output-mode': out.outputMode = next; i += 1; break;
      case '--output-file': out.outputFile = next; i += 1; break;
      case '--timeout-sec': out.timeoutSec = Number(next); i += 1; break;
      case '--poll-interval-ms': out.pollIntervalMs = Number(next); i += 1; break;
      case '--port': out.port = Number(next); i += 1; break;
      case '--receive-timeout-sec': out.receiveTimeoutSec = Number(next); i += 1; break;
      case '--validate-auth': out.validateAuth = true; break;
      case '--allow-table': out.allowedTables.push(next); i += 1; break;
      case '--allow-field': out.allowedFields.push(next); i += 1; break;
      default: fail('args', 'unknown_arg', `Unknown argument: ${key}`);
    }
  }
  for (const required of ['sql', 'limit', 'accountHashId', 'projectId', 'dbHashId', 'dbName']) {
    if (out[required] === undefined || out[required] === '' || Number.isNaN(out[required])) {
      fail('args', 'missing_arg', `Missing required argument: ${required}`);
    }
  }
  if (!['auto', 'preview', 'csv'].includes(out.outputMode)) fail('args', 'invalid_output_mode', `Invalid outputMode: ${out.outputMode}`);
  if (!Number.isInteger(out.port) || out.port < 1024 || out.port > 65535) fail('args', 'invalid_port', `Invalid port: ${out.port}`);
  return out;
}

function redact(text, token) {
  let out = text || '';
  if (token) out = out.split(token).join('[REDACTED_TOKEN]');
  if (token && token.startsWith('Bearer ')) out = out.split(token.slice(7)).join('[REDACTED_TOKEN]');
  return out;
}

function runWrapper(args, token) {
  return new Promise((resolve) => {
    let spawnCmd;
    let spawnArgs;
    if (IS_WINDOWS) {
      spawnCmd = 'powershell.exe';
      spawnArgs = [
        '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', WRAPPER_PATH,
        '-Sql', args.sql,
        '-Limit', String(args.limit),
        '-AccountHashId', args.accountHashId,
        '-ProjectId', args.projectId,
        '-DbHashId', args.dbHashId,
        '-DbName', args.dbName,
        '-OutputMode', args.outputMode,
        '-TimeoutSec', String(args.timeoutSec),
        '-PollIntervalMs', String(args.pollIntervalMs)
      ];
      if (args.outputFile) spawnArgs.push('-OutputFile', args.outputFile);
      if (args.validateAuth) spawnArgs.push('-ValidateAuth');
      if (args.allowedTables.length > 0) spawnArgs.push('-AllowedTables', args.allowedTables.join(','));
      if (args.allowedFields.length > 0) spawnArgs.push('-AllowedFields', args.allowedFields.join(','));
    } else {
      spawnCmd = process.execPath;
      spawnArgs = [
        WRAPPER_PATH,
        '--sql', args.sql,
        '--limit', String(args.limit),
        '--account-hash-id', args.accountHashId,
        '--project-id', args.projectId,
        '--db-hash-id', args.dbHashId,
        '--db-name', args.dbName,
        '--output-mode', args.outputMode,
        '--timeout-sec', String(args.timeoutSec),
        '--poll-interval-ms', String(args.pollIntervalMs)
      ];
      if (args.outputFile) spawnArgs.push('--output-file', args.outputFile);
      if (args.validateAuth) spawnArgs.push('--validate-auth');
      for (const table of args.allowedTables) spawnArgs.push('--allow-table', table);
      for (const field of args.allowedFields) spawnArgs.push('--allow-field', field);
    }

    const child = spawn(spawnCmd, spawnArgs, {
      cwd: process.cwd(),
      env: { ...process.env, DBM_AUTH_TOKEN: token },
      windowsHide: true
    });

    let stdout = '';
    let stderr = '';
    const timeoutMs = Math.max(5000, (Number(args.timeoutSec) + 15) * 1000);
    const timer = setTimeout(() => {
      child.kill();
      resolve({ exitCode: 124, stdout, stderr, timedOut: true });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ exitCode: code, stdout: redact(stdout, token), stderr: redact(stderr, token), timedOut: false });
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ exitCode: 1, stdout: '', stderr: error.message, timedOut: false });
    });
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': 'https://dbmanage.987ht.net',
    'access-control-allow-methods': 'POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-private-network': 'true'
  });
  res.end(JSON.stringify(obj));
}

function receiveToken(args) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const server = http.createServer((req, res) => {
      if (req.method === 'OPTIONS') {
        sendJson(res, 200, { ok: true });
        return;
      }
      if (req.method !== 'POST' || req.url !== '/token') {
        sendJson(res, 404, { ok: false, stage: 'receive', code: 'not_found' });
        return;
      }

      let body = '';
      req.setEncoding('utf8');
      req.on('data', (chunk) => {
        body += chunk;
        if (body.length > 8192) req.destroy();
      });
      req.on('end', () => {
        let token = '';
        try {
          const parsed = JSON.parse(body || '{}');
          token = String(parsed.authorization || '');
        } catch (_err) {
          token = body || '';
        }
        if (!token) {
          sendJson(res, 400, { ok: false, stage: 'receive', code: 'empty_token' });
          return;
        }
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          res.once('finish', () => {
            server.close(() => {});
            resolve(token);
          });
        }
        sendJson(res, 200, { ok: true, stage: 'receive', tokenAccepted: true });
      });
    });

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        server.close(() => reject(new Error('Timed out waiting for BrowserView token POST')));
      }
    }, Math.max(5000, args.receiveTimeoutSec * 1000));

    server.on('error', (error) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(error);
      }
    });
    server.listen(args.port, '127.0.0.1', () => {
      process.stdout.write(JSON.stringify({ ok: true, stage: 'listening', port: args.port, tokenRequired: true }) + '\n');
    });
  });
}

(async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = await receiveToken(args);
  const result = await runWrapper(args, token);
  if (result.timedOut) {
    process.stdout.write(JSON.stringify({ ok: false, stage: 'timeout', code: 'child_timeout', originalError: 'PowerShell wrapper timed out', tokenSource: 'live_browser_loopback' }));
    process.exit(1);
  }
  const text = (result.stdout || '').trim();
  if (text) {
    try {
      const parsed = JSON.parse(text);
      process.stdout.write(JSON.stringify({ ...parsed, tokenSource: 'live_browser_loopback' }));
    } catch (_err) {
      process.stdout.write(text);
    }
  } else {
    process.stdout.write(JSON.stringify({ ok: false, stage: 'wrapper', code: 'empty_output', originalError: result.stderr || 'Wrapper produced no output', tokenSource: 'live_browser_loopback' }));
  }
  process.exit(result.exitCode || 0);
})().catch((error) => fail('runner', 'exception', error && error.message ? error.message : String(error)));
