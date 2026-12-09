/**
 * docs:check — README documentation checker (step 20).
 *
 * Verifies:
 *  1. The README has no truncated sections (no TODO/TBD/placeholder markers,
 *     no ellipsis placeholders, no empty sections, no dangling headings).
 *  2. Every command documented in the README exists as an npm script in the
 *     root package.json (or a workspace package.json for `npm run X -w pkg`).
 *  3. Every documented file path exists on disk.
 *
 * Exits non-zero with a list of violations when any check fails.
 */

import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const violations = [];

const readmePath = join(root, 'README.md');
if (!existsSync(readmePath)) {
  console.error('docs:check: README.md not found');
  process.exit(1);
}
const readme = readFileSync(readmePath, 'utf8');
const lines = readme.split('\n');

// --- 1. Truncation / placeholder checks -----------------------------------

const TRUNCATION_PATTERNS = [
  { re: /\bTODO\b/, label: 'TODO marker' },
  { re: /\bTBD\b/, label: 'TBD marker' },
  { re: /\bFIXME\b/, label: 'FIXME marker' },
  { re: /\bplaceholder\b/i, label: 'placeholder marker' },
  { re: /\bcoming soon\b/i, label: '"coming soon" marker' },
  { re: /\bnot yet written\b/i, label: '"not yet written" marker' },
  { re: /\.\.\.\s*$/, label: 'line ending in ellipsis (truncated text)' },
  { re: /<insert |<your |XXX/g, label: 'insert/your/XXX placeholder' },
];

lines.forEach((line, i) => {
  for (const { re, label } of TRUNCATION_PATTERNS) {
    if (re.test(line)) {
      violations.push(`README.md:${i + 1}: ${label}: ${line.trim().slice(0, 80)}`);
    }
  }
});

// Empty sections: a heading immediately followed by another heading (or EOF)
// with no content between them.
const headings = [];
lines.forEach((line, i) => {
  const m = /^(#{1,6})\s+(.+)$/.exec(line);
  if (m) headings.push({ level: m[1].length, title: m[2].trim(), line: i });
});
if (headings.length === 0) {
  violations.push('README.md: no headings found');
}
for (let h = 0; h < headings.length; h++) {
  const cur = headings[h];
  const next = headings[h + 1];
  const end = next ? next.line : lines.length;
  const body = lines
    .slice(cur.line + 1, end)
    .join('\n')
    .trim();
  if (body.length === 0) {
    violations.push(`README.md:${cur.line + 1}: empty section "${cur.title}"`);
  }
}
// Last heading must not be the final line (dangling heading).
const lastHeading = headings[headings.length - 1];
if (lastHeading && lastHeading.line === lines.length - 1) {
  violations.push(`README.md:${lines.length}: dangling heading "${lastHeading.title}" at end of file`);
}

// --- 2. Documented commands exist -----------------------------------------

const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const workspacePkgs = new Map();
for (const ws of ['packages/core', 'packages/web']) {
  const p = join(root, ws, 'package.json');
  if (existsSync(p)) {
    workspacePkgs.set(ws, JSON.parse(readFileSync(p, 'utf8')));
  }
}

const commandRe = /`npm run ([a-zA-Z0-9:_-]+)(?:\s+-w\s+([a-zA-Z0-9@/_-]+))?`/g;
const blockCommandRe = /^\s*npm run ([a-zA-Z0-9:_-]+)(?:\s+-w\s+([a-zA-Z0-9@/_-]+))?\s*(?:#.*)?$/gm;
const documented = new Set();
let m;
while ((m = commandRe.exec(readme)) !== null) {
  documented.add(`${m[1]}${m[2] ? `@${m[2]}` : ''}`);
}
while ((m = blockCommandRe.exec(readme)) !== null) {
  documented.add(`${m[1]}${m[2] ? `@${m[2]}` : ''}`);
}
if (documented.size === 0) {
  violations.push('README.md: no `npm run ...` commands documented');
}
for (const entry of documented) {
  const [script, workspace] = entry.split('@');
  if (workspace === undefined) {
    if (rootPkg.scripts?.[script] === undefined) {
      violations.push(`README.md: documented command "npm run ${script}" is missing from root package.json scripts`);
    }
  } else {
    const pkg = workspacePkgs.get(workspace);
    if (pkg === undefined) {
      violations.push(`README.md: documented command "npm run ${script} -w ${workspace}" references unknown workspace "${workspace}"`);
    } else if (pkg.scripts?.[script] === undefined) {
      violations.push(`README.md: documented command "npm run ${script} -w ${workspace}" is missing from ${workspace}/package.json scripts`);
    }
  }
}

// --- 3. Documented file paths exist ---------------------------------------

const pathRe = /`((?:packages|scripts)\/[A-Za-z0-9._\/-]+)`/g;
const paths = new Set();
while ((m = pathRe.exec(readme)) !== null) {
  paths.add(m[1]);
}
for (const p of paths) {
  if (!existsSync(join(root, p))) {
    violations.push(`README.md: documented path "${p}" does not exist`);
  }
}

// --- Report ----------------------------------------------------------------

if (violations.length > 0) {
  console.error(`docs:check: ${violations.length} violation(s):`);
  for (const v of violations) console.error(`  - ${v}`);
  process.exit(1);
}
console.log(
  `docs:check: OK — ${headings.length} sections, ${documented.size} documented commands, ${paths.size} documented paths, no truncation markers.`,
);