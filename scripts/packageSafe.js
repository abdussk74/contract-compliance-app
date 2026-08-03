'use strict';

/**
 * Safe package script.
 *
 * Creates a ZIP archive of the project excluding:
 *  - node_modules/ (can be restored with npm install)
 *  - .env and any *.env files (contain secrets)
 *  - storage/ (contains workflow data and audit logs with potential PII)
 *  - chroma/ and chroma-data/ (ChromaDB runtime data)
 *  - evaluation/reports/ (generated outputs)
 *  - .git/ (version history)
 *  - *.tmp files
 *
 * Output: contract-compliance-app-{timestamp}.zip in the project root.
 *
 * Usage: node scripts/packageSafe.js
 */

const { execSync } = require('child_process');
const path         = require('path');
const fs           = require('fs');

const ROOT     = path.join(__dirname, '..');
const OUTFILE  = path.join(ROOT, `contract-compliance-app-${Date.now()}.zip`);

// Patterns to exclude (zip --exclude format)
const EXCLUDES = [
  './.git/*',
  './.env',
  './*.env',
  './.env.*',
  './node_modules/*',
  './storage/*',
  './chroma/*',
  './chroma-data/*',
  './evaluation/reports/*',
  './*.tmp',
  './*.zip',
];

const excludeArgs = EXCLUDES.map(p => `--exclude='${p}'`).join(' ');
const cmd = `cd "${ROOT}" && zip -r "${OUTFILE}" . ${excludeArgs}`;

console.log('Building safe package...');
console.log('Excluding:', EXCLUDES.join(', '));

try {
  execSync(cmd, { stdio: 'inherit' });
  const sizeKB = Math.round(fs.statSync(OUTFILE).size / 1024);
  console.log(`\nPackage created: ${path.basename(OUTFILE)} (${sizeKB} KB)`);
  console.log('SAFE: no .env files, node_modules, storage, or chroma data included.');
} catch (err) {
  console.error('Package creation failed:', err.message);
  process.exit(1);
}
