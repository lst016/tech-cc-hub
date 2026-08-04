#!/usr/bin/env node
'use strict';

/*
 * macOS/Linux implementation of run_dbm_query_and_format.ps1.
 * Keep its CLI, lint behavior, failure envelope, and formatter contract aligned
 * with the Windows wrapper.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const SCRIPT_DIR = __dirname;
const QUERY_SCRIPT = path.join(SCRIPT_DIR, 'dbm_query_fallback.js');
const FORMAT_SCRIPT = path.join(SCRIPT_DIR, 'format_dbm_result.js');
const LINT_SCRIPT = path.join(SCRIPT_DIR, 'validate_sql_against_dictionary.js');

function writeEnvelope(obj, exitCode) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(exitCode);
}

function parseArgs(argv) {
  const out = { outputMode: 'auto', timeoutSec: 60, pollIntervalMs: 900, validateAuth: false, allowedTables: [], allowedFields: [] };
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
      case '--validate-auth': out.validateAuth = true; break;
      case '--allow-table': out.allowedTables.push(next); i += 1; break;
      case '--allow-field': out.allowedFields.push(next); i += 1; break;
      default: writeEnvelope({ ok: false, stage: 'args', code: 'unknown_arg', originalError: `Unknown argument: ${key}` }, 1);
    }
  }
  for (const required of ['sql', 'limit', 'accountHashId', 'projectId', 'dbHashId', 'dbName']) {
    if (out[required] === undefined || out[required] === '' || Number.isNaN(out[required])) {
      writeEnvelope({ ok: false, stage: 'args', code: 'missing_arg', originalError: `Missing required argument: ${required}` }, 1);
    }
  }
  if (!['auto', 'preview', 'csv'].includes(out.outputMode)) {
    writeEnvelope({ ok: false, stage: 'args', code: 'invalid_output_mode', originalError: `Invalid outputMode: ${out.outputMode}` }, 1);
  }
  return out;
}

function runNode(scriptPath, args, env) {
  const result = spawnSync(process.execPath, [scriptPath, ...args], {
    env: env || process.env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true
  });
  return { exitCode: result.status === null ? 1 : result.status, stdout: result.stdout || '', stderr: result.stderr || '' };
}

function parseLastJsonLine(text) {
  const lines = String(text || '').split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return null;
  try { return JSON.parse(lines[lines.length - 1].trim()); } catch (_err) { return null; }
}

function redact(text, token) {
  let out = String(text || '');
  if (token) out = out.split(token).join('[REDACTED_TOKEN]');
  if (token && token.startsWith('Bearer ')) out = out.split(token.slice(7)).join('[REDACTED_TOKEN]');
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.DBM_AUTH_TOKEN;
  if (!token) writeEnvelope({ ok: false, stage: 'token', code: 'no_token', originalError: 'DBM_AUTH_TOKEN env var not set' }, 1);

  const lintArgs = ['--sql', args.sql];
  for (const table of args.allowedTables) lintArgs.push('--allow-table', table);
  for (const field of args.allowedFields) lintArgs.push('--allow-field', field);
  const lintRun = runNode(LINT_SCRIPT, lintArgs);
  const lint = parseLastJsonLine(lintRun.stdout);
  if (lintRun.exitCode !== 0 || !lint || !lint.ok) {
    if (lint) writeEnvelope({ ok: false, stage: 'lint', code: lint.code, lint, originalError: lint.originalError }, 1);
    writeEnvelope({ ok: false, stage: 'lint', code: 'invalid_lint_output', originalError: redact(`${lintRun.stdout}\n${lintRun.stderr}`.trim(), token) }, 1);
  }

  const outputFile = args.outputFile || path.join(
    path.resolve(process.cwd(), '.tech', 'artifacts', 'db-query'),
    `raw_result_${new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 17)}_${crypto.randomBytes(4).toString('hex')}.json`
  );
  fs.mkdirSync(path.dirname(outputFile), { recursive: true });

  const queryArgs = [
    '--sql', args.sql,
    '--limit', String(args.limit),
    '--account-hash-id', args.accountHashId,
    '--project-id', args.projectId,
    '--db-hash-id', args.dbHashId,
    '--db-name', args.dbName,
    '--output-file', outputFile,
    '--timeout-sec', String(args.timeoutSec),
    '--poll-interval-ms', String(args.pollIntervalMs),
    '--no-inline-result'
  ];
  if (args.validateAuth) queryArgs.push('--validate-auth');
  const queryRun = runNode(QUERY_SCRIPT, queryArgs);
  const query = parseLastJsonLine(queryRun.stdout);
  if (queryRun.exitCode !== 0 || !query || !query.ok) {
    if (query) writeEnvelope({ ok: false, stage: query.stage, code: query.code, query, originalError: query.originalError }, 1);
    writeEnvelope({ ok: false, stage: 'query', code: 'invalid_query_output', originalError: redact(`${queryRun.stdout}\n${queryRun.stderr}`.trim(), token) }, 1);
  }

  const formatRun = runNode(FORMAT_SCRIPT, ['--file', outputFile, '--outputMode', args.outputMode]);
  const format = parseLastJsonLine(formatRun.stdout);
  if (formatRun.exitCode !== 0 || !format || !format.ok) {
    if (format) writeEnvelope({ ok: false, stage: 'format', query, format, originalError: format.originalError }, 1);
    writeEnvelope({ ok: false, stage: 'format', query, code: 'invalid_format_output', originalError: redact(`${formatRun.stdout}\n${formatRun.stderr}`.trim(), token) }, 1);
  }

  query.authValidated = Boolean(query.authValidated);
  writeEnvelope({ ok: true, stage: 'complete', query, format }, 0);
}

try {
  main();
} catch (error) {
  writeEnvelope({ ok: false, stage: 'wrapper', code: 'exception', originalError: error && error.message ? error.message : String(error) }, 1);
} finally {
  delete process.env.DBM_AUTH_TOKEN;
}
