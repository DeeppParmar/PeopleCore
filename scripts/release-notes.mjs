#!/usr/bin/env node
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

let logLines = [];
try {
  const out = execSync('git log -n 30 --pretty=format:"%h %s"', { cwd: rootDir, encoding: 'utf8' });
  logLines = out.split(/\r?\n/).filter(Boolean);
} catch {
  logLines = ['initial feat(peoplecore): v1.0.0 release'];
}

const grouped = { feat: [], fix: [], other: [] };
for (const line of logLines) {
  if (/^\w+\s+feat/i.test(line)) grouped.feat.push(line);
  else if (/^\w+\s+fix/i.test(line)) grouped.fix.push(line);
  else grouped.other.push(line);
}

const md = [
  '# Changelog',
  '',
  `## v1.0.0 (${new Date().toISOString().slice(0, 10)})`,
  '',
  '### Features',
  ...(grouped.feat.length ? grouped.feat.map((l) => `- ${l}`) : ['- Initial PeopleCore HRMS platform']),
  '',
  '### Fixes',
  ...(grouped.fix.length ? grouped.fix.map((l) => `- ${l}`) : ['- None']),
  '',
  '### Maintenance & Governance',
  ...(grouped.other.length ? grouped.other.map((l) => `- ${l}`) : ['- Documentation, CI/CD, and release gate']),
  '',
].join('\n');

fs.writeFileSync(path.join(rootDir, 'CHANGELOG.md'), md, 'utf8');
console.log('Generated CHANGELOG.md');
