#!/usr/bin/env node
// 移行前後の ID 一覧（1 行 1 件、見出しなし）を突き合わせ、件数だけを JSON で出す。
// 終了コード: 0 = 同一で重複なし、2 = 差または重複あり、1 = 入力不正。
// 改行は LF と CRLF（混在可）、先頭の UTF-8 BOM は 1 つだけ読み飛ばす。
// ID は加工せず完全一致で比べる（先頭ゼロ・前後の空白・大文字小文字はそのまま）。
// ID もファイルのパスも出力しない。
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const MAX_BYTES = 2 * 1024 * 1024;

export class InputError extends Error {}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

// 通常ファイルだけを開き、MAX_BYTES + 1 バイトまでしか読まない（読取中に伸びるファイルにも備える）。
export function readInput(path) {
  let fd;
  try {
    // O_NONBLOCK: 名前付きパイプを開くときに書き手を待って止まらないようにする（Windows には無い）。
    fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  } catch {
    throw new InputError('cannot open file');
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new InputError('not a regular file');
    if (stat.size > MAX_BYTES) throw new InputError('file is larger than 2 MiB');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const n = readSync(fd, buffer, length, buffer.length - length, null);
      if (n === 0) break;
      length += n;
    }
    if (length > MAX_BYTES) throw new InputError('file is larger than 2 MiB');
    return buffer.subarray(0, length);
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError('cannot read file');
  } finally {
    closeSync(fd);
  }
}

export function parseIds(buffer) {
  if (buffer.length > MAX_BYTES) throw new InputError('file is larger than 2 MiB');
  let text;
  try {
    text = decoder.decode(buffer);
  } catch {
    throw new InputError('not valid UTF-8');
  }
  if (text.startsWith('﻿')) text = text.slice(1);
  if (text === '') throw new InputError('empty file');
  if (text.includes('\0')) throw new InputError('NUL character');
  let body = text;
  if (body.endsWith('\r\n')) body = body.slice(0, -2);
  else if (body.endsWith('\n')) body = body.slice(0, -1);
  const ids = body.split(/\r?\n/);
  for (const id of ids) {
    if (id.includes('\r')) throw new InputError('CR without LF');
    if (id === '') throw new InputError('empty line');
    if (/^\s+$/u.test(id)) throw new InputError('whitespace-only ID');
  }
  return ids;
}

function tally(ids) {
  const counts = new Map();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

export function compare(sourceIds, destinationIds) {
  const src = tally(sourceIds);
  const dst = tally(destinationIds);
  const only = (a, b) => [...a.keys()].filter((id) => !b.has(id)).length;
  const dups = (m) => [...m.values()].filter((n) => n > 1).length;
  return {
    sourceRows: sourceIds.length,
    destinationRows: destinationIds.length,
    onlySource: only(src, dst),
    onlyDestination: only(dst, src),
    duplicatesInSource: dups(src),
    duplicatesInDestination: dups(dst),
  };
}

function main(argv) {
  if (argv.length !== 2) {
    process.stderr.write('usage: node check.mjs <before.txt> <after.txt>\n');
    return 1;
  }
  const lists = [];
  for (const [label, path] of [
    ['before', argv[0]],
    ['after', argv[1]],
  ]) {
    try {
      lists.push(parseIds(readInput(path)));
    } catch (error) {
      // 理由は固定の文言だけを出す（error.message にパスが入る例外はここに来る前に置き換えている）。
      const reason = error instanceof InputError ? error.message : 'cannot read file';
      process.stderr.write(`error: ${label} file: ${reason}\n`);
      return 1;
    }
  }
  const result = compare(lists[0], lists[1]);
  process.stdout.write(`${JSON.stringify(result)}\n`);
  const clean =
    result.onlySource +
      result.onlyDestination +
      result.duplicatesInSource +
      result.duplicatesInDestination ===
      0 && result.sourceRows === result.destinationRows;
  return clean ? 0 : 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
