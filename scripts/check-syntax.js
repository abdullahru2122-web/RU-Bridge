'use strict';
// "npm run check": syntax-checks every JavaScript file in the project (no dependencies needed).
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'data', 'private_storage', '.git'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.js')) files.push(full);
  }
})(root);
let failed = 0;
for (const file of files) {
  try { execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }); } catch (error) { failed += 1; console.error(`✖ ${path.relative(root, file)}\n${error.stderr}`); }
}
console.log(failed ? `\n${failed} file(s) have syntax errors.` : `✔ ${files.length} JavaScript files passed the syntax check.`);
process.exitCode = failed ? 1 : 0;
