#!/usr/bin/env node
// 移行前後の ID 一覧（1 行 1 件、見出しなし）を突き合わせ、件数だけを JSON で出す。
// 終了コード: 0 = 同一で重複なし、2 = 差または重複あり、1 = 入力不正。
// 改行は LF と CRLF（混在可）、先頭の UTF-8 BOM は 1 つだけ読み飛ばす。
// ID は加工せず完全一致で比べる（先頭ゼロ・前後の空白・大文字小文字はそのまま）。
// ID もファイルのパスも出力しない。
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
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
  let duplicates = 0;
  for (const id of ids) {
    const previous = counts.get(id) ?? 0;
    if (previous === 1) duplicates++;
    counts.set(id, previous + 1);
  }
  return { counts, duplicates };
}

export function compare(sourceIds, destinationIds) {
  const src = tally(sourceIds);
  const dst = tally(destinationIds);
  const [smaller, larger] =
    src.counts.size <= dst.counts.size ? [src.counts, dst.counts] : [dst.counts, src.counts];
  let shared = 0;
  for (const id of smaller.keys()) {
    if (larger.has(id)) shared++;
  }
  return {
    sourceRows: sourceIds.length,
    destinationRows: destinationIds.length,
    onlySource: src.counts.size - shared,
    onlyDestination: dst.counts.size - shared,
    duplicatesInSource: src.duplicates,
    duplicatesInDestination: dst.duplicates,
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

// Node 24.0/24.1 には import.meta.main がない。argv はリンク名のまま渡される。
function isEntryByPath() {
  const entry = process.argv[1];
  if (!entry) return false;
  if (import.meta.url === pathToFileURL(entry).href) return true;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    // モジュールを読み込んだ側の引数が、ファイルを指すとは限らない。
    return false;
  }
}

if (import.meta.main ?? isEntryByPath()) {
  process.exitCode = main(process.argv.slice(2));
}
