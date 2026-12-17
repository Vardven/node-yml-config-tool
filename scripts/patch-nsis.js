// 构建前补丁：electron-builder 默认把 app 包用 7z 解压到 $PLUGINSDIR\7z-out 后，
// 用整目录 CopyFiles /SILENT 复制到安装目录（无逐文件输出）。这里把这一步替换为
// 自定义函数 YmlCopyExtractedTree（定义在 build/installer-details.nsh，经
// nsis.include 注入）：递归逐文件复制、逐个打印到安装明细框并按文件大小估算进度，
// 同时在安装明细中列出旧版被删除文件清单。
// npm postinstall 自动执行；幂等，可重复运行。electron-builder 版本已锁定 24.13.3。
'use strict';
const fs = require('fs');
const path = require('path');

const repoRoot = path.join(__dirname, '..');
const pkgPath = path.join(repoRoot, 'node_modules', 'app-builder-lib', 'package.json');
if (!fs.existsSync(pkgPath)) {
  console.log('[patch-nsis] app-builder-lib 未安装，跳过（仅构建时需要）');
  process.exit(0);
}
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
if (pkg.version !== '24.13.3') {
  throw new Error('[patch-nsis] 仅适配 electron-builder 24.13.3，当前为 ' + pkg.version + '（请检查 package.json 版本锁定）');
}
const tplFile = path.join(path.dirname(pkgPath), 'templates', 'nsis', 'include', 'extractAppPackage.nsh');
const marker = 'Call YmlCopyExtractedTree ; patched';
const includeMarker = '; yml-include-details';
const includeLine = '!include "${BUILD_RESOURCES_DIR}\\installer-details.nsh" ' + includeMarker;
let src = fs.readFileSync(tplFile, 'utf8');
let changed = false;
if (src.indexOf(marker) === -1) {
  const needle = '    CopyFiles /SILENT "$PLUGINSDIR\\7z-out\\*" $OUTDIR';
  if (src.indexOf(needle) === -1) {
    throw new Error('[patch-nsis] 未找到预期复制代码段（electron-builder 模板已变化）');
  }
  src = src.replace(needle, '    ' + marker + '（逐文件复制并实时输出明细）');
  changed = true;
}
// portable 目标不会注入 nsis.include，因此模板自身也要 include 明细函数；
// build/installer-details.nsh 已有 include guard，安装器重复 include 不会重复定义。
if (src.indexOf(includeMarker) === -1) {
  src = includeLine + '\n' + src;
  changed = true;
}
if (!changed) {
  console.log('[patch-nsis] 已打补丁: include/extractAppPackage.nsh');
  process.exit(0);
}
fs.writeFileSync(tplFile, src, 'utf8');
console.log('[patch-nsis] 已打补丁: include/extractAppPackage.nsh（含 portable 所需 include）');
