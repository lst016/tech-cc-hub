#!/usr/bin/env node
'use strict';

/*
 * Cross-platform (macOS/Linux) port of dbm_query_fallback.ps1.
 * Token is read only from DBM_AUTH_TOKEN; it is never accepted as a CLI argument.
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function writeEnvelope(obj, exitCode) {
  process.stdout.write(JSON.stringify(obj));
  process.exit(exitCode);
}

function writeFail(stage, code, extra = {}) {
  writeEnvelope({ ok: false, stage, code, ...extra }, 1);
}

function parseArgs(argv) {
  const out = {
    outputFile: path.resolve(process.cwd(), '.tech', 'artifacts', 'db-query', 'raw_result.json'),
    timeoutSec: 60,
    pollIntervalMs: 900,
    validateAuth: false,
    noInlineResult: false
  };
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
      case '--output-file': out.outputFile = next; i += 1; break;
      case '--timeout-sec': out.timeoutSec = Number(next); i += 1; break;
      case '--poll-interval-ms': out.pollIntervalMs = Number(next); i += 1; break;
      case '--validate-auth': out.validateAuth = true; break;
      case '--no-inline-result': out.noInlineResult = true; break;
      default: writeFail('args', 'unknown_arg', { originalError: `Unknown argument: ${key}` });
    }
  }
  for (const required of ['sql', 'limit', 'accountHashId', 'projectId', 'dbHashId', 'dbName']) {
    if (out[required] === undefined || out[required] === '' || Number.isNaN(out[required])) {
      writeFail('args', 'missing_arg', { originalError: `Missing required argument: ${required}` });
    }
  }
  return out;
}

const BASE_URL = 'https://dbmanage.987ht.net';
const DBM_REFERER = `${BASE_URL}/dbquery/index`;
const BROWSER_USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';

async function invokeDbmRequest(url, method, body, headers, timeoutSec) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutSec * 1000);
  try {
    const init = { method, headers: headers || {}, signal: controller.signal, redirect: 'manual' };
    if (method !== 'GET') {
      init.headers = { 'content-type': 'application/json; charset=utf-8', ...init.headers };
      init.body = body;
    }
    const response = await fetch(url, init);
    const rawText = Buffer.from(await response.arrayBuffer()).toString('utf8');
    let data = null;
    try { data = JSON.parse(rawText); } catch (_err) { data = null; }
    return { statusCode: response.status, data, rawText };
  } catch (error) {
    return { error: error && error.message ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const token = process.env.DBM_AUTH_TOKEN;
  if (!token) writeFail('token', 'no_token', { originalError: 'DBM_AUTH_TOKEN env var not set' });
  if (/\$\{[^}]+\}/.test(args.sql)) {
    writeFail('submit', 'unresolved_placeholder', { originalError: 'SQL contains unresolved placeholder(s); replace before submitting' });
  }

  if (args.validateAuth) {
    const auth = await invokeDbmRequest(`${BASE_URL}/dbquery/api/auth/user/`, 'GET', null, { authorization: token }, args.timeoutSec);
    if (auth.error) writeFail('auth', 'network', { originalError: auth.error });
    if (auth.statusCode !== 200) writeFail('auth', 'invalid_token', { httpStatus: auth.statusCode });
  }

  const querySessionId = crypto.randomBytes(16).toString('hex');
  const body = JSON.stringify({
    account_hash_id: args.accountHashId,
    project_id: args.projectId,
    db_name: args.dbName,
    db_hash_id: args.dbHashId,
    sql: args.sql,
    limit: String(args.limit),
    implementation_plan_json: JSON.stringify([{ sql: args.sql, need_confirm: false, sql_type: 'SELECT', content: '' }])
  });
  const headers = { authorization: token, 'query-session-id': querySessionId, Referer: DBM_REFERER, 'User-Agent': BROWSER_USER_AGENT };
  const submitted = await invokeDbmRequest(`${BASE_URL}/dbquery/api/sql/lab/query/submit/`, 'POST', body, headers, args.timeoutSec);
  if (submitted.error) writeFail('submit', 'network', { originalError: submitted.error });
  const submitData = submitted.data || {};
  const submitStatus = submitData.status_code !== undefined ? submitData.status_code : submitData.status;
  const jobId = submitData.data && submitData.data.job_id;
  if (submitStatus !== 200 || !jobId) {
    writeFail('submit', 'missing_job_id', { httpStatus: submitted.statusCode, originalError: String(submitData.message || ''), jobId });
  }

  const startedAt = Date.now();
  const timeoutAt = startedAt + args.timeoutSec * 1000;
  while (Date.now() < timeoutAt) {
    const polled = await invokeDbmRequest(`${BASE_URL}/dbquery/api/sql/lab/query/${encodeURIComponent(jobId)}/`, 'GET', null, headers, args.timeoutSec);
    if (polled.error) writeFail('poll', 'network', { originalError: polled.error, jobId, querySessionId });
    const inner = polled.data && polled.data.data;
    if (!inner || inner.status === undefined || inner.status === null) {
      writeFail('protocol', 'invalid_response', { originalError: 'DBM poll response has no numeric data.status', jobId, querySessionId });
    }
    if (inner.status === 200) {
      const result = inner.results && inner.results[0];
      if (!result) writeFail('protocol', 'missing_result', { jobId, querySessionId });
      if (result.status !== 200 || result.error) {
        writeFail('poll', 'query_failed', { dbmStatus: result.status, originalError: String(result.error || ''), errorInfo: String(result.error_info || ''), jobId, querySessionId });
      }
      fs.mkdirSync(path.dirname(args.outputFile), { recursive: true });
      fs.writeFileSync(args.outputFile, Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(polled.rawText, 'utf8')]));
      const envelope = {
        ok: true,
        stage: 'complete',
        authValidated: args.validateAuth,
        jobId,
        querySessionId,
        elapsedMs: Date.now() - startedAt,
        outputFile: args.outputFile
      };
      if (!args.noInlineResult) envelope.result = result;
      writeEnvelope(envelope, 0);
    }
    if (inner.status !== 100) writeFail('poll', 'terminal_status', { dbmStatus: inner.status, jobId, querySessionId });
    await new Promise((resolve) => setTimeout(resolve, args.pollIntervalMs));
  }
  writeFail('timeout', 'poll_timeout', { jobId, querySessionId });
}

main().catch((error) => writeFail('runner', 'exception', { originalError: error && error.message ? error.message : String(error) }));
