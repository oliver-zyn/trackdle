#!/usr/bin/env node
// Roda "node --check" em todos os .js do projeto (fora node_modules e .git).
// E o mesmo passo do CI: npm run check.
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['node_modules', '.git']);

function jsFiles(dir) {
  const files = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(item.name)) continue;
    const full = path.join(dir, item.name);
    if (item.isDirectory()) files.push(...jsFiles(full));
    else if (item.isFile() && item.name.endsWith('.js')) files.push(full);
  }
  return files;
}

let failed = 0;
const files = jsFiles(ROOT).sort();
for (const file of files) {
  const run = spawnSync(process.execPath, ['--check', file], { encoding: 'utf-8' });
  const name = path.relative(ROOT, file).split(path.sep).join('/');
  if (run.status === 0) {
    console.log(`ok ${name}`);
  } else {
    failed++;
    console.log(`ERRO ${name}\n${run.stderr}`);
  }
}
console.log(`\n${files.length} arquivos, ${failed} com erro.`);
process.exitCode = failed || !files.length ? 1 : 0;
