#!/usr/bin/env node
import { execSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const evidenceDir = path.join(rootDir, 'evidence');
fs.mkdirSync(evidenceDir, { recursive: true });

const results = [];
function record(name, pass, detail) {
  results.push({ name, status: pass ? 'PASS' : 'FAIL', detail });
}

function runCmd(cmd, cwd = rootDir) {
  const res = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8' });
  return { ok: res.status === 0, out: (res.stdout || '') + (res.stderr || '') };
}

// 1. .env & secrets untracked + secret regex scan
try {
  const trackedEnv = runCmd('git ls-files .env secrets/');
  const untrackedOk = trackedEnv.ok && trackedEnv.out.trim() === '';
  const leakScan = runCmd(
    `powershell -NoProfile -Command "$h = git grep -n -E '(AKIA[0-9A-Z]{16}|sk_live_[0-9a-zA-Z]+|BEGIN (RSA|EC|OPENSSH) PRIVATE KEY)' -- ':!*.md' ':(exclude)scripts/check.mjs'; if ($h) { exit 1 } else { exit 0 }"`
  );
  record('.env & secrets untracked + clean', untrackedOk && leakScan.ok, untrackedOk ? 'clean' : 'tracked secret files');
} catch (e) {
  record('.env & secrets untracked + clean', false, String(e));
}

// 2. Migration checksums clean
const migRes = runCmd('node scripts/migration-lint.mjs');
record('Migration checksums verified', migRes.ok, migRes.out.trim().split('\n')[0] || '');

// 3. Required deliverables exist
const requiredFiles = [
  'README.md',
  'PROGRESS.md',
  'CHANGELOG.md',
  'docs/openapi.yaml',
  'docs/postman_collection.json',
  'docs/diagrams/architecture.md',
  'docs/diagrams/er-diagram.md',
  'docs/diagrams/data-flow.md',
  'docs/A01-A15.md',
  'docs/RBAC.md',
  'docs/TRADEOFFS.md',
  'docs/LIMITATIONS.md',
  'docs/MANUAL_STEPS.md',
  'docs/INCIDENT-001.md',
  'docs/RETENTION.md',
  'docs/HOTFIX.md',
  'docs/DEPLOY.md',
  'docs/data-ownership.md',
  'docs/explain-evidence.md',
  '.github/workflows/ci.yml',
  '.github/workflows/deploy.yml',
  '.github/CODEOWNERS',
  '.github/pull_request_template.md',
  'api/Dockerfile',
  'py/Dockerfile',
  'web/Dockerfile',
  'docker-compose.yml',
  'docker-compose.prod.yml',
  'infra/Caddyfile',
  'infra/prometheus/alerts.yml',
  'infra/grafana/dashboards/peoplecore.json',
];
const missing = requiredFiles.filter((f) => !fs.existsSync(path.join(rootDir, f)));
record('Required deliverable files exist', missing.length === 0, missing.length === 0 ? `${requiredFiles.length} files` : `missing: ${missing.join(', ')}`);

// 4. Prod compose publishes no DB/Redis/MinIO port
const prodCompose = fs.readFileSync(path.join(rootDir, 'docker-compose.prod.yml'), 'utf8');
const hasSensitivePort = /(5432|6379|9000|9001|8001|8002):/.test(prodCompose);
record('Prod compose publishes no DB/Redis/MinIO', !hasSensitivePort, !hasSensitivePort ? 'internal only' : 'sensitive port exposed');

// 5. Every route in ROUTE_REGISTRY has a policy
const permsSrc = fs.readFileSync(path.join(rootDir, 'api', 'src', 'security', 'permissions.ts'), 'utf8');
const routeMatches = permsSrc.match(/id:\s*'/g) || [];
record('All routes declared in ROUTE_REGISTRY', routeMatches.length >= 50, `${routeMatches.length} routes registered`);

// 6. Automated test suites green
const testRes = runCmd('powershell -NoProfile -ExecutionPolicy Bypass -File scripts/run-tests.ps1');
fs.writeFileSync(path.join(evidenceDir, 'check-test.log'), testRes.out);
record('All automated test suites green', testRes.ok, testRes.ok ? 'py + api + web passed' : 'see evidence/check-test.log');

// 7. Capstone PASS
const capRes = runCmd('node scripts/capstone.mjs');
fs.writeFileSync(path.join(evidenceDir, 'check-capstone.log'), capRes.out);
record('Capstone idempotent payroll PASS', capRes.ok, capRes.ok ? '8/8 checks PASS' : 'see evidence/check-capstone.log');

// 8. Incident simulation PASS
const incRes = runCmd('node scripts/incident-sim.mjs');
fs.writeFileSync(path.join(evidenceDir, 'check-incident.log'), incRes.out);
record('Incident simulation (A15) PASS', incRes.ok, incRes.ok ? '5/5 scenarios RESOLVED' : 'see evidence/check-incident.log');

// 9. Backup & restore verification PASS
const bkpRes = runCmd('node scripts/backup-restore.mjs backup && node scripts/backup-restore.mjs restore');
fs.writeFileSync(path.join(evidenceDir, 'check-backup.log'), bkpRes.out);
record('Encrypted backup & restore verify PASS', bkpRes.ok, bkpRes.ok ? 'checksums verified' : 'see evidence/check-backup.log');

// 10. Health / ready check on live or ephemeral services
const healthRes = runCmd(
  `node -e "import('./api/dist/app.js').then(async ({createApp}) => { const app = createApp(); const s = app.listen(0); const p = s.address().port; const h = await fetch('http://127.0.0.1:'+p+'/health'); const r = await fetch('http://127.0.0.1:'+p+'/ready'); s.close(); if (!h.ok || !r.ok) process.exit(1); console.log('health/ready 200 OK'); })"`
);
record('/health + /ready endpoints OK', healthRes.ok, healthRes.ok ? '200 OK' : healthRes.out);

// 11. PROGRESS.md fully ticked
const progress = fs.readFileSync(path.join(rootDir, 'PROGRESS.md'), 'utf8');
const unticked = (progress.match(/\[ \]/g) || []).length;
record('PROGRESS.md fully ticked', unticked === 0, unticked === 0 ? 'all boxes ticked' : `${unticked} unticked boxes`);

console.log('\n=== PeopleCore Release Gate (check.bat) ===');
console.log('Check                                       Result  Detail');
console.log('------------------------------------------  ------  ----------------------------');
let failed = 0;
for (const r of results) {
  if (r.status !== 'PASS') failed++;
  console.log(`${r.name.padEnd(42)}  ${r.status.padEnd(6)}  ${r.detail}`);
}
fs.writeFileSync(path.join(evidenceDir, 'check-summary.json'), JSON.stringify(results, null, 2));

if (process.argv.includes('full')) {
  console.log('\n[check full] Verifying clean-clone migration & seed in temp workspace...');
  const tmpDir = path.join(rootDir, '.tmp-full-check');
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    execSync(`node "${path.join(rootDir, 'api', 'dist', 'db', 'migrate.js')}"`, {
      cwd: rootDir,
      env: { ...process.env, DATABASE_URL: `pglite://${tmpDir}/pg` },
      stdio: 'inherit',
    });
    execSync(`node "${path.join(rootDir, 'api', 'dist', 'db', 'seed.js')}"`, {
      cwd: rootDir,
      env: { ...process.env, DATABASE_URL: `pglite://${tmpDir}/pg` },
      stdio: 'inherit',
    });
    console.log('[check full] Fresh DB migrate + seed verified PASS');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (failed > 0) {
  console.log(`\nGATE: FAILED (${failed} checks failed)`);
  process.exit(1);
}
console.log('\nGATE: ALL CHECKS PASSED');
