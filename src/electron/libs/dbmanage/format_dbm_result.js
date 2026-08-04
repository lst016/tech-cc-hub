#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const OUTPUT_DIRECTORY = path.resolve(process.cwd(), '查询结果');
const RAW_RESULT_DIRECTORY = path.resolve(process.cwd(), '.tech', 'artifacts', 'db-query');
const PREVIEW_LIMIT = 20;
const ESTIMATED_RESULT_BYTES_LIMIT = 20 * 1024;
const BLOCKED_COLUMN_PATTERN = /token|password|secret|authorization|credential|api[_\s-]?key|private[_\s-]?key|access[_\s-]?key|(?:^|[_\s-])key(?:$|[_\s-])/i;
const MASKED_COLUMN_PATTERN = /email|e[_\s-]?mail|phone|mobile|tel(?:ephone)?|id[_\s-]?card|identity|passport/i;

function recoverEncoding(value) {
  if (typeof value !== 'string' || !value) return value;
  // Fast bail: pure ASCII doesn't need recovery.
  if (/^[\x00-\x7F]*$/.test(value)) return value;
  // Detect UTF-8 bytes misinterpreted as Latin-1:
  // Valid CJK UTF-8 lead/trail bytes, when read as Latin-1, produce chars
  // in 0xC0-0xFD (lead) and 0x80-0xBF (trail). Check for valid sequences.
  let hasRecoverable = false;
  for (let index = 0; index < value.length; index += 1) {
    const byte = value.charCodeAt(index);
    if (byte >= 0xC0 && byte <= 0xFD) {
      const seqLen = byte < 0xE0 ? 2 : byte < 0xF0 ? 3 : 4;
      if (index + seqLen > value.length) continue;
      let valid = true;
      for (let j = 1; j < seqLen; j += 1) {
        const nextByte = value.charCodeAt(index + j);
        if ((nextByte & 0xC0) !== 0x80) { valid = false; break; }
      }
      if (valid) { hasRecoverable = true; break; }
    }
  }
  if (!hasRecoverable) return value;
  try {
    // Re-encode each char as the Latin-1 byte it represents, then decode as UTF-8.
    const latin1Bytes = [];
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      if (code > 0xFF) return value; // contains Unicode beyond Latin-1 — not our corruption pattern
      latin1Bytes.push(code);
    }
    const recovered = Buffer.from(latin1Bytes).toString('utf8');
    // Validate: recovered text should contain CJK or be plausibly correct.
    if (/[一-鿿㐀-䶿]/.test(recovered)) return recovered;
  } catch (_err) {
    // Recovery not possible — return original.
  }
  return value;
}

function cellValue(value) {
  return value === null || value === undefined ? '' : String(value);
}
function csvCell(value) {
  const text = cellValue(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function markdownCell(value) {
  return cellValue(value).replace(/\\/g, '\\\\').replace(/\r?\n/g, '<br>').replace(/\|/g, '\\|');
}
function normalize(result) {
  if (!result || !Array.isArray(result.columns) || !Array.isArray(result.results)) throw new Error('Invalid DBM result: expected columns[] and results[]');
  const headers = result.columns.map((column, index) => {
    if (!column || typeof column.label !== 'string') throw new Error(`Invalid DBM column at index ${index}`);
    return column.label;
  });
  return { headers, rows: result.results.map((row) => headers.map((_, index) => {
    const val = row && row[String(index)];
    return typeof val === 'string' ? recoverEncoding(val) : val;
  })) };
}
function applyFieldPolicy(headers, rows) {
  const includedIndexes = [];
  const excludedColumns = [];
  const maskedColumns = [];
  headers.forEach((header, index) => {
    if (BLOCKED_COLUMN_PATTERN.test(header)) {
      excludedColumns.push(header);
    } else {
      includedIndexes.push(index);
      if (MASKED_COLUMN_PATTERN.test(header)) maskedColumns.push(header);
    }
  });
  const maskedIndexes = new Set(maskedColumns.map((header) => headers.indexOf(header)));
  return {
    headers: includedIndexes.map((index) => headers[index]),
    rows: rows.map((row) => includedIndexes.map((index) => maskedIndexes.has(index) ? '***' : row[index])),
    fieldPolicy: { excludedColumns, maskedColumns }
  };
}
function markdown(headers, rows) {
  if (headers.length === 0) return '_没有可安全展示或导出的字段。_';
  const title = `| ${headers.map(markdownCell).join(' | ')} |`;
  const divider = `| ${headers.map(() => '---').join(' | ')} |`;
  return [title, divider].concat(rows.map((row) => `| ${row.map(markdownCell).join(' | ')} |`)).join('\n');
}
function filename() {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}_${String(now.getMilliseconds()).padStart(3, '0')}`;
  return `dbm_result_${stamp}_${crypto.randomBytes(4).toString('hex')}.csv`;
}
function writeCsv(headers, rows, outputDirectory = OUTPUT_DIRECTORY) {
  const root = path.resolve(outputDirectory);
  fs.mkdirSync(root, { recursive: true });
  const content = '﻿' + [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const target = path.resolve(root, filename());
    if (path.dirname(target) !== root) throw new Error('Unsafe CSV output path');
    try {
      fs.writeFileSync(target, content, { encoding: 'utf8', flag: 'wx' });
      return { path: target, encoding: 'UTF-8 BOM', bytes: fs.statSync(target).size };
    } catch (error) {
      if (error.code !== 'EEXIST' && fs.existsSync(target)) fs.rmSync(target, { force: true });
      if (error.code !== 'EEXIST' || attempt === 4) throw error;
    }
  }
}
function resolveOutputMode(input) {
  const mode = input && input.options && input.options.outputMode || 'auto';
  if (!['auto', 'preview', 'csv'].includes(mode)) throw new Error(`Invalid outputMode: ${mode}`);
  return mode;
}
function resolveOutputDirectory(input) {
  const requested = input && input.options && input.options.outputDirectory;
  if (requested === undefined) return OUTPUT_DIRECTORY;
  if (typeof requested !== 'string' || !requested.trim()) throw new Error('Invalid outputDirectory');
  const root = path.resolve(OUTPUT_DIRECTORY);
  const directory = path.resolve(requested);
  if (directory !== root && !directory.startsWith(`${root}${path.sep}`)) throw new Error('Unsafe CSV output directory');
  return directory;
}
function estimatedBytes(headers, rows) {
  return Buffer.byteLength(JSON.stringify({ headers, rows }), 'utf8');
}
function formatDbmResult(input) {
  try {
    const { headers: rawHeaders, rows: rawRows } = normalize(input && input.result);
    const rowCount = rawRows.length;
    const columnCount = rawHeaders.length;
    const { headers, rows, fieldPolicy } = applyFieldPolicy(rawHeaders, rawRows);
    const outputMode = resolveOutputMode(input);
    const outputDirectory = resolveOutputDirectory(input);
    const exceedsThreshold = rowCount > PREVIEW_LIMIT || columnCount > 5 || estimatedBytes(headers, rows) > ESTIMATED_RESULT_BYTES_LIMIT;
    const exportRequired = outputMode === 'csv' || (outputMode === 'auto' && exceedsThreshold);
    const displayRows = exportRequired || outputMode === 'preview' ? rows.slice(0, PREVIEW_LIMIT) : rows;
    const output = {
      ok: true,
      rowCount,
      columnCount,
      safeColumnCount: headers.length,
      displayMode: exportRequired ? 'csv_preview' : 'markdown',
      markdown: markdown(headers, displayRows),
      previewRowCount: displayRows.length,
      fieldPolicy
    };
    if (exportRequired && headers.length > 0) output.csv = writeCsv(headers, rows, outputDirectory);
    return output;
  } catch (error) {
    return { ok: false, stage: 'format', originalError: error.message };
  }
}

module.exports = { OUTPUT_DIRECTORY, RAW_RESULT_DIRECTORY, PREVIEW_LIMIT, ESTIMATED_RESULT_BYTES_LIMIT, formatDbmResult, normalize, applyFieldPolicy, resolveOutputDirectory, markdown, writeCsv };

function parseDbResultFromRawFile(filePath) {
  const root = RAW_RESULT_DIRECTORY;
  const resolved = path.resolve(filePath);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Raw result file must be under ${root}`);
  }
  const raw = fs.readFileSync(resolved, { encoding: 'utf8' }).replace(/^﻿/, '');
  const parsed = JSON.parse(raw);
  const result = parsed && parsed.data && parsed.data.results && parsed.data.results[0];
  if (!result || !Array.isArray(result.columns) || !Array.isArray(result.results)) {
    throw new Error('Invalid raw result file: expected data.results[0] with columns[] and results[]');
  }
  return { result };
}

if (require.main === module) {
  const fileArgIndex = process.argv.indexOf('--file');
  if (fileArgIndex >= 0 && fileArgIndex + 1 < process.argv.length) {
    const filePath = process.argv[fileArgIndex + 1];
    try {
      const input = parseDbResultFromRawFile(filePath);
      // Merge extra options from remaining argv (e.g. --outputMode csv)
      const outputModeIndex = process.argv.indexOf('--outputMode');
      if (outputModeIndex >= 0 && outputModeIndex + 1 < process.argv.length) {
        input.options = input.options || {};
        input.options.outputMode = process.argv[outputModeIndex + 1];
      }
      process.stdout.write(JSON.stringify(formatDbmResult(input)) + '\n');
    } catch (error) {
      process.stdout.write(JSON.stringify({ ok: false, stage: 'format', originalError: error.message }) + '\n');
      process.exitCode = 1;
    }
  } else {
    let source = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { source += chunk; });
    process.stdin.on('end', () => {
      try { process.stdout.write(JSON.stringify(formatDbmResult(JSON.parse(source.replace(/^﻿/, '')))) + '\n'); }
      catch (error) { process.stdout.write(JSON.stringify({ ok: false, stage: 'format', originalError: error.message }) + '\n'); process.exitCode = 1; }
    });
  }
}
