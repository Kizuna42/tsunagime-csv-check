import { test } from 'node:test';
import { compare } from './check.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'check.mjs');
const MiB2 = 2 * 1024 * 1024;
const posix = process.platform !== 'win32';

function runPaths(a, b) {
  return spawnSync(process.execPath, [script, a, b], { encoding: 'utf8', timeout: 10_000 });
}

function run(before, after) {
  const dir = mkdtempSync(join(tmpdir(), 'field-guide-'));
  try {
    const a = join(dir, 'a.txt');
    const b = join(dir, 'b.txt');
    writeFileSync(a, before);
    writeFileSync(b, after);
    return runPaths(a, b);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertRejected(r) {
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.doesNotMatch(r.stderr, /secret|field-guide-|\.txt|\n\s+at\s/);
}

test('sample: same row count, one missing and one duplicated', () => {
  const r = runPaths(join(here, 'before.txt'), join(here, 'after.txt'));
  assert.equal(r.status, 2);
  assert.deepEqual(JSON.parse(r.stdout), {
    sourceRows: 10,
    destinationRows: 10,
    onlySource: 1,
    onlyDestination: 0,
    duplicatesInSource: 0,
    duplicatesInDestination: 1,
  });
  assert.doesNotMatch(r.stdout, /C0/);
});

test('a symlink to the CLI reports mismatches and rejects missing inputs', { skip: !posix }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'field-guide-'));
  try {
    const link = join(dir, 'compare ids.mjs');
    symlinkSync(script, link);
    const a = join(here, 'before.txt');
    const b = join(here, 'after.txt');
    const linked = (...args) =>
      spawnSync(process.execPath, [link, ...args], { encoding: 'utf8', timeout: 10_000 });
    const mismatch = linked(a, b);
    assert.equal(mismatch.status, 2);
    assert.equal(mismatch.stdout, runPaths(a, b).stdout);
    assert.equal(mismatch.stderr, '');
    assertRejected(linked(a, join(dir, 'secret.txt')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('importing the module never runs the CLI', () => {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', "import './check.mjs'"], {
    cwd: here, encoding: 'utf8', timeout: 10_000,
  });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
  assert.equal(r.stderr, '');
});

test('identical lists exit 0, order ignored, final newline optional', () => {
  const r = run('x\ny\n', 'y\nx');
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(r.stdout), {
    sourceRows: 2,
    destinationRows: 2,
    onlySource: 0,
    onlyDestination: 0,
    duplicatesInSource: 0,
    duplicatesInDestination: 0,
  });
});

for (const [name, before, after] of [
  ['CRLF vs LF', 'secret1\r\nsecret2\r\n', 'secret2\nsecret1\n'],
  ['CRLF without final newline', 'a\r\nb', 'a\nb\n'],
  ['mixed CRLF and LF', 'a\r\nb\nc\r\n', 'c\nb\na'],
  ['leading BOM', '﻿a\nb\n', 'a\nb\n'],
  ['BOM with CRLF (Windows Notepad)', '﻿a\r\nb\r\n', '﻿b\r\na'],
]) {
  test(`accepts ${name} as the same list`, () => {
    const r = run(before, after);
    assert.equal(r.status, 0);
    assert.equal(JSON.parse(r.stdout).sourceRows, 2 + (name.startsWith('mixed') ? 1 : 0));
    assert.doesNotMatch(r.stdout, /secret/);
  });
}

test('exact string match: case and spaces differ', () => {
  const r = run('a\nb \n', 'A\nb\n');
  assert.equal(r.status, 2);
  const o = JSON.parse(r.stdout);
  assert.equal(o.onlySource, 2);
  assert.equal(o.onlyDestination, 2);
});

for (const [name, before, after] of [
  ['leading zeros', '007\n', '7\n'],
  ['leading space', ' a\n', 'a\n'],
  ['trailing space before CRLF', 'a \r\n', 'a\r\n'],
  ['tab', 'a\t\n', 'a\n'],
  ['case', 'abc\n', 'ABC\n'],
  ['full-width digit', '１\n', '1\n'],
  ['Unicode normalization (NFC vs NFD)', 'é\n', 'é\n'],
  ['BOM after the first one is part of the ID', '﻿﻿a\n', 'a\n'],
]) {
  test(`mismatch: ${name}`, () => {
    const r = run(before, after);
    assert.equal(r.status, 2);
    const o = JSON.parse(r.stdout);
    assert.equal(o.onlySource, 1);
    assert.equal(o.onlyDestination, 1);
  });
}

test('duplicates counted by distinct ID', () => {
  const r = run('a\na\na\nb\nb\n', 'a\nb\n');
  assert.equal(r.status, 2);
  assert.equal(JSON.parse(r.stdout).duplicatesInSource, 2);
});

test('counts shared and repeated IDs once per side, in either order', () => {
  const a = ['a', 'a', 'a', 'b', 'c', 'd'];
  const b = ['a', 'a', 'b', 'b', 'x'];
  for (const reverse of [false, true]) {
    const [src, dst] = reverse ? [b, a] : [a, b];
    assert.deepEqual(compare(src, dst), {
      sourceRows: src.length,
      destinationRows: dst.length,
      onlySource: reverse ? 1 : 2,
      onlyDestination: reverse ? 2 : 1,
      duplicatesInSource: reverse ? 2 : 1,
      duplicatesInDestination: reverse ? 1 : 2,
    });
  }
});

test('different row count with the same distinct IDs exits 2', () => {
  const r = run('a\nb\n', 'a\nb\nb\n');
  assert.equal(r.status, 2);
  assert.equal(JSON.parse(r.stdout).duplicatesInDestination, 1);
});

for (const [name, bad] of [
  ['empty file', ''],
  ['BOM only', '﻿'],
  ['blank line in middle', 'secret\n\nb\n'],
  ['blank CRLF line in middle', 'secret\r\n\r\nb\r\n'],
  ['two trailing newlines', 'secret\n\n'],
  ['two trailing CRLF', 'secret\r\n\r\n'],
  ['only newline', '\n'],
  ['only CRLF', '\r\n'],
  ['space-only ID', 'secret\n \n'],
  ['tab-only ID', 'secret\n\t\n'],
  ['ideographic-space-only ID', 'secret\n　\n'],
  ['NUL', 'sec\0ret\n'],
  ['CR alone between IDs', 'secret\rb\n'],
  ['CR alone at end', 'secret\r'],
  ['CR before CRLF', 'secret\r\r\n'],
  ['invalid UTF-8', Buffer.from([0x61, 0xff, 0x0a])],
  ['UTF-16 LE with BOM', Buffer.from('﻿secret\n', 'utf16le')],
  ['over 2 MiB', 'a'.repeat(MiB2) + '\n'],
]) {
  test(`rejects ${name} without leaking data`, () => {
    assertRejected(run(bad, 'secret\n'));
    assertRejected(run('secret\n', bad));
  });
}

test('size limit boundary: exactly 2 MiB is accepted, one byte more is rejected', () => {
  const exact = 'a'.repeat(MiB2 - 1) + '\n';
  assert.equal(Buffer.byteLength(exact), MiB2);
  assert.equal(run(exact, exact).status, 0);
  const withBom = '﻿' + 'b'.repeat(MiB2 - 4) + '\n';
  assert.equal(Buffer.byteLength(withBom), MiB2);
  assert.equal(run(withBom, withBom).status, 0);
  assertRejected(run('a'.repeat(MiB2 + 1), 'a\n'));
  assertRejected(run('﻿' + 'b'.repeat(MiB2 - 2), 'a\n'));
});

test('rejects a directory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'field-guide-'));
  try {
    const f = join(dir, 'a.txt');
    writeFileSync(f, 'a\n');
    assertRejected(runPaths(dir, f));
    assertRejected(runPaths(f, dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects device files without reading them', { skip: !posix }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'field-guide-'));
  try {
    const f = join(dir, 'a.txt');
    writeFileSync(f, 'a\n');
    assertRejected(runPaths('/dev/null', f));
    // 終わりのない入力でも 10 秒の timeout より前に拒否される。
    const r = runPaths('/dev/zero', f);
    assert.equal(r.error, undefined);
    assertRejected(r);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('rejects a named pipe without waiting for a writer', { skip: !posix }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'field-guide-'));
  try {
    const fifo = join(dir, 'pipe.txt');
    const f = join(dir, 'a.txt');
    writeFileSync(f, 'a\n');
    assert.equal(spawnSync('mkfifo', [fifo]).status, 0);
    const r = runPaths(fifo, f);
    assert.equal(r.error, undefined);
    assertRejected(r);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('missing file and wrong args exit 1 without path', () => {
  const r = runPaths('/nonexistent/secret.txt', '/nonexistent/x.txt');
  assert.equal(r.status, 1);
  assert.equal(r.stdout, '');
  assert.doesNotMatch(r.stderr, /secret|nonexistent/);
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 1);
  assert.equal(spawnSync(process.execPath, [script, 'a', 'b', 'c'], { encoding: 'utf8' }).status, 1);
});
