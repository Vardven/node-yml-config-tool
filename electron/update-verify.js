// 更新包完整性校验：GitHub Release API 的 asset.digest 提供 sha256:<hex>，
// 下载完成后在启动安装程序前校验，避免半截文件/下载篡改被直接执行。
'use strict';
const crypto = require('crypto');
const fs = require('fs');

// 规范化 digest：仅接受 "sha256:<64 位十六进制>"，返回小写 hex；不合法返回 ''
function normalizeDigest(digest) {
  if (typeof digest !== 'string') return '';
  const m = digest.trim().match(/^sha256:([0-9a-fA-F]{64})$/);
  return m ? m[1].toLowerCase() : '';
}

// 分块同步计算文件 SHA-256（单块 1 MiB，避免一次性读入大文件）
function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(n === buf.length ? buf : buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

// 校验文件与期望 digest 是否一致
function verifyFileDigest(filePath, digest) {
  const expected = normalizeDigest(digest);
  if (!expected) return { ok: false, reason: 'invalid-digest', expected: '', actual: '' };
  let actual;
  try {
    actual = sha256File(filePath);
  } catch (e) {
    return { ok: false, reason: 'read-error', expected: expected, actual: '', error: e && e.message };
  }
  return { ok: actual === expected, reason: actual === expected ? '' : 'mismatch', expected: expected, actual: actual };
}

module.exports = { normalizeDigest, sha256File, verifyFileDigest };
