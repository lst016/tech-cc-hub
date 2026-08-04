#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DICTIONARY_PATH = path.join(__dirname, '..', 'references', '10_字段级数据字典.md');
const OVERVIEW_PATH = path.join(__dirname, '..', 'references', '02_数据字典总览.md');

const BLACKLISTED_TABLES = new Map([
  ['dwd_user_basic_info', '用户当前属性应使用 user_info；历史快照按资料使用 hsmj_dwd.dwd_user_info_di。'],
  ['dwd_user_trade_flow_di', '收赠礼 / 商家交易应使用 transaction_log。']
]);

const SYSTEM_TABLES = new Set([
  'information_schema.tables',
  'information_schema.columns'
]);

const DEFAULT_DB = 'hsmj_ods';
const INTERMEDIATE_DB = 'hsmj_an';

const BLACKLISTED_FIELDS = new Map([
  ['vip_level', 'VIP96 玩家筛选按资料使用 vip_type = 96，并结合 account_type 排除测试号/系统号。'],
  ['trans_amount', '收赠礼 / 商家交易金额字段按资料使用 trans_money。'],
  ['dtstatdate', '收赠礼 / 商家交易时间字段按资料使用 operate_date；其他表按字段字典选择对应日期字段。']
]);

function readText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8').replace(/^﻿/, '');
  } catch (error) {
    return '';
  }
}

function stringifyEnvelope(obj) {
  return JSON.stringify(obj).replace(/[-￿]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function writeEnvelope(obj) {
  process.stdout.write(stringifyEnvelope(obj));
}

function fail(stage, code, originalError, extra = {}) {
  writeEnvelope({ ok: false, stage, code, originalError, ...extra });
  process.exit(1);
}

function parseArgs(argv) {
  const out = { allowTables: [], allowFields: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    const next = argv[index + 1];
    switch (key) {
      case '--sql': out.sql = next; index += 1; break;
      case '--allow-table': out.allowTables.push(next); index += 1; break;
      case '--allow-field': out.allowFields.push(next); index += 1; break;
      default: fail('args', 'unknown_arg', `Unknown argument: ${key}`);
    }
  }
  if (!out.sql || !out.sql.trim()) fail('args', 'missing_arg', 'Missing required argument: sql');
  return out;
}

function stripSql(sql) {
  return String(sql || '')
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'([^']|'')*'/g, "''")
    .replace(/"([^"]|"")*"/g, '""')
    .replace(/`([^`]|``)*`/g, '``');
}

function normalizeName(name) {
  return String(name || '')
    .trim()
    .replace(/^[`"\[]|[`"\]]$/g, '')
    .toLowerCase();
}

function unqualify(name) {
  const normalized = normalizeName(name);
  const parts = normalized.split('.').map((part) => normalizeName(part)).filter(Boolean);
  return parts[parts.length - 1] || normalized;
}

function dbOf(name) {
  const normalized = normalizeName(name);
  const parts = normalized.split('.').map((part) => normalizeName(part)).filter(Boolean);
  if (parts.length >= 2) return parts[parts.length - 2];
  return '';
}

function buildAllowTableSet(rawAllowTables) {
  const set = new Set();
  for (const raw of rawAllowTables) {
    const normalized = normalizeName(raw);
    if (!normalized) continue;
    if (normalized.includes('.')) {
      set.add(normalized);
      set.add(unqualify(normalized));
    } else {
      set.add(`${DEFAULT_DB}.${normalized}`);
      set.add(normalized);
    }
  }
  return set;
}

function loadKnownTables() {
  const tables = new Set();
  const dictionary = readText(DICTIONARY_PATH);
  for (const match of dictionary.matchAll(/^###\s+([^\r\n#]+)/gm)) {
    const table = normalizeName(match[1]);
    if (/^[a-z][a-z0-9_]*$/i.test(table)) tables.add(table);
  }

  const overview = readText(OVERVIEW_PATH);
  for (const match of overview.matchAll(/`([a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)?)`/gi)) {
    tables.add(unqualify(match[1]));
  }
  return tables;
}

function extractCteNames(cleanSql) {
  const ctes = new Set();
  if (!/\bWITH\b/i.test(cleanSql)) return ctes;
  for (const match of cleanSql.matchAll(/(?:\bWITH\b|,)\s*([`"\[]?[a-zA-Z_][\w$]*[`"\]]?)\s+AS\s*\(/gi)) {
    ctes.add(normalizeName(match[1]));
  }
  return ctes;
}

function extractTableRefs(cleanSql) {
  const refs = [];
  const re = /\b(?:FROM|JOIN)\s+((?:[`"\[]?[a-zA-Z_][\w$]*[`"\]]?\.){0,2}[`"\[]?[a-zA-Z_][\w$]*[`"\]]?)/gi;
  for (const match of cleanSql.matchAll(re)) {
    const raw = match[1];
    if (!raw || raw.startsWith('(')) continue;
    refs.push({ raw, normalized: normalizeName(raw), table: unqualify(raw) });
  }
  return refs;
}

function findToken(sql, token) {
  return new RegExp(`(^|[^A-Za-z0-9_])${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_]|$)`, 'i').test(sql);
}

function validate(sql, options = {}) {
  const cleanSql = stripSql(sql);
  const knownTables = loadKnownTables();
  const ctes = extractCteNames(cleanSql);
  const tableRefs = extractTableRefs(cleanSql);
  const allowTableSet = buildAllowTableSet(options.allowTables || []);
  const allowFieldSet = new Set((options.allowFields || []).map((field) => normalizeName(field)));
  const issues = [];

  for (const ref of tableRefs) {
    if (ctes.has(ref.table) || SYSTEM_TABLES.has(ref.normalized)) continue;
    if (BLACKLISTED_TABLES.has(ref.table)) {
      issues.push({ type: 'blacklisted_table', token: ref.raw, message: BLACKLISTED_TABLES.get(ref.table) });
      continue;
    }
    if (allowTableSet.has(ref.normalized) || allowTableSet.has(ref.table)) continue;
    const db = dbOf(ref.normalized);
    if (db === INTERMEDIATE_DB) continue;
    if (!db) {
      issues.push({
        type: 'missing_db_prefix',
        token: ref.raw,
        message: `所有表必须带库名，未指定时默认 ${DEFAULT_DB}。请改写为 ${DEFAULT_DB}.${ref.table}（或中间表 ${INTERMEDIATE_DB}.${ref.table}）。`
      });
      continue;
    }
    if (!knownTables.has(ref.table)) {
      issues.push({ type: 'unknown_table', token: ref.raw, message: '该表未在 references 数据字典/总览中登记，禁止提交 DBM。请先按资料库确认正式表名，或经 --allow-table 透传用户指定表。' });
    }
  }

  for (const [field, message] of BLACKLISTED_FIELDS.entries()) {
    if (allowFieldSet.has(normalizeName(field))) continue;
    if (findToken(cleanSql, field)) issues.push({ type: 'blacklisted_field', token: field, message });
  }

  return { ok: issues.length === 0, issues, tableRefs: tableRefs.map((item) => item.raw) };
}

(function main() {
  const args = parseArgs(process.argv.slice(2));
  const result = validate(args.sql, { allowTables: args.allowTables, allowFields: args.allowFields });
  if (!result.ok) {
    writeEnvelope({
      ok: false,
      stage: 'lint',
      code: 'sql_dictionary_validation_failed',
      originalError: 'SQL dictionary validation failed; query was not submitted to DBM.',
      issues: result.issues,
      tableRefs: result.tableRefs,
      sql: args.sql
    });
    process.exit(1);
  }
  writeEnvelope({ ok: true, stage: 'lint', code: 'passed', tableRefs: result.tableRefs });
})();
