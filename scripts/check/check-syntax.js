// Syntax-check every JS file in the repo (functions, utils, scripts, frontend).
// Cross-platform: works on Windows cmd, PowerShell, bash, and CI.
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

// `functions/` is the Pages Function Pages compiles at deploy time: a syntax
// error in it is a failed deploy rather than a failing test, so it is checked
// here with everything else. The walk is recursive because the scripts and the
// function helpers are grouped by purpose in subdirectories (_data/, _utils/,
// scripts/build, scripts/fetch, scripts/snapshot, scripts/check, scripts/lib).
const dirs = ['functions', 'netlify/functions', 'scripts'];
const files = [];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith('.js')) files.push(full);
  }
}
for (const dir of dirs) walk(dir);

// Frontend JS served verbatim from public/ (app.js, sw.js, theme-init.js).
// A syntax error here blanks the entire page in the browser rather than
// failing a test, so it must be checked too. Vendored/minified bundles
// (vendor/*, *.min.js) are skipped - they are third-party and already valid.
for (const name of fs.readdirSync('public')) {
  if (name.endsWith('.js') && !name.endsWith('.min.js')) files.push(path.join('public', name));
}

for (const file of files) {
  cp.execFileSync(process.execPath, ['--check', file], { stdio: 'inherit' });
}
console.log(`\u2713 ${files.length} files OK`);
